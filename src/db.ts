// History, in SQLite.

import { Database } from "bun:sqlite";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { DIR, LOG, WEEK_MS, FORGET_MS, MAX_SESSIONS } from "./config.ts";
import { type Status, type Session, type Reminder, tasks, sessions, pins, dirty, allDirty, clean, bump, health, FUTURE_SLACK_MS } from "./state.ts";
import { unlinked } from "../closing.ts";
import { relativesOf } from "./desktop.ts";
import { madeTasks } from "./tasks.ts";
import { activeAgents } from "./agents.ts";
import { type Shown, brokenOnce, needsYou, sessionNeedsYou, shownStatus, mostActive } from "./snapshot.ts";
import { addWorked, mergeWorked, parseWorked, setWorkedLoader, setWorkingSink, storedWorked, totalOf, workedMs, workedOf, workedFromLog } from "./worked.ts";
import { pruneTokens, tokenStatements, tokensDatabase } from "./tokens.ts";
import { addWorking, flushStats, pruneStats, statsFailed, statsPending, statsTables, statsWritten, turnStarted, useDatabase, workedPiece } from "./stats.ts";
import { type Position, currentPosition, dropOldPosition, isPosition, oldPosition } from "./log.ts";

// Every session is kept in ~/.claude-session-monitor/sessions.db: the main view shows
// the last 7 days, History shows all of it. Only what the cards show is stored (titles,
// status, the last recap or question), never the conversation.

export let db: Database;
let upsert: ReturnType<Database["prepare"]>;

const FILE = () => join(DIR, "sessions.db");
// A sessions.db that can't be opened (not a database, or damaged where open or a check at the
// start reads) is moved aside as sessions.db.bad, with its -wal and -shm, a fresh one starts and
// gets the rows that can still be read from the old one: the server never fails at startup again
// and again over it. Any other trouble (still locked after the long wait, read-only, a folder in
// its place, a table without a column it needs) isn't the file's fault: History isn't saved this
// run, the page says so, and the file is looked at again every minute (fileWorksAgain).
export let memoryOnly = false;
export function openDatabase() {
  const file = FILE();
  let err: unknown;
  try {
    open(file);
    return;
  } catch (e) {
    try { db?.close(); } catch {}
    err = e;
  }
  const code = (err as { code?: string })?.code ?? "";
  if (code === "SQLITE_NOTADB" || code === "SQLITE_CORRUPT") {
    let bad = `${file}.bad`;
    for (let n = 2; existsSync(bad); n++) bad = `${file}.bad${n}`; // never over an earlier one
    try {
      for (const end of ["", "-wal", "-shm"]) if (existsSync(file + end)) renameSync(file + end, `${bad}${end}`);
      console.error(`${new Date().toISOString()} sessions.db couldn't be opened (${messageOf(err)}); moved it to ${bad.split("/").pop()} and started a new one`);
      open(file);
      salvage(bad);
      return;
    } catch (e) {
      try { db?.close(); } catch {}
      err = e;
    }
  }
  inMemory(err);
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n", 1)[0].slice(0, 200);

// What the page says when History isn't being saved, by what went wrong.
function troubleWords(e: unknown) {
  const code = (e as { code?: string })?.code ?? "";
  const why = code.startsWith("SQLITE_READONLY") ? "it's read-only"
    : code === "SQLITE_BUSY" || code === "SQLITE_LOCKED" ? "another program keeps it locked"
    : code.startsWith("SQLITE_CANTOPEN") || code.startsWith("SQLITE_IOERR") || code === "SQLITE_PERM" ? "it can't be opened"
    : code === "SQLITE_FULL" ? "the disk is full"
    : "it isn't in a form this version can use";
  return `sessions.db can't be used: ${why}.`;
}

function inMemory(e: unknown) {
  console.error(`${new Date().toISOString()} sessions.db can't be used (${messageOf(e)}); History isn't saved until it can be`);
  memoryOnly = true;
  health.storage = troubleWords(e);
  open(":memory:");
}

// Whether sessions.db can be opened and written now, on a connection of its own that changes
// nothing: the same check, then what open() does to the file (its tables, Insights' and the
// tokens', every statement prepared) in a transaction rolled back. Anything open() would trip
// on trips here too, so the server never restarts into the same trouble.
export function fileWorksAgain() {
  let d: Database | undefined;
  try {
    d = new Database(FILE());
    d.exec("PRAGMA busy_timeout = 1000");
    d.exec("PRAGMA journal_mode = WAL");
    checkWhole(d);
    d.exec("BEGIN IMMEDIATE");
    try {
      tables(d);
      statsTables(d);
      for (const st of Object.values(tokenStatements(d))) st.finalize();
      d.query("UPDATE sessions SET last_at = ?1 WHERE last_at > ?2").run(Date.now(), Date.now() + FUTURE_SLACK_MS);
      fillSearch(d);
      for (const sql of STATEMENTS) d.prepare(sql).finalize();
    } finally {
      d.exec("ROLLBACK");
    }
    return true;
  } catch {
    return false;
  } finally {
    try { d?.close(); } catch {}
  }
}

// A file whose pages don't hold together fails at once, with the code a damaged file gets, so
// it's set aside before anything reads it (a damaged index otherwise breaks History later).
function checkWhole(d: Database) {
  const found = (d.query("PRAGMA quick_check").all() as Record<string, string>[]).map((r) => Object.values(r)[0]);
  if (found.length === 1 && found[0] === "ok") return;
  throw Object.assign(new Error(`damaged: ${String(found[0] ?? "").split("\n").slice(0, 2).join(" ")}`), { code: "SQLITE_CORRUPT" });
}

// What can still be read from a set-aside file, into the fresh one: every table both have, so
// History, Insights' hours and tokens and what meta marks as done (filling in working times, when
// counting began) come back as they were, and nothing counts twice. Sessions go a range of rowids
// at a time, so a damaged page loses only its own range; a table without sequential rowids is read
// in one pass, as far as it reads. A sessions row must look like one: a damaged page can read back
// as junk instead of failing. Where reading the log stopped stays behind: the log's tail is read again.
function salvage(bad: string) {
  let old: Database | undefined;
  let sessionsBack = 0;
  try {
    old = new Database(bad, { readonly: true });
    const theirs = new Set((old.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name));
    const mine = db.query("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all() as { name: string; sql: string }[];
    for (const { name, sql } of mine) {
      if (!theirs.has(name) || !/^[a-z]{1,20}$/.test(name)) continue;
      try {
        const n = copyTable(old, name, name === "sessions" && !/WITHOUT ROWID/i.test(sql));
        if (name === "sessions") sessionsBack = n;
      } catch (e) {
        console.error(`${new Date().toISOString()} ${name} couldn't be read back from ${bad.split("/").pop()}: ${messageOf(e)}`);
      }
    }
    fillSearch(db);
    useDatabase(db); // what Insights and tokens hold in memory, from the rows now in
    tokensDatabase(db);
  } catch (e) {
    // A file that isn't a database has nothing to read back: no line for it.
    if ((e as { code?: string })?.code !== "SQLITE_NOTADB") console.error(`${new Date().toISOString()} reading back from ${bad.split("/").pop()} stopped: ${messageOf(e)}`);
  } finally {
    try { old?.close(); } catch {}
    if (sessionsBack) console.error(`${new Date().toISOString()} ${sessionsBack} sessions read back from ${bad.split("/").pop()}`);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sane = (t: unknown) => Number.isInteger(t) && (t as number) > 1_500_000_000_000 && (t as number) < Date.now() + 864e5;
// Which rows of a set-aside file come back, by table.
const KEEP: Record<string, (r: any) => boolean> = {
  sessions: (r) => typeof r.sid === "string" && UUID.test(r.sid) && sane(r.last_at) && (r.first_at == null || sane(r.first_at)),
  meta: (r) => typeof r.key === "string" && r.key !== "log_pos",
};

function copyTable(old: Database, name: string, byRowid: boolean) {
  const theirs = new Set((old.query(`PRAGMA table_info(${name})`).all() as { name: string }[]).map((c) => c.name));
  const cols = (db.query(`PRAGMA table_info(${name})`).all() as { name: string }[]).map((c) => c.name).filter((c) => theirs.has(c));
  if (!cols.length) return 0;
  // meta's values win over the fresh file's (when counting began); elsewhere the fresh file is empty.
  const put = db.prepare(`INSERT OR ${name === "meta" ? "REPLACE" : "IGNORE"} INTO ${name} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`);
  const keep = KEEP[name] ?? (() => true);
  let n = 0;
  const take = (rows: any[]) => db.transaction(() => {
    for (const r of rows) {
      if (!keep(r)) continue;
      try { if (put.run(...cols.map((c) => r[c] ?? null)).changes) n++; } catch {}
    }
  })();
  const list = cols.join(", ");
  if (byRowid) {
    let top = 0;
    try { top = Number((old.query(`SELECT max(rowid) AS n FROM ${name}`).get() as any)?.n) || 0; } catch { top = 1_000_000; }
    const read = old.prepare(`SELECT ${list} FROM ${name} WHERE rowid BETWEEN ?1 AND ?2`);
    for (let from = 0; from <= Math.min(top, 1_000_000); from += 200) {
      try { take(read.all(from, from + 199) as any[]); } catch {}
    }
    read.finalize();
  } else {
    const rows: any[] = [];
    try { for (const r of old.query(`SELECT ${list} FROM ${name}`).iterate()) rows.push(r); } catch {}
    take(rows);
  }
  put.finalize();
  return n;
}

// On the way out: the write-ahead log folded into sessions.db, so the file alone holds it all.
export function closeDatabase() {
  try {
    if (!memoryOnly) db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    db.close();
  }
}

// Without accents or capitals, for History's search: "Éxito", "ÉXITO" and "exito" are one word.
export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const searchText = (r: { title?: string | null; prompt?: string | null; project?: string | null; recap?: string | null }) =>
  fold([r.title, r.prompt, r.project, r.recap].filter(Boolean).join(" "));
let textOf: ReturnType<Database["prepare"]> | undefined;
let setSearch: ReturnType<Database["prepare"]> | undefined;
const refused = new Set<string>();
// A row's search text, from the row as saved: a title or prompt left out of a write keeps its
// saved one. Every write of a row calls it, the Claude app's own rows included (src/desktop.ts).
export function refreshSearch(sid: string) {
  const saved = textOf?.get(sid) as any;
  if (saved) setSearch!.run(searchText(saved), sid);
}

const UPSERT = `INSERT INTO sessions
    (sid, title, prompt, project, cwd, app_cwd, tp, first_at, last_at, status, outcome, recap, ask, error, note, model, pid, archived, task, sched, wait, relay, advisor, advisor_read, pm, worked, stats)
    VALUES ($sid, $title, $prompt, $project, $cwd, $app_cwd, $tp, $first_at, $last_at, $status, $outcome, $recap, $ask, $error, $note, $model, $pid, $archived, $task, $sched, $wait, $relay, $advisor, $advisor_read, $pm, $worked, $stats)
    ON CONFLICT(sid) DO UPDATE SET
      title = coalesce(excluded.title, title), prompt = coalesce(excluded.prompt, prompt),
      project = coalesce(excluded.project, project), cwd = coalesce(excluded.cwd, cwd),
      app_cwd = coalesce(excluded.app_cwd, app_cwd), tp = coalesce(excluded.tp, tp),
      first_at = min(first_at, excluded.first_at), last_at = max(last_at, excluded.last_at),
      status = excluded.status, outcome = excluded.outcome, recap = excluded.recap, ask = excluded.ask,
      error = excluded.error, note = excluded.note, model = coalesce(excluded.model, model),
      pid = excluded.pid, archived = excluded.archived, task = coalesce(excluded.task, task), sched = excluded.sched,
      wait = excluded.wait, relay = excluded.relay,
      -- The advisor and how far its transcript was read go together: while a scan is under way
      -- (no offset), the row keeps the pair it has.
      advisor = CASE WHEN excluded.advisor_read IS NULL THEN advisor ELSE excluded.advisor END,
      advisor_read = coalesce(excluded.advisor_read, advisor_read), pm = coalesce(excluded.pm, pm),
      -- A session met again in memory reads its row's count first (src/worked.ts); one not read yet keeps it.
      worked = coalesce(excluded.worked, worked), stats = coalesce(excluded.stats, stats)`;

// The sessions table, its columns added over time, and meta.
function tables(d: Database) {
  d.exec(`CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY, title TEXT, prompt TEXT, project TEXT, cwd TEXT, app_cwd TEXT, tp TEXT,
    first_at INTEGER, last_at INTEGER, status TEXT, outcome TEXT, recap TEXT, ask TEXT, error TEXT,
    note TEXT, model TEXT, pid INTEGER, archived INTEGER NOT NULL DEFAULT 0)`);
  // Added later: databases from before have no task column yet.
  const cols = (d.query("PRAGMA table_info(sessions)").all() as any[]).map((c) => c.name);
  if (!cols.includes("task")) d.exec("ALTER TABLE sessions ADD COLUMN task TEXT");
  if (!cols.includes("sched")) d.exec("ALTER TABLE sessions ADD COLUMN sched TEXT"); // its reminders and the tasks it set up
  if (!cols.includes("wait")) d.exec("ALTER TABLE sessions ADD COLUMN wait TEXT"); // what a waiting session waits on
  if (!cols.includes("relay")) d.exec("ALTER TABLE sessions ADD COLUMN relay TEXT"); // its turn start and whose question it passes on
  if (!cols.includes("advisor")) d.exec("ALTER TABLE sessions ADD COLUMN advisor TEXT"); // the model that advises it, while one is on
  if (!cols.includes("advisor_read")) d.exec("ALTER TABLE sessions ADD COLUMN advisor_read INTEGER"); // how far its transcript was read for it
  if (!cols.includes("pm")) d.exec("ALTER TABLE sessions ADD COLUMN pm TEXT"); // its permission mode, from the hook's last event
  // When you pinned it, or null. Only the pin route writes it: the upsert below never touches it.
  if (!cols.includes("pinned_at")) d.exec("ALTER TABLE sessions ADD COLUMN pinned_at INTEGER");
  // Its time working per day, the last 8 days, how far it was counted and when a turn still
  // working started (src/worked.ts). Times only.
  if (!cols.includes("worked")) d.exec("ALTER TABLE sessions ADD COLUMN worked TEXT");
  // What History's search looks in (title, prompt, folder and recap), without accents or
  // capitals: SQLite's lower() knows only A to Z, so "Éxito" was never found by "éxito".
  if (!cols.includes("search")) d.exec("ALTER TABLE sessions ADD COLUMN search TEXT");
  // The end of its last turn counted for Insights (src/stats.ts): one time.
  if (!cols.includes("stats")) d.exec("ALTER TABLE sessions ADD COLUMN stats TEXT");
  // Things done once, such as filling in the working times from the log (backfillWorked), and
  // where reading the log stopped (log_pos), written with the rows it covers.
  d.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
  d.exec("CREATE INDEX IF NOT EXISTS sessions_last ON sessions(last_at)");
  d.exec("CREATE INDEX IF NOT EXISTS sessions_task ON sessions(task, first_at)");
}

// Rows from before the search column, or written by an older version, get theirs once.
function fillSearch(d: Database) {
  const missing = d.query("SELECT sid, title, prompt, project, recap FROM sessions WHERE search IS NULL").all() as any[];
  const set = d.prepare("UPDATE sessions SET search = ?1 WHERE sid = ?2");
  if (missing.length) d.transaction(() => { for (const r of missing) set.run(searchText(r), r.sid); })();
  set.finalize();
}

const TEXT_OF = "SELECT title, prompt, project, recap FROM sessions WHERE sid = ?";
const SET_SEARCH = "UPDATE sessions SET search = ?1 WHERE sid = ?2 AND search IS NOT ?1";
const PUT_META = "INSERT OR REPLACE INTO meta (key, value) VALUES (?1, ?2)";
const WORKED_OF = "SELECT worked FROM sessions WHERE sid = ?";
const STATEMENTS = [UPSERT, TEXT_OF, SET_SEARCH, PUT_META, WORKED_OF];

let putMeta: ReturnType<Database["prepare"]> | undefined;
let savedPos = ""; // the position sessions.db holds, as written
let oldDropped = false;

function open(file: string) {
  db = new Database(file);
  // Opening waits for a file another program has busy; once open, a write waits a moment only
  // (BUSY_MS), since the event loop that serves the page waits with it, and a failed write is
  // tried again: where reading the log stopped moves only with the rows.
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA journal_mode = WAL");
  checkWhole(db);
  tables(db);
  useDatabase(db); // Insights' hourly counts and needs-you times (src/stats.ts)
  tokensDatabase(db); // and its tokens, filled only with Count tokens on (src/tokens.ts)
  // A time saved past now (a clock that ran ahead) would keep its session on top for good.
  db.query("UPDATE sessions SET last_at = ?1 WHERE last_at > ?2").run(Date.now(), Date.now() + FUTURE_SLACK_MS);
  upsert = db.prepare(UPSERT);
  textOf = db.prepare(TEXT_OF);
  setSearch = db.prepare(SET_SEARCH); // only when it differs
  fillSearch(db);
  putMeta = db.prepare(PUT_META);
  savedPos = (db.query("SELECT value FROM meta WHERE key = 'log_pos'").get() as { value?: string } | null)?.value ?? "";
  const one = db.prepare(WORKED_OF);
  setWorkedLoader((sid) => parseWorked((one.get(sid) as { worked?: string } | null)?.worked));
  // Each new piece of working time goes to Insights' hours, written with the row that counted it.
  setWorkingSink(workedPiece, turnStarted);
  pins.clear();
  for (const r of db.query("SELECT sid FROM sessions WHERE pinned_at IS NOT NULL").all() as { sid: string }[]) pins.add(r.sid);
  db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`);
}
const BUSY_MS = Number(process.env.CSM_BUSY_MS) || 250;

// Where the last write left reading the log: every event before it is in the rows. Read at the
// start, once loadRecent has the rows back; a start right after an update reads the old file's.
export function savedPosition(): Position | undefined {
  try {
    const p = savedPos ? JSON.parse(savedPos) : undefined;
    if (isPosition(p)) return p;
  } catch {}
  // An older version's file counts only with the rows it was saved with: a sessions.db with no
  // session in it (new, or made after one that couldn't be used) reads the log's tail instead.
  return db.query("SELECT 1 FROM sessions LIMIT 1").get() ? oldPosition() : undefined;
}

// Pins a session or takes its pin off, from its card or its row: this week's (written first
// if it isn't in the database yet) or one only History has. False for a session it doesn't know.
export function setPin(sid: string, on: boolean, now = Date.now()) {
  if (sessions.has(sid) && !written.has(sid)) {
    dirty.add(sid);
    persist();
  }
  const r = db.query("UPDATE sessions SET pinned_at = CASE WHEN $on THEN coalesce(pinned_at, $now) ELSE NULL END WHERE sid = $sid")
    .run({ $on: on ? 1 : 0, $now: now, $sid: sid });
  if (!r.changes) return false;
  if (on) pins.add(sid); else pins.delete(sid);
  bump(sid); // the stream sends it; nothing else of the session changed, so no row is written again
  return true;
}

// Once: the working times of the turns read before counting began, from the event log
// (src/worked.ts says how, and why it never counts twice). Only sessions sessions.db knows get
// any; then it's marked done in meta, so a restart doesn't do it again.
export function backfillWorked() {
  if (db.query("SELECT 1 FROM meta WHERE key = 'worked_backfill'").get()) return;
  const texts = [join(DIR, "events.1.jsonl"), LOG].filter((f) => existsSync(f)).map((f) => readFileSync(f, "utf8"));
  const found = workedFromLog(texts);
  const get = db.prepare("SELECT worked FROM sessions WHERE sid = ?");
  const put = db.prepare("UPDATE sessions SET worked = ? WHERE sid = ?");
  const changed: Session[] = [];
  db.transaction(() => {
    for (const [sid, w] of found) {
      const row = get.get(sid) as { worked: string | null } | null;
      if (!row) continue; // a session without a row gets nothing
      const s = sessions.get(sid);
      const merged = mergeWorked(s ? workedOf(s) : parseWorked(row.worked), w);
      put.run(storedWorked(merged), sid);
      if (s) { s.worked = merged; changed.push(s); }
    }
    db.query("INSERT OR REPLACE INTO meta (key, value) VALUES ('worked_backfill', ?)").run(String(Date.now()));
  })();
  for (const s of changed) bump(s);
  if (!changed.length) bump();
}

// A text column gets text or nothing, whatever reached the session.
const text = (v: unknown) => (typeof v === "string" ? v : v == null ? null : String(v));
export const rowOf = (s: Session) => ({
  $sid: s.sid, $title: text(s.title), $prompt: text(s.prompt),
  $project: s.appCwd ? basename(s.appCwd) : s.cwd ? basename(s.cwd) : null, // the app's folder is steadier than the shell's
  $cwd: s.cwd ?? null, $app_cwd: s.appCwd ?? null, $tp: s.tp ?? null,
  $first_at: s.first, $last_at: s.last, $status: s.status, $outcome: s.outcome ?? null,
  $recap: text(s.recap), $ask: text(s.ask ?? s.askText), $error: text(s.errorText),
  $note: text(s.note), $model: text(s.model), $pid: s.pid ?? null, $archived: s.archived ? 1 : 0,
  $task: s.task ?? null,
  $sched: s.reminders?.length || s.made?.length ? JSON.stringify({ r: s.reminders ?? [], m: s.made ?? [] }) : null,
  // The log resumes where it stopped, so a wait it read before a restart isn't read again.
  $wait: s.status === "waiting" ? JSON.stringify({ w: s.wait, k: s.waitKind, a: s.waitAgent, p: s.waitPrev }) : null,
  // When its turn started, and whose question it passes on: checkRelayed() needs them, and the
  // turns read before a restart aren't read again. Session IDs and a time, nothing typed.
  $relay: s.lastPrompt != null || s.relaysAhead || s.relayed?.length || s.handoff
    ? JSON.stringify({ p: s.lastPrompt, a: s.relaysAhead || undefined, d: s.relayed?.length ? s.relayed : undefined,
      h: s.handoff ? [s.handoff.to, s.handoff.at, s.handoff.got ?? null] : undefined }) : null,
  // The model that advises it, so the card keeps its mark after a restart, and how far its
  // transcript was read for it, so a restart reads only what was added since (src/advisor.ts).
  $advisor: s.advisor?.model ?? null, $advisor_read: s.advisorRead ?? null,
  // Its permission mode, so the card keeps it after a restart: the log resumes past the event that said it.
  $pm: typeof s.pm === "string" && /^[A-Za-z]{1,40}$/.test(s.pm) ? s.pm : null,
  // Its time working per day, without the part of a turn still working (src/worked.ts).
  $worked: storedWorked(s.worked),
  // The end of its last turn counted for Insights (src/stats.ts), so the log read again doesn't count it twice.
  $stats: s.stats?.tt || s.stats?.w ? JSON.stringify({ tt: s.stats.tt, w: s.stats.w || undefined, k: s.stats.k }) : null,
});
const relayOf = (v: unknown): Partial<Session> => {
  try {
    const r = typeof v === "string" ? JSON.parse(v) : null;
    if (!r) return {};
    const ids = Array.isArray(r.d) ? r.d.filter((x: unknown) => typeof x === "string") : [];
    // The session it handed your next step to: its ID, this turn's start, when the message got there.
    const h = Array.isArray(r.h) && typeof r.h[0] === "string" && typeof r.h[1] === "number"
      ? { to: r.h[0], at: r.h[1], ...(typeof r.h[2] === "number" ? { got: r.h[2] } : {}) } : undefined;
    return {
      lastPrompt: typeof r.p === "number" ? r.p : undefined,
      relaysAhead: r.a === true || undefined,
      relayed: ids.length ? ids : undefined,
      handoff: h,
    };
  } catch { return {}; }
};
const statsOf = (v: unknown): Session["stats"] => {
  try {
    const m = typeof v === "string" ? JSON.parse(v) : null;
    return typeof m?.tt === "number" ? { tt: m.tt, ...(m.w === true ? { w: true } : {}), ...(/^(done|asks|error|stopped)$/.test(m.k) ? { k: m.k } : {}) } : undefined;
  } catch { return undefined; }
};
const waitOf = (v: unknown): Partial<Session> => {
  try {
    const w = typeof v === "string" ? JSON.parse(v) : null;
    return w ? { wait: w.w ?? undefined, waitKind: w.k ?? undefined, waitAgent: w.a ?? undefined, waitPrev: w.p ?? undefined } : {};
  } catch { return {}; }
};
export const schedOf = (v: unknown): { r?: Reminder[]; m?: Session["made"] } => {
  try { return typeof v === "string" ? JSON.parse(v) : {}; } catch { return {}; }
};

// Writes the sessions that changed since the last write: the ones a bump marked, or every
// one when a bump didn't say which (all = true looks at every one anyway). A row is
// written only when one of its fields differs from what was written last.
type Row = ReturnType<typeof rowOf>;
const written = new Map<string, Row>();
const sameRow = (a: Row | undefined, b: Row) => {
  if (!a) return false;
  for (const k in b) if ((a as any)[k] !== (b as any)[k]) return false;
  return true;
};
// Whether SQLite refused a row for what's in it (a constraint, a type, a size), rather than
// for the database's own trouble (locked, busy, full, a missing table), which stops every row.
const rowsFault = (e: unknown) => {
  const n = (e as any)?.errno;
  return typeof n !== "number" || [18, 19, 20, 25].includes(n & 0xff); // TOOBIG, CONSTRAINT, MISMATCH, RANGE
};
export function persist(all = false) {
  if (!db) return;
  // Where reading the log stopped goes with the rows it covers, in the same transaction.
  const pos = currentPosition();
  const posText = pos ? JSON.stringify(pos) : "";
  const movePos = posText !== "" && posText !== savedPos;
  if (!all && !allDirty && !dirty.size && !statsPending() && !movePos) return;
  const look = all || allDirty ? [...sessions.values()] : [...dirty].flatMap((sid) => sessions.get(sid) ?? []);
  clean();
  const changed: Row[] = [];
  for (const s of look) {
    let row: Row;
    try { row = rowOf(s); } catch (e) { brokenOnce(s.sid, "not saved", e); continue; } // the others still are
    if (!sameRow(written.get(s.sid), row)) changed.push(row);
  }
  if (!changed.length && !statsPending() && !movePos) return;
  let kept = 0;
  let posWritten = false;
  try {
    db.transaction(() => {
      for (const row of changed) {
        // One row SQLite refuses is left out alone (logged once); trouble with the database
        // itself stops them all, to be tried again on the next write.
        try {
          upsert.run(row);
        } catch (e) {
          if (!rowsFault(e)) throw e;
          brokenOnce(row.$sid, "not saved", e);
          refused.add(row.$sid);
          continue;
        }
        kept++;
        refreshSearch(row.$sid);
      }
      // Insights' hourly counts, with the rows whose `to` and turn mark counted them (src/stats.ts).
      flushStats(db);
      // The position passes these events only when their rows are in: a write whose every row was
      // refused (a table this version can't write) holds it, so a start reads those events again.
      if (movePos && (kept || !changed.length)) {
        putMeta!.run("log_pos", posText);
        posWritten = true;
      }
    })();
  } catch (e) {
    statsFailed(); // they wait for the next write
    for (const row of changed) dirty.add(row.$sid); // still to write: the next write tries them again
    throw e;
  }
  statsWritten();
  if (posWritten) {
    savedPos = posText;
    // The file older versions kept it in goes once sessions.db has one.
    if (!oldDropped && !memoryOnly) { dropOldPosition(); oldDropped = true; }
  }
  // Only once they're in: a write that failed leaves them as not written.
  for (const row of changed) if (!refused.delete(row.$sid)) written.set(row.$sid, row);
}

// On startup, the last week comes back from the database, so a restart loses nothing.
// A row that can't be read back is left out alone (logged once); a query that fails throws, and
// then the log is read from its tail instead of from the saved position (server.ts).
export function loadRecent() {
  const rows = db.query("SELECT * FROM sessions WHERE last_at >= ? AND archived = 0").all(Date.now() - WEEK_MS) as any[];
  for (const r of rows) {
    try { loadRow(r); } catch (e) { brokenOnce(String(r?.sid), "not read back", e); }
  }
}
function loadRow(r: any) {
  {
    // A session saved as busy with no process to check is not busy anymore.
    const status: Status = (r.status === "working" || r.status === "waiting") && !r.pid ? "idle" : r.status ?? "idle";
    // Its time working: a turn saved as working that no process can carry on ends at its last event.
    const worked = parseWorked(r.worked) ?? { to: 0, d: {} };
    if (status === "working" && worked.from == null) worked.from = r.last_at;
    // Only a row saved as working had a turn still open; any other start left behind counts nothing.
    if (status !== "working" && worked.from != null) {
      if (r.status === "working") addWorked(worked, worked.from, r.last_at, (a, b) => addWorking({ project: r.project ?? undefined, model: r.model ?? undefined }, a, b));
      worked.from = undefined;
      worked.to = Math.max(worked.to, r.last_at);
    }
    sessions.set(r.sid, {
      sid: r.sid, status, since: r.last_at, first: r.first_at ?? r.last_at, last: r.last_at, lastMain: r.last_at,
      inFlight: 0, agents: new Map(), runs: new Map(),
      cwd: r.cwd ?? undefined, appCwd: r.app_cwd ?? undefined, tp: r.tp ?? undefined, pid: r.pid ?? undefined,
      title: r.title ?? undefined, prompt: r.prompt ?? undefined, model: r.model ?? undefined,
      recap: r.recap ?? undefined, askText: r.ask ?? undefined, errorText: r.error ?? undefined,
      note: r.note ?? undefined, outcome: r.outcome ?? undefined, classified: Boolean(r.outcome),
      archived: false, task: r.task ?? undefined,
      reminders: schedOf(r.sched).r, made: schedOf(r.sched).m,
      ...relayOf(r.relay),
      advisor: typeof r.advisor === "string" && /^claude-[a-z0-9.-]{1,60}$/.test(r.advisor) ? { model: r.advisor } : undefined,
      advisorRead: typeof r.advisor_read === "number" && r.advisor_read >= 0 ? r.advisor_read : undefined,
      pm: typeof r.pm === "string" && /^[A-Za-z]{1,40}$/.test(r.pm) ? r.pm : undefined,
      ...(status === "waiting" ? waitOf(r.wait) : {}),
      worked,
      stats: statsOf(r.stats),
    });
  }
}

// The same rule as the main view: a session in memory by its live state; one only in the
// database can't be waiting on you anymore, and an archived one never needs you.
export function rowNeedsYou(r: { sid: string; status: string | null; outcome: string | null; last_at: number; archived: number }, now: number) {
  if (r.archived) return false;
  const s = sessions.get(r.sid);
  if (s) return !s.archived && sessionNeedsYou(s, shownStatus(s, activeAgents(s)), now);
  const shown = (r.status === "done" ? r.outcome ?? "done" : r.status) as Shown;
  return shown !== "waiting" && needsYou(shown, r.last_at, now);
}

// History: every session, newest first, optionally filtered by words in its title,
// first prompt, project or last recap, and to the pinned ones. activeOnly: the Most active
// filter's sessions instead, the same ones as Last 7 Days, most time working first.
export function history(q: string, limit: number, offset: number, pinnedOnly = false, activeOnly = false) {
  const like = q ? `%${fold(q).replace(/[%_\\]/g, "\\$&")}%` : null;
  const conds = [
    // A row without its search text yet (written by another version while this one runs) is
    // looked at as before, by SQLite's lower().
    like ? "(search LIKE $like ESCAPE '\\' OR (search IS NULL AND lower(coalesce(title,'') || ' ' || coalesce(prompt,'') || ' ' || coalesce(project,'') || ' ' || coalesce(recap,'')) LIKE $like ESCAPE '\\'))" : "",
    pinnedOnly ? "pinned_at IS NOT NULL" : "", // the Pinned filter
  ].filter(Boolean);
  const now = Date.now();
  const top = activeOnly ? mostActive(now) : [];
  if (activeOnly) conds.push(`sid IN (${top.map((_, i) => `$s${i}`).join(", ") || "NULL"})`);
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
  const params: any = like ? { $like: like } : {};
  top.forEach((sid, i) => { params[`$s${i}`] = sid; });
  const total = (db.query(`SELECT count(*) AS n FROM sessions ${where}`).get(params) as any).n;
  let rows = db.query(`SELECT * FROM sessions ${where} ORDER BY last_at DESC LIMIT $limit OFFSET $offset`)
    .all({ ...params, $limit: activeOnly ? -1 : limit, $offset: activeOnly ? 0 : offset }) as any[];
  if (activeOnly) rows = offset ? [] : rows.sort((a, b) => top.indexOf(a.sid) - top.indexOf(b.sid));
  const workedOfRow = (r: any) => {
    const s = sessions.get(r.sid);
    return s ? workedMs(s, now) : totalOf(parseWorked(r.worked), now);
  };
  return {
    total,
    sessions: rows.map((r) => ({
      sid: r.sid,
      title: r.title || r.prompt || r.project || "Session",
      prompt: r.prompt ?? undefined, // shown when a search matched only the prompt
      project: r.project ?? "",
      cwd: r.app_cwd ?? r.cwd ?? "",
      first: r.first_at,
      last: r.last_at,
      // A closed session whose question the Claude app still marks shows it, as on its card.
      status: r.status === "done" || (r.status === "ended" && r.outcome === "asks" && rowNeedsYou(r, now)) ? (r.outcome ?? "done") : r.status,
      needsYou: rowNeedsYou(r, now),
      recap: r.recap ?? undefined,
      ask: unlinked(r.ask ?? undefined),
      error: r.error ?? undefined,
      note: r.note ?? undefined,
      archived: Boolean(r.archived),
      task: r.task ?? undefined,
      taskName: r.task ? tasks.get(r.task)?.name : undefined,
      pinned: r.pinned_at != null || undefined,
      worked: workedOfRow(r) || undefined, // ms working in the last 7 days (src/worked.ts)
      made: madeTasks(schedOf(r.sched).m, Date.now()),
      ...relativesOf(r.sid),
    })),
  };
}
// After a week a session leaves the main view, a day later it leaves memory. It stays
// in the database, so History keeps it.
export function forgetOld() {
  persist(true); // a sweep of every session, in case a change came without a bump
  const now = Date.now();
  if (pruneStats(now)) pruneTokens(now); // Insights keeps 240 days (looked at once an hour)
  const drop = (sid: string) => {
    sessions.delete(sid);
    written.delete(sid);
  };
  for (const [sid, s] of sessions) if (now - s.last > FORGET_MS) drop(sid);
  if (sessions.size > MAX_SESSIONS) {
    const oldest = [...sessions.values()].sort((a, b) => a.last - b.last);
    for (const s of oldest.slice(0, sessions.size - MAX_SESSIONS)) drop(s.sid);
  }
}
