// Reading token usage out of transcripts, with no state of its own: the server's live reader
// (src/tokens.ts) and the fill of the transcripts already on disk, which runs in a child process
// (`bun server.js --fill-tokens`, started by src/tokens.ts), both use it. Only with Count tokens on.
//
// From each reply (an assistant row) it takes its ID, its time, the session it belongs to and,
// per model, four numbers: output, input, cache write and cache read tokens. Nothing else of the
// row is kept, and lines without a usage are never parsed. A reply's own model is the row's; an
// advisor's part of it is in usage.iterations with its own model. A reply spans several rows,
// all with the same usage: the ID makes it count once (src/tokens.ts keeps the IDs counted).

import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { basename, join } from "node:path";

export type Part = [model: string, out: number, inp: number, cacheWrite: number, cacheRead: number];
export type Reply = [id: number, t: number, sid: string, parts: Part[]];

const MODEL = /^claude-[a-z0-9.-]{1,60}$/;
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const NL = 10;
const MARK = Buffer.from('"usage":{'); // inside a string a quote is escaped, so this is only a row's own key

// A reply ID as a 52-bit number (exact in JavaScript and in SQLite), from its 64-bit hash.
export const idHash = (id: string) => Number(BigInt.asUintN(52, BigInt(Bun.hash(id))));

// One row's reply, or null. fileSid: the session the file belongs to, for a row that doesn't say.
export function replyOf(row: any, fileSid: string): Reply | null {
  if (!row || row.type !== "assistant") return null;
  const m = row.message;
  const id = m?.id;
  const u = m?.usage;
  if (typeof id !== "string" || !id || id.length > 200 || !u || typeof u !== "object") return null;
  const t = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : typeof row.timestamp === "number" ? row.timestamp : NaN;
  if (!Number.isFinite(t)) return null;
  const own = typeof m.model === "string" && MODEL.test(m.model) ? m.model : undefined;
  const parts = new Map<string, Part>();
  const put = (model: string | undefined, x: any) => {
    if (!model || !x || typeof x !== "object") return;
    const p = parts.get(model) ?? [model, 0, 0, 0, 0];
    p[1] += n(x.output_tokens);
    p[2] += n(x.input_tokens);
    p[3] += n(x.cache_creation_input_tokens);
    p[4] += n(x.cache_read_input_tokens);
    parts.set(model, p);
  };
  if (Array.isArray(u.iterations) && u.iterations.length) {
    for (const it of u.iterations) {
      if (it?.type === "message") put(own, it);
      else if (it?.type === "advisor_message") put(typeof it.model === "string" && MODEL.test(it.model) ? it.model : undefined, it);
    }
  } else put(own, u);
  const list = [...parts.values()].filter((p) => p[1] + p[2] + p[3] + p[4] > 0);
  if (!list.length) return null;
  const sid = typeof row.sessionId === "string" && row.sessionId.length <= 120 ? row.sessionId : fileSid;
  return [idHash(id), t, sid, list];
}

const outOf = (r: Reply) => r[3].reduce((n, p) => n + p[1], 0);
// The replies in buf[0, end) (whole lines), each ID once: of its copies, the one with the most
// output (one copied while it was still being written has less), as two reads apart count it
// (src/tokens.ts applyRead), so where a read starts and ends changes nothing.
export function repliesIn(buf: Buffer, end: number, fileSid: string): Reply[] {
  const out: Reply[] = [];
  const seen = new Map<number, number>(); // ID -> its place in out
  let below = -1; // the line already looked at
  for (let i = buf.indexOf(MARK); i >= 0 && i < end; i = buf.indexOf(MARK, i + MARK.length)) {
    if (i <= below) continue;
    const ls = buf.lastIndexOf(NL, i) + 1;
    let le = buf.indexOf(NL, i);
    if (le < 0 || le > end) le = end;
    below = le;
    let row: any;
    try { row = JSON.parse(buf.toString("utf8", ls, le)); } catch { continue; }
    const r = replyOf(row, fileSid);
    if (!r) continue;
    const at = seen.get(r[0]);
    if (at == null) { seen.set(r[0], out.length); out.push(r); }
    else if (outOf(r) > outOf(out[at])) out[at] = r;
  }
  return out;
}

export function readBytes(file: string, from: number, to: number): Buffer {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.allocUnsafe(Math.max(0, to - from));
    const got = readSync(fd, buf, 0, buf.length, from);
    return got === buf.length ? buf : buf.subarray(0, got);
  } finally {
    closeSync(fd);
  }
}

export const CHUNK = 4 << 20;
// One read from `from`: up to its last whole line. null when there's nothing whole to read yet.
export function readChunk(file: string, from: number, size: number, fileSid: string, want = CHUNK): { to: number; replies: Reply[]; bytes: number } | null {
  for (;;) {
    const to = Math.min(size, from + want);
    if (to <= from) return null;
    const buf = readBytes(file, from, to);
    const last = buf.lastIndexOf(NL);
    if (last < 0) {
      if (to >= size) return null; // a line still being written
      want *= 2; // a line longer than the chunk
      continue;
    }
    return { to: from + last + 1, replies: repliesIn(buf, last + 1, fileSid), bytes: buf.length };
  }
}

// A session's transcript and its subagents' (subagents/agent-*.jsonl and, for workflows,
// subagents/workflows/<run>/agent-*.jsonl), each with the session it belongs to.
export function subagentFiles(sessionDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    let names: import("node:fs").Dirent[];
    try { names = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of names) {
      if (d.isDirectory() && depth < 4) walk(join(dir, d.name), depth + 1);
      else if (d.isFile() && d.name.startsWith("agent-") && d.name.endsWith(".jsonl")) out.push(join(dir, d.name));
    }
  };
  walk(join(sessionDir, "subagents"), 0);
  return out;
}
// Every transcript under the projects folder: [file, the session it belongs to].
export function allTranscripts(projects: string): [string, string][] {
  const out: [string, string][] = [];
  let dirs: string[];
  try { dirs = readdirSync(projects); } catch { return out; }
  for (const d of dirs) {
    const dir = join(projects, d);
    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    for (const f of names) {
      if (!f.endsWith(".jsonl")) continue;
      const sid = basename(f, ".jsonl");
      out.push([join(dir, f), sid]);
      for (const sub of subagentFiles(join(dir, sid))) out.push([sub, sid]);
    }
  }
  return out;
}

// ---------------------------------------------------------------- the fill, in its own process

// Reads every transcript from where the server last read it (the offsets it sends on stdin,
// {file: offset}) to its last whole line, newest files first, and writes one JSON line per read
// to stdout: {f: file, s: its session, z: the offset it started from, b: where it stopped, r: replies}.
// The server applies a read only if the file's offset is still z, so nothing counts twice. It
// pauses between reads, so it never takes a core for long. Reads nothing but the transcripts and
// writes nothing but stdout.
export async function fillMain(projects: string) {
  const input = await new Response(Bun.stdin.stream()).text();
  let offsets: Record<string, number> = {}, since = 0;
  try { const j = JSON.parse(input); offsets = j.offsets ?? {}; since = Number(j.since) || 0; } catch {}
  // A file not written since the oldest hour kept (240 days) holds nothing to count.
  const files = allTranscripts(projects).flatMap(([f, sid]) => {
    try { const st = statSync(f); return st.mtimeMs >= since ? [{ f, sid, size: st.size, mtime: st.mtimeMs }] : []; } catch { return []; }
  }).sort((a, b) => b.mtime - a.mtime);
  let read = 0, replies = 0;
  for (const x of files) {
    const z = offsets[x.f] ?? 0;
    let from = x.size < z ? 0 : z; // written anew: from the start (the IDs counted keep it once)
    let start = z;
    while (from < x.size) {
      let c: ReturnType<typeof readChunk>;
      try { c = readChunk(x.f, from, x.size, x.sid); } catch { break; }
      if (!c) break;
      await Bun.write(Bun.stdout, JSON.stringify({ f: x.f, s: x.sid, z: start, b: c.to, r: c.replies }) + "\n");
      read += c.bytes;
      replies += c.replies.length;
      start = from = c.to;
      await Bun.sleep(c.bytes > 256 << 10 ? 8 : 0); // a pause after each big read
    }
  }
  await Bun.write(Bun.stdout, JSON.stringify({ done: true, files: files.length, bytes: read, replies }) + "\n");
}
