// Counts for Insights, per local hour, kept 240 days in sessions.db: time working (with its
// project, effort, model and settings), how many sessions worked at once, how turns ended, what
// you answered from a card, and every time a session needed you with how long it waited. Only
// numbers, times, session IDs and folder names; never what a session says.
//
// Counted once, whatever is read again:
// - Working time comes from src/worked.ts, which counts each moment once (its `to`): each new
//   piece it adds is handed here (setWorkingSink), and the hour totals go to sessions.db in the
//   same transaction as the session row that holds `to` (flushStats, from persist()). A crash
//   loses both or neither, and the log read again after it adds them back once.
// - A turn's ending counts once per session and turn end (the session's `stats.tt`, saved the same way).
// - A needs-you time is one row in `waits`, keyed by the session and when it began, so seeing it
//   again inserts nothing; its wait is written once, when it ends (ms is NULL while it's open).
// - A turn still working and a wait still open are added when /api/insights asks (src/insights.ts),
//   never stored as they go.
// Only from the version that brings them: nothing here is filled in from the event log of before.

import { basename } from "node:path";
import type { Database } from "bun:sqlite";
import { DAY_MS } from "./config.ts";
import { type Session, sessions } from "./state.ts";

export const KEEP_DAYS = 240;
export const HOUR_MS = 3_600_000;
const SPANS_KEEP_MS = 3 * DAY_MS; // the working intervals behind busy and conc, while turns can still close in those hours

// Every key and how it's kept: added up, or the highest value seen. A key with a prefix
// (proj:, eff:, model:, t:, api:, tok:) takes its prefix's rule.
export const KEYS: Record<string, "add" | "max"> = {
  work: "add", // ms working, all sessions together
  busy: "max", // ms any session was working (their turns put together): recounted from the hour's intervals, so it only grows
  conc: "max", // the most sessions working at once
  "proj:": "add", // ms working per project, by the folder's name
  "eff:": "add", // ms working at each effort: low, medium, high, xhigh, max, none (not known)
  "model:": "add", // ms working per model
  fast: "add", // ms working with fast mode on
  ultra: "add", // ms working with ultracode on
  adv: "add", // ms working with an advisor on
  "t:": "add", // turns that ended: t:done, t:asks, t:error, t:stopped
  "api:": "add", // turns that ended on an API error: api:overloaded, api:limit
  card: "add", // answers sent and permissions decided from a card
  "tok:": "add", // tokens per model and kind, tok:<model>:o|i|w|r (output, input, cache write, cache read); src/tokens.ts
};
export const ruleOf = (k: string): "add" | "max" => KEYS[k] ?? KEYS[k.slice(0, k.indexOf(":") + 1)] ?? "add";

// The local hour that holds t, by its start.
export function hourOf(t: number) {
  const d = new Date(t);
  d.setMinutes(0, 0, 0);
  return d.getTime();
}
// [a, b) cut at local hour starts.
export function byHour(a: number, b: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  while (a < b) {
    const h = hourOf(a);
    const end = Math.min(b, h + HOUR_MS);
    out.push([h, a, end]);
    a = end;
  }
  return out;
}

// ---------------------------------------------------------------- what waits for the next write

const adds = new Map<string, number>(); // "hour key" → amount to add
const maxes = new Map<string, number>(); // "hour key" → the value it can't be below
const spansDirty = new Set<number>();
export const statsPending = () => adds.size > 0 || maxes.size > 0 || spansDirty.size > 0;

export function add(hour: number, k: string, v: number) {
  if (!(v > 0)) return;
  const key = `${hour} ${k}`;
  if (ruleOf(k) === "max") maxes.set(key, Math.max(maxes.get(key) ?? 0, v));
  else adds.set(key, (adds.get(key) ?? 0) + v);
}

let dbRef: Database | undefined;
// Insights' tables, on any connection (src/db.ts also checks a file with them before using it).
export function statsTables(d: Database) {
  d.exec("CREATE TABLE IF NOT EXISTS hours (hour INTEGER NOT NULL, k TEXT NOT NULL, v REAL NOT NULL, PRIMARY KEY (hour, k)) WITHOUT ROWID");
  d.exec("CREATE TABLE IF NOT EXISTS spans (hour INTEGER PRIMARY KEY, v TEXT NOT NULL)");
  d.exec("CREATE TABLE IF NOT EXISTS waits (sid TEXT NOT NULL, at INTEGER NOT NULL, ms INTEGER, PRIMARY KEY (sid, at)) WITHOUT ROWID");
  d.exec("CREATE INDEX IF NOT EXISTS waits_at ON waits(at)");
}
export function useDatabase(d: Database) {
  dbRef = d;
  spans.clear();
  statsTables(d);
  // When counting began on this Mac: the first hour, set once.
  d.query("INSERT OR IGNORE INTO meta (key, value) VALUES ('stats_since', ?)").run(String(hourOf(Date.now())));
  open.clear();
  for (const r of d.query("SELECT sid, at FROM waits WHERE ms IS NULL").all() as { sid: string; at: number }[]) open.set(r.sid, { at: r.at, counted: true });
}
export const statsSince = () => Number((dbRef?.query("SELECT value FROM meta WHERE key = 'stats_since'").get() as { value?: string } | null)?.value) || 0;

// Writes what waits, inside the caller's transaction (persist()'s, with the session rows).
// Cleared only after that transaction is in (statsWritten).
let flushing: { adds: Map<string, number>; maxes: Map<string, number>; spans: Set<number> } | undefined;
export function flushStats(d: Database) {
  if (!statsPending()) return;
  flushing = { adds: new Map(adds), maxes: new Map(maxes), spans: new Set(spansDirty) };
  const addQ = d.prepare("INSERT INTO hours (hour, k, v) VALUES (?1, ?2, max(?3, 0)) ON CONFLICT (hour, k) DO UPDATE SET v = max(v + ?3, 0)");
  const maxQ = d.prepare("INSERT INTO hours (hour, k, v) VALUES (?1, ?2, ?3) ON CONFLICT (hour, k) DO UPDATE SET v = max(v, excluded.v)");
  const spanQ = d.prepare("INSERT OR REPLACE INTO spans (hour, v) VALUES (?, ?)");
  const split = (key: string): [number, string] => { const i = key.indexOf(" "); return [Number(key.slice(0, i)), key.slice(i + 1)]; };
  for (const [key, v] of flushing.adds) if (v) addQ.run(...split(key), v); // less only where a turn moved
  for (const [key, v] of flushing.maxes) maxQ.run(...split(key), v);
  for (const h of flushing.spans) spanQ.run(h, JSON.stringify(spans.get(h) ?? []));
}
// The transaction is in: what it wrote no longer waits (anything added meanwhile still does).
export function statsWritten() {
  if (!flushing) return;
  for (const [key, v] of flushing.adds) {
    const left = (adds.get(key) ?? 0) - v;
    if (left) adds.set(key, left); else adds.delete(key);
  }
  for (const [key, v] of flushing.maxes) if ((maxes.get(key) ?? 0) <= v) maxes.delete(key);
  for (const h of flushing.spans) spansDirty.delete(h);
  flushing = undefined;
}
export const statsFailed = () => { flushing = undefined; };

// ---------------------------------------------------------------- working time

// The intervals worked in each recent hour, one per turn piece, so the hour's busy time (their
// union) and the most at once (their deepest overlap) are exact. Kept 3 days in `spans`.
const spans = new Map<number, [number, number][]>();
function spansOf(h: number): [number, number][] {
  let list = spans.get(h);
  if (!list) {
    let saved: [number, number][] = [];
    try { saved = JSON.parse((dbRef?.query("SELECT v FROM spans WHERE hour = ?").get(h) as { v?: string } | null)?.v ?? "[]"); } catch {}
    spans.set(h, (list = Array.isArray(saved) ? saved.filter((x) => Array.isArray(x) && x.length === 2) : []));
  }
  return list;
}
// The union's length and the deepest overlap of some intervals.
export function cover(list: [number, number][]): { busy: number; most: number } {
  const edges: [number, number][] = [];
  for (const [a, b] of list) if (b > a) edges.push([a, 1], [b, -1]);
  edges.sort((x, y) => x[0] - y[0] || x[1] - y[1]); // an end before a start at the same moment
  let n = 0, most = 0, busy = 0, from = 0;
  for (const [t, d] of edges) {
    if (n > 0) busy += t - from;
    n += d;
    from = t;
    most = Math.max(most, n);
  }
  return { busy, most };
}

export type Attrs = { project?: string; effort?: string; fast?: boolean; ultra?: boolean; adv?: boolean; model?: string };
export const attrsOf = (s: Session): Attrs => ({
  project: s.appCwd ? basename(s.appCwd) : s.cwd ? basename(s.cwd) : undefined,
  effort: s.effort, fast: s.fast, ultra: s.ultra, adv: !!s.advisor?.model, model: s.model,
});
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
export const effortKey = (e?: string) => (e && EFFORTS.has(e) ? e : "none");

// Each hour's share of a working time [a, b), by what the session was doing it with, and its
// piece in the hour's intervals. Into `into` (the reply's own totals) instead of the next write
// when given: for a turn still working, added when Insights asks.
export function workingPieces(at: Attrs, a: number, b: number, put: (hour: number, k: string, v: number) => void) {
  for (const [h, x, y] of byHour(a, b)) {
    const ms = y - x;
    put(h, "work", ms);
    if (at.project) put(h, `proj:${at.project}`, ms);
    put(h, `eff:${effortKey(at.effort)}`, ms);
    if (at.model) put(h, `model:${at.model}`, ms);
    if (at.fast) put(h, "fast", ms);
    if (at.ultra) put(h, "ultra", ms);
    if (at.adv) put(h, "adv", ms);
  }
}
// A turn starts past what was counted: its ending will count (even one that ends with no time
// working, such as an API error right after the prompt).
export function turnStarted(s: Session) {
  (s.stats ??= { tt: 0 }).w = true;
}
// A session's new piece of working time (src/worked.ts hands each one over once).
export function workedPiece(s: Session, a: number, b: number) {
  addWorking(attrsOf(s), a, b);
  if (b > a) (s.stats ??= { tt: 0 }).w = true;
}
export function addWorking(at: Attrs, a: number, b: number) {
  if (!(b > a)) return;
  workingPieces(at, a, b, add);
  for (const [h, x, y] of byHour(a, b)) {
    if (Date.now() - h > SPANS_KEEP_MS) continue; // past keeping its intervals: its totals stand
    const list = spansOf(h);
    list.push([x, y]);
    spansDirty.add(h);
    const c = cover(list);
    add(h, "busy", c.busy);
    add(h, "conc", c.most);
  }
}
// The hour's kept intervals, for the reply to put a turn still working with them.
export const keptSpans = (h: number) => (Date.now() - h <= SPANS_KEEP_MS ? spansOf(h) : null);

// ---------------------------------------------------------------- turns and the card

// How the turn that ended at t went, once per session and turn end. An API error says what kind.
export type TurnKind = "done" | "asks" | "error" | "stopped";
export const apiKind = (text?: string): "overloaded" | "limit" | undefined =>
  !text ? undefined : /overload|\b529\b/i.test(text) ? "overloaded" : /rate.?limit|\blimit\b|\b429\b|quota/i.test(text) ? "limit" : undefined;
// A turn counts when it started or worked since the last one counted (m.w) and ends later than it: the log read again adds no working time, so it counts nothing
// again, and neither does a turn read twice (a subagent's permission in between, say).
export function noteTurn(s: Session, kind: TurnKind, t: number, errorText?: string) {
  const m = (s.stats ??= { tt: 0 });
  if (!m.w || !(t > m.tt)) return;
  m.tt = t;
  m.w = undefined;
  m.k = kind;
  const h = hourOf(t);
  add(h, `t:${kind}`, 1);
  const api = kind === "error" ? apiKind(errorText) : undefined;
  if (api) add(h, `api:${api}`, 1);
}

// The Claude app's summary can come after the turn was counted and turn it from done to asks, or
// back: the count moves with it, in the hour it was counted in.
export function moveTurn(s: Session, from: TurnKind, to: TurnKind) {
  const m = s.stats;
  if (!m || m.k !== from || m.tt !== s.since) return;
  m.k = to;
  const h = hourOf(m.tt);
  add(h, `t:${to}`, 1);
  adds.set(`${h} t:${from}`, (adds.get(`${h} t:${from}`) ?? 0) - 1);
}

// You acted from a card at t: an answer sent, a permission allowed or denied. It ends the
// session's needs-you time there.
const acts = new Map<string, number>();
export function noteCard(sid: string, t: number, count = true) {
  acts.set(sid, Math.max(acts.get(sid) ?? 0, t));
  if (count) add(hourOf(t), "card", 1);
}

// ---------------------------------------------------------------- needs you

// The needs-you time open for each session: when it began, and whether its row is this one's
// (a row already there and closed was counted before: nothing more to write for it).
const open = new Map<string, { at: number; counted: boolean }>();
export const openWaits = () => open;
export const WAIT_CAP_MS = DAY_MS;

// What ends a needs-you time, in the event's own time where there is one: your act on the card,
// a day with no change (a question or an error stops counting then), or the session's own
// change (a prompt, work again, ended), its status's time.
export function endOf(s: Session | undefined, at: number, now: number, stale: boolean): number {
  if (!s) return Math.min(now, at + WAIT_CAP_MS);
  const act = acts.get(s.sid);
  if (act != null && act >= at) return act;
  if (stale) return Math.max(at, s.last + DAY_MS);
  // No change of its own since it began (archived, a question answered in the session it passes on,
  // the app's note no longer asking): it ends when it was seen to end.
  if (s.archived || s.since <= at) return now;
  return Math.min(now, s.since);
}

// Each tick and after each change: which sessions need you now, by the one rule (needsNow, from
// src/snapshot.ts). One that starts needing you opens a needs-you time at its status's time;
// one that stops closes it. Written at once: a row is its own proof, so a second look adds nothing.
export function checkNeeds(now: number, needsNow: (s: Session) => { needs: boolean; stale: boolean }) {
  const d = dbRef;
  if (!d) return;
  const ins = d.prepare("INSERT OR IGNORE INTO waits (sid, at, ms) VALUES (?, ?, NULL)");
  const end = d.prepare("UPDATE waits SET ms = ? WHERE sid = ? AND at = ? AND ms IS NULL");
  for (const s of sessions.values()) {
    const { needs, stale } = needsNow(s);
    const o = open.get(s.sid);
    if (needs && !o) {
      const at = Math.min(now, s.since);
      const r = ins.run(s.sid, at);
      open.set(s.sid, { at, counted: r.changes > 0 });
    } else if (!needs && o) {
      if (o.counted) end.run(Math.max(0, Math.min(endOf(s, o.at, now, stale) - o.at, WAIT_CAP_MS)), s.sid, o.at);
      open.delete(s.sid);
    }
  }
  // One whose session left memory: it ended by then, at most at the cap. One still needing you a
  // day on stays open (the reply counts it up to the cap), so a restart finds it and adds no second.
  for (const [sid, o] of open) {
    if (sessions.has(sid)) continue;
    if (o.counted) end.run(Math.max(0, Math.min(endOf(undefined, o.at, now, false) - o.at, WAIT_CAP_MS)), sid, o.at);
    open.delete(sid);
  }
  for (const [sid, t] of acts) if (now - t > DAY_MS) acts.delete(sid);
}

// ---------------------------------------------------------------- keeping 240 days

let pruned = 0;
export function pruneStats(now = Date.now(), force = false): boolean {
  const d = dbRef;
  if (!d || (!force && now - pruned < HOUR_MS)) return false;
  pruned = now;
  const cut = now - KEEP_DAYS * DAY_MS;
  d.transaction(() => {
    d.query("DELETE FROM hours WHERE hour < ?").run(cut);
    d.query("DELETE FROM waits WHERE at < ?").run(cut);
    d.query("DELETE FROM spans WHERE hour < ?").run(now - SPANS_KEEP_MS - HOUR_MS);
  })();
  for (const h of spans.keys()) if (now - h > SPANS_KEEP_MS + HOUR_MS) spans.delete(h);
  return true;
}
