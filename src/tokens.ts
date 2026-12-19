// Tokens for Insights, only with Count tokens on (CSM_TOKENS=1, the app's setting, off by default).
// Off, nothing here reads a thing.
//
// Each session's transcript and its subagents' files are read from where they were last read
// (src/tokread.ts parses them): live sessions here, a little at a time, and everything else (the
// transcripts already on disk when the setting was turned on, and whatever grew while the server
// was off) by a child process, so the server's own thread never reads much at once. What's kept,
// in sessions.db, is numbers: per local hour and model, the four kinds of tokens (`hours`,
// tok:<model>:o|i|w|r); per session, hour and model, their total (`stoks`, for the top sessions);
// each reply's ID as a 52-bit hash with its hour and output (`tseen`), so a reply counts once
// across all files (a resumed or forked session copies rows into its new file); and each file's
// path with how far it was read (`tfiles`). A read is applied in one transaction with its
// offset, and only if the file's offset is still the one it started from.

import type { Database } from "bun:sqlite";
import { DAY_MS, PROJECTS, TOKENS } from "./config.ts";
import { sessions } from "./state.ts";
import { sessionDir } from "./agents.ts";
import { HOUR_MS, KEEP_DAYS, hourOf } from "./stats.ts";
import { type Reply, readChunk, subagentFiles } from "./tokread.ts";
import { safe } from "./server-kit.ts";
import { statSync } from "node:fs";

const FAR = 2 << 20; // a file this far behind is left to the child
const LIVE_MS = 5 * 60_000; // a session this quiet isn't read live (the next fill has it)
const FILL_AGAIN_MS = 10 * 60_000; // at most this often for a file found far behind
const KINDS = ["o", "i", "w", "r"] as const;

let db: Database | undefined;
const offsets = new Map<string, number>();
let q: Record<string, ReturnType<Database["prepare"]>> = {};

// The tokens' tables and statements, on any connection (src/db.ts also checks a file with them
// before using it).
export function tokenStatements(d: Database) {
  d.exec("CREATE TABLE IF NOT EXISTS tfiles (path TEXT PRIMARY KEY, sid TEXT, off INTEGER NOT NULL) WITHOUT ROWID");
  d.exec("CREATE TABLE IF NOT EXISTS tseen (h INTEGER PRIMARY KEY, hour INTEGER NOT NULL, o INTEGER NOT NULL)");
  d.exec("CREATE TABLE IF NOT EXISTS stoks (sid TEXT NOT NULL, hour INTEGER NOT NULL, model TEXT NOT NULL, n REAL NOT NULL, PRIMARY KEY (sid, hour, model)) WITHOUT ROWID");
  d.exec("CREATE INDEX IF NOT EXISTS stoks_hour ON stoks(hour)");
  return {
    seen: d.prepare("SELECT o FROM tseen WHERE h = ?"),
    see: d.prepare("INSERT INTO tseen (h, hour, o) VALUES (?, ?, ?)"),
    more: d.prepare("UPDATE tseen SET o = ? WHERE h = ?"),
    add: d.prepare("INSERT INTO hours (hour, k, v) VALUES (?1, ?2, ?3) ON CONFLICT (hour, k) DO UPDATE SET v = v + excluded.v"),
    sadd: d.prepare("INSERT INTO stoks (sid, hour, model, n) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (sid, hour, model) DO UPDATE SET n = n + excluded.n"),
    off: d.prepare("SELECT off FROM tfiles WHERE path = ?"),
    setOff: d.prepare("INSERT INTO tfiles (path, sid, off) VALUES (?1, ?2, ?3) ON CONFLICT (path) DO UPDATE SET off = excluded.off, sid = excluded.sid"),
  };
}
export function tokensDatabase(d: Database) {
  db = d;
  offsets.clear();
  q = tokenStatements(d);
}

const offsetOf = (file: string) => {
  let o = offsets.get(file);
  if (o == null) {
    o = (q.off.get(file) as { off?: number } | null)?.off ?? 0;
    offsets.set(file, o);
  }
  return o;
};

// Counts a read: each reply not counted before, under its hour and its models; a reply seen
// before whose copy has more output (copied while it was still being written) adds only the
// difference. False when the file was read past z meanwhile (the other reader got there first).
export function applyRead(file: string, sid: string, z: number, to: number, replies: Reply[], now = Date.now()): boolean {
  if (!db || offsetOf(file) !== z) return false;
  const cut = hourOf(now - KEEP_DAYS * DAY_MS);
  db.transaction(() => {
    for (const [h, t, rsid, parts] of replies) {
      const hour = hourOf(t);
      if (hour < cut) continue;
      const out = parts.reduce((s, p) => s + p[1], 0);
      const was = q.seen.get(h) as { o: number } | null;
      if (!was) {
        q.see.run(h, hour, out);
        for (const [model, ...v] of parts) {
          v.forEach((x, i) => { if (x > 0) q.add.run(hour, `tok:${model}:${KINDS[i]}`, x); });
          q.sadd.run(rsid, hour, model, v[0] + v[1] + v[2] + v[3]);
        }
      } else if (out > was.o) {
        const model = parts[0][0];
        q.add.run(hour, `tok:${model}:o`, out - was.o);
        q.sadd.run(rsid, hour, model, out - was.o);
        q.more.run(out, h);
      }
    }
    q.setOff.run(file, sid, to);
  })();
  offsets.set(file, to);
  return true;
}

// ---------------------------------------------------------------- live

// Each tick: the files of sessions at work or active in the last few minutes, read on from where
// they were, at most `budget` bytes. One far behind waits for the child.
let farSeen = 0;
export function readTokens(now = Date.now(), budget = 4 << 20) {
  if (!TOKENS || !db) return;
  let left = budget;
  for (const s of sessions.values()) {
    if (left <= 0) break;
    if (!s.tp || !(s.status === "working" || s.status === "waiting" || now - s.last < LIVE_MS)) continue;
    const dir = sessionDir(s);
    const files = [s.tp, ...(dir ? subagentFiles(dir) : [])];
    for (const f of files) {
      let size: number;
      try { size = statSync(f).size; } catch { continue; }
      let from = offsetOf(f);
      const z = from;
      if (size < from) from = 0; // written anew
      if (size - from > FAR) { farSeen = now; continue; }
      if (size <= from) continue;
      const c = readChunk(f, from, size, s.sid, FAR + 1);
      if (!c) continue;
      left -= c.bytes;
      applyRead(f, s.sid, z, c.to, c.replies, now);
      if (left <= 0) break;
    }
  }
  if (farSeen && now - lastFill > FILL_AGAIN_MS) fillTokens();
}

// ---------------------------------------------------------------- the fill

let child: ReturnType<typeof Bun.spawn> | undefined;
let lastFill = 0;
export const filling = () => !!child;

// Starts the child that reads everything not read yet (at the start, and when a live file is
// found far behind). One at a time. Its reads are applied one by one, a moment apart.
export function fillTokens(now = Date.now()) {
  if (!TOKENS || !db || child) return;
  lastFill = now;
  farSeen = 0;
  const known: Record<string, number> = {};
  for (const r of db.query("SELECT path, off FROM tfiles").all() as { path: string; off: number }[]) known[r.path] = offsets.get(r.path) ?? r.off;
  const started = Date.now();
  console.log(`${new Date().toISOString()} tokens: reading the transcripts on disk`);
  const p = Bun.spawn([process.execPath, Bun.main, "--fill-tokens"], {
    stdin: new Blob([JSON.stringify({ offsets: known, since: now - KEEP_DAYS * DAY_MS })]),
    stdout: "pipe",
    stderr: "inherit",
    env: { ...process.env, CSM_PROJECTS: PROJECTS },
  });
  child = p;
  let applied = 0, skipped = 0, summary: any = null;
  void (async () => {
    const text = new TextDecoder();
    let buf = "";
    try {
      for await (const chunk of p.stdout as ReadableStream<Uint8Array>) {
        buf += text.decode(chunk, { stream: true });
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          let m: any;
          try { m = JSON.parse(line); } catch { continue; }
          if (m?.done) { summary = m; continue; }
          if (typeof m?.f !== "string" || typeof m.s !== "string" || !Number.isFinite(m.z) || !Number.isFinite(m.b) || !Array.isArray(m.r)) continue;
          safe("tokens", () => { if (applyRead(m.f, m.s, m.z, m.b, m.r)) applied++; else skipped++; })();
          await Bun.sleep(1); // the server answers between two reads
        }
      }
      await p.exited;
    } catch {}
    child = undefined;
    const secs = Math.round((Date.now() - started) / 1000);
    console.log(`${new Date().toISOString()} tokens: ${summary ? `read ${summary.files} transcripts on disk, ${summary.replies} replies` : "stopped reading the transcripts on disk"} in ${secs} s`);
    onFilled?.();
  })();
}
let onFilled: (() => void) | undefined;
export const whenFilled = (fn: () => void) => { onFilled = fn; };

export function stopFill() {
  child?.kill();
  child = undefined;
}

// Keeping 240 days, also with Count tokens off. A transcript's path and how far it was read go
// once the file is gone or hasn't been written for 240 days: the fill skips such a file, so its
// row doesn't come back, and one written again is read from the start, its old replies past the
// cut left out (applyRead).
export function pruneTokens(now = Date.now()) {
  if (!db) return;
  const cut = now - KEEP_DAYS * DAY_MS;
  const stale: string[] = [];
  for (const { path } of db.query("SELECT path FROM tfiles").all() as { path: string }[]) {
    let mtime = -1;
    try { mtime = statSync(path).mtimeMs; } catch {}
    if (mtime < cut) stale.push(path);
  }
  const drop = db.query("DELETE FROM tfiles WHERE path = ?");
  db.transaction(() => {
    db!.query("DELETE FROM stoks WHERE hour < ?").run(cut);
    db!.query("DELETE FROM tseen WHERE hour < ?").run(cut);
    for (const p of stale) drop.run(p);
  })();
  for (const p of stale) offsets.delete(p);
}

// The first hour with tokens, or 0.
export function tokensSince(): number {
  if (!db) return 0;
  const r = db.query("SELECT min(hour) AS h FROM hours WHERE k >= 'tok:' AND k < 'tok;'").get() as { h: number | null } | null;
  return r?.h ?? 0;
}
export const HOUR = HOUR_MS;
