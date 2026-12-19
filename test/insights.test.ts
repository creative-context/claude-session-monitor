// Insights' counting on its own (src/stats.ts, src/tokread.ts, src/tokens.ts, src/insights.ts):
// the hours a turn falls in, the most at once, the 240 days kept, a needs-you time and how it
// ends, each reply's tokens counted once, and the reply's shape. Everything is made up and
// happens in a temp folder. Run with `bun test test/insights.test.ts`.

import { beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.CSM_DIR ??= mkdtempSync(join(tmpdir(), "csm-unit-"));
process.env.CSM_APP_SESSIONS ??= join(process.env.CSM_DIR, "app");
process.env.CSM_PROJECTS ??= join(process.env.CSM_DIR, "projects");

let St: typeof import("../src/stats.ts");
let Tr: typeof import("../src/tokread.ts");
let Tk: typeof import("../src/tokens.ts");
let I: typeof import("../src/insights.ts");
let dbm: typeof import("../src/db.ts");
let state: typeof import("../src/state.ts");
const H = 3_600_000, M = 60_000, DAY = 24 * H;
beforeAll(async () => {
  const config = await import("../src/config.ts");
  if (!config.DIR.startsWith(tmpdir())) throw new Error(`not a temp folder: ${config.DIR}`);
  dbm = await import("../src/db.ts");
  St = await import("../src/stats.ts");
  Tr = await import("../src/tokread.ts");
  Tk = await import("../src/tokens.ts");
  I = await import("../src/insights.ts");
  state = await import("../src/state.ts");
  dbm.openDatabase();
});
const rows = (k?: string) => dbm.db.query(`SELECT hour, k, v FROM hours ${k ? "WHERE k = ?" : ""} ORDER BY hour`).all(...(k ? [k] : [])) as { hour: number; k: string; v: number }[];
const clearAll = () => { for (const t of ["hours", "waits", "spans", "tseen", "stoks", "tfiles"]) dbm.db.exec(`DELETE FROM ${t}`); };
const flush = () => { dbm.db.transaction(() => St.flushStats(dbm.db))(); St.statsWritten(); };
const local = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo, d, h, mi).getTime();

describe("hours", () => {
  test("a turn across midnight and across hours splits at each local hour", () => {
    const a = local(2026, 10, 20, 23, 40), b = local(2026, 10, 21, 1, 10);
    const parts = St.byHour(a, b);
    expect(parts.map(([h, x, y]) => [h, y - x])).toEqual([[local(2026, 10, 20, 23), 20 * M], [local(2026, 10, 21, 0), H], [local(2026, 10, 21, 1), 10 * M]]);
    expect(new Date(parts[1][0]).getDate()).toBe(21);
  });
  test("working time goes to work, its project, effort, model and settings, once flushed", () => {
    clearAll();
    const t = Date.now() - 2 * H;
    St.addWorking({ project: "garden-planner", effort: "high", model: "claude-opus-5-5", fast: true, adv: true }, t, t + 30 * M);
    flush();
    const sum = (k: string) => rows(k).reduce((n, r) => n + r.v, 0);
    expect(sum("work")).toBe(30 * M);
    expect(sum("proj:garden-planner")).toBe(30 * M);
    expect(sum("eff:high")).toBe(30 * M);
    expect(sum("model:claude-opus-5-5")).toBe(30 * M);
    expect(sum("fast")).toBe(30 * M);
    expect(sum("adv")).toBe(30 * M);
    expect(sum("ultra")).toBe(0);
  });
  test("busy is the union and conc the deepest overlap; max keys keep the max", () => {
    expect(St.cover([[0, 10], [5, 15], [20, 30]])).toEqual({ busy: 25, most: 2 });
    expect(St.cover([[0, 10], [10, 20]])).toEqual({ busy: 20, most: 1 }); // one ends as the next starts
    clearAll();
    const h = St.hourOf(Date.now() - H);
    St.add(h, "conc", 3);
    flush();
    St.add(h, "conc", 2);
    flush();
    expect(rows("conc")).toEqual([{ hour: h, k: "conc", v: 3 }]);
    St.add(h, "work", 5);
    flush();
    St.add(h, "work", 5);
    flush();
    expect(rows("work")[0].v).toBe(10);
    expect(St.ruleOf("tok:claude-opus-5-5:o")).toBe("add");
    expect(St.ruleOf("busy")).toBe("max");
  });
  test("two sessions working at once in an hour: busy counts the overlap once", () => {
    clearAll();
    const h = St.hourOf(Date.now() - 3 * H);
    St.addWorking({}, h + 10 * M, h + 40 * M);
    St.addWorking({}, h + 20 * M, h + 50 * M);
    flush();
    expect(rows("work")[0].v).toBe(60 * M);
    expect(rows("busy")[0].v).toBe(40 * M);
    expect(rows("conc")[0].v).toBe(2);
  });
  test("hours older than 240 days go", () => {
    clearAll();
    const now = Date.now();
    St.add(St.hourOf(now - 241 * DAY), "work", 1);
    St.add(St.hourOf(now - 239 * DAY), "work", 2);
    flush();
    dbm.db.query("INSERT INTO waits (sid, at, ms) VALUES ('old', ?, 5), ('new', ?, 5)").run(now - 241 * DAY, now - DAY);
    St.pruneStats(now, true);
    expect(rows("work").map((r) => r.v)).toEqual([2]);
    expect((dbm.db.query("SELECT sid FROM waits").all() as { sid: string }[]).map((r) => r.sid)).toEqual(["new"]);
  });
});

describe("turns", () => {
  test("a turn counts once, and only after working since the last one", () => {
    clearAll();
    const s: any = { sid: "t1", stats: undefined };
    const t = Date.now() - H;
    St.noteTurn(s, "done", t); // no working time yet: nothing
    St.workedPiece(s, t - 10 * M, t);
    St.noteTurn(s, "error", t, "API Error: 529 overloaded_error");
    St.noteTurn(s, "error", t, "API Error: 529 overloaded_error"); // read again
    St.workedPiece(s, t + M, t + 2 * M);
    St.noteTurn(s, "error", t + 2 * M, "Claude usage limit reached");
    flush();
    const sum = (k: string) => rows(k).reduce((n, r) => n + r.v, 0);
    expect(sum("t:error")).toBe(2);
    expect(sum("t:done")).toBe(0);
    expect(sum("api:overloaded")).toBe(1);
    expect(sum("api:limit")).toBe(1);
  });
  test("a counted turn the app's summary turns from done to asks, or back, moves with it", () => {
    clearAll();
    const t = Date.now() - 2 * H;
    const s: any = { sid: "t2", since: t, stats: undefined };
    St.workedPiece(s, t - 10 * M, t);
    St.noteTurn(s, "done", t);
    flush();
    St.moveTurn(s, "done", "asks"); // after the write
    flush();
    const sum = (k: string) => rows(k).reduce((n, r) => n + r.v, 0);
    expect([sum("t:done"), sum("t:asks")]).toEqual([0, 1]);
    St.moveTurn(s, "done", "asks"); // already moved: nothing
    St.moveTurn(s, "asks", "done"); // and back, before the write
    flush();
    expect([sum("t:done"), sum("t:asks")]).toEqual([1, 0]);
    s.since = t + H; // a later turn: the earlier one stays as it was counted
    St.moveTurn(s, "done", "asks");
    const u: any = { sid: "t3", since: t, stats: undefined }; // a stopped turn isn't done or asks
    St.workedPiece(u, t - 5 * M, t);
    St.noteTurn(u, "stopped", t);
    St.moveTurn(u, "done", "asks");
    flush();
    expect([sum("t:done"), sum("t:asks"), sum("t:stopped")]).toEqual([1, 0, 1]);
  });
});

describe("needs you", () => {
  const session = (sid: string, more: object = {}): any => ({ sid, status: "waiting", since: 0, first: 0, last: 0, lastMain: 0, inFlight: 0, agents: new Map(), runs: new Map(), ...more });
  const waits = () => dbm.db.query("SELECT sid, at, ms FROM waits ORDER BY sid, at").all() as { sid: string; at: number; ms: number | null }[];
  test("a wait ends at the session's own change, at your act on the card, capped at a day, and survives a restart once", () => {
    clearAll();
    state.sessions.clear();
    const now = Date.now();
    const a = session("wa", { since: now - 30 * M, last: now - 30 * M });
    const b = session("wb", { since: now - 20 * M, last: now - 20 * M });
    const c = session("wc", { since: now - 30 * H, last: now - 30 * H });
    for (const s of [a, b, c]) state.sessions.set(s.sid, s);
    const needs = new Set(["wa", "wb", "wc"]);
    const rule = (s: any) => ({ needs: needs.has(s.sid), stale: false });
    St.checkNeeds(now, rule);
    St.checkNeeds(now + 1000, rule); // a second look adds nothing
    expect(waits().map((w) => [w.sid, w.ms])).toEqual([["wa", null], ["wb", null], ["wc", null]]); // c: past the cap, still open while it needs you
    // A restart: the open ones come back from sessions.db, c's too, though its status's time comes back later (its last event).
    St.useDatabase(dbm.db);
    expect([...St.openWaits().keys()].sort()).toEqual(["wa", "wb", "wc"]);
    c.since = now - 2 * H;
    St.checkNeeds(now, rule);
    expect(waits().filter((w) => w.sid === "wc").length).toBe(1); // no second need for c
    // a: you typed a prompt 10 minutes ago (its status's time); b: you allowed it from the card 5 minutes ago.
    a.status = "working"; a.since = now - 10 * M;
    St.noteCard("wb", now - 5 * M);
    needs.delete("wa"); needs.delete("wb"); needs.delete("wc");
    St.checkNeeds(now, rule);
    expect(waits().map((w) => [w.sid, w.ms])).toEqual([["wa", 20 * M], ["wb", 15 * M], ["wc", 24 * H]]);
    // The same need seen again (the log read again) inserts and ends nothing.
    needs.add("wa");
    a.since = now - 30 * M;
    St.checkNeeds(now, rule);
    needs.delete("wa");
    a.since = now - M;
    St.checkNeeds(now, rule);
    expect(waits().filter((w) => w.sid === "wa").map((w) => w.ms)).toEqual([20 * M]);
    state.sessions.clear();
  });
  test("a question that goes stale after a day ends its wait there", () => {
    clearAll();
    const now = Date.now();
    const s = session("ws", { status: "done", since: now - 26 * H, last: now - 26 * H });
    state.sessions.set("ws", s);
    St.checkNeeds(now - 25 * H, () => ({ needs: true, stale: false }));
    St.checkNeeds(now, () => ({ needs: false, stale: true }));
    expect((dbm.db.query("SELECT ms FROM waits WHERE sid = 'ws'").get() as { ms: number }).ms).toBe(DAY);
    state.sessions.clear();
  });
});

describe("tokens", () => {
  const usage = (o: number, i = 0, w = 0, r = 0) => ({ output_tokens: o, input_tokens: i, cache_creation_input_tokens: w, cache_read_input_tokens: r });
  const reply = (id: string, sid: string, t: number, u: object, model = "claude-opus-5-5", extra: object = {}) =>
    JSON.stringify({ type: "assistant", sessionId: sid, timestamp: new Date(t).toISOString(), message: { id, model, usage: u, content: [{ type: "text", text: "Made-up words." }] }, ...extra });
  test("a reply spread over rows counts once; advisor iterations count under their model; no usage, no parse", () => {
    const t = Date.now() - H;
    const lines = [
      reply("msg_a1", "s1", t, usage(10, 3, 100, 1000)),
      reply("msg_a1", "s1", t, usage(10, 3, 100, 1000)),
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: 'a quoted row: {"usage":{"output_tokens":999}}' }] } }),
      reply("msg_a2", "s1", t, { ...usage(1, 1, 1, 1), iterations: [{ type: "message", ...usage(20, 2, 0, 50) }, { type: "advisor_message", model: "claude-fable-5-2", ...usage(7, 5, 0, 0) }, { type: "message", ...usage(4, 1, 0, 9) }] }),
    ].join("\n") + "\n";
    const buf = Buffer.from(lines);
    const got = Tr.repliesIn(buf, buf.length, "file-session");
    expect(got.length).toBe(2);
    expect(got[0][3]).toEqual([["claude-opus-5-5", 10, 3, 100, 1000]]);
    expect(got[1][3]).toEqual([["claude-opus-5-5", 24, 3, 0, 59], ["claude-fable-5-2", 7, 5, 0, 0]]);
    expect(got[0][2]).toBe("s1"); // the row's own session
  });
  test("two reads that split a reply count it once; a read from a stale offset is refused; a copy with more output adds the difference", () => {
    clearAll();
    const dir = mkdtempSync(join(tmpdir(), "csm-unit-tok-"));
    const f = join(dir, "s2.jsonl");
    const t = Date.now() - 2 * H;
    writeFileSync(f, [reply("msg_b1", "s2", t, usage(50, 1, 0, 0)), reply("msg_b1", "s2", t, usage(50, 1, 0, 0))].join("\n") + "\n");
    let size = Bun.file(f).size;
    const c1 = Tr.readChunk(f, 0, size, "s2")!;
    expect(Tk.applyRead(f, "s2", 0, c1.to, c1.replies)).toBe(true);
    writeFileSync(f, [reply("msg_b1", "s2", t, usage(50, 1, 0, 0)), reply("msg_b1", "s2", t, usage(50, 1, 0, 0)), reply("msg_b1", "s2", t, usage(50, 1, 0, 0)), reply("msg_b2", "s2", t, usage(5, 0, 0, 0))].join("\n") + "\n");
    size = Bun.file(f).size;
    const c2 = Tr.readChunk(f, c1.to, size, "s2")!;
    expect(Tk.applyRead(f, "s2", 0, c2.to, c2.replies)).toBe(false); // not where the file was read to
    expect(Tk.applyRead(f, "s2", c1.to, c2.to, c2.replies)).toBe(true);
    expect(Tk.applyRead(f, "s2", c1.to, c2.to, c2.replies)).toBe(false); // the same read again
    // A forked session's file: the reply copied while it was being written, then whole.
    const g = join(dir, "s3.jsonl");
    writeFileSync(g, [reply("msg_b2", "s2", t, usage(2, 0, 0, 0)), reply("msg_b3", "s3", t, usage(9, 0, 0, 0)), reply("msg_b2", "s2", t, usage(8, 0, 0, 0))].join("\n") + "\n");
    const c3 = Tr.readChunk(g, 0, Bun.file(g).size, "s3")!;
    expect(Tk.applyRead(g, "s3", 0, c3.to, c3.replies)).toBe(true);
    const out = rows().filter((r) => r.k === "tok:claude-opus-5-5:o").reduce((n, r) => n + r.v, 0);
    expect(out).toBe(50 + 8 + 9); // b1 once, b2 at its largest copy in this read (8, so 3 more than the 5 counted), b3
    const top = dbm.db.query("SELECT sid, sum(n) AS n FROM stoks GROUP BY sid ORDER BY sid").all();
    expect(top).toEqual([{ sid: "s2", n: 51 + 5 + 3 }, { sid: "s3", n: 9 }]);
    // A copy with more output than the one counted adds the difference.
    writeFileSync(g, [reply("msg_b2", "s2", t, usage(2, 0, 0, 0)), reply("msg_b3", "s3", t, usage(9, 0, 0, 0)), reply("msg_b2", "s2", t, usage(8, 0, 0, 0)), reply("msg_b2", "s2", t, usage(12, 0, 0, 0))].join("\n") + "\n");
    const c4 = Tr.readChunk(g, c3.to, Bun.file(g).size, "s3")!;
    Tk.applyRead(g, "s3", c3.to, c4.to, c4.replies);
    expect(rows().filter((r) => r.k === "tok:claude-opus-5-5:o").reduce((n, r) => n + r.v, 0)).toBe(50 + 12 + 9);
  });
  test("copies of one reply in one read: the one with the most output counts, wherever the read starts and ends", () => {
    const t = Date.now() - 2 * H;
    const lines = [reply("msg_c1", "s5", t, usage(2, 1, 0, 0)), reply("msg_c2", "s5", t, usage(4)), reply("msg_c1", "s5", t, usage(300, 1, 0, 0)), reply("msg_c1", "s5", t, usage(120, 1, 0, 0))].join("\n") + "\n";
    const buf = Buffer.from(lines);
    const got = Tr.repliesIn(buf, buf.length, "s5");
    expect(got.map((r) => [r[0], r[3][0][1]])).toEqual([[Tr.idHash("msg_c1"), 300], [Tr.idHash("msg_c2"), 4]]); // first-seen order kept
  });
  test("a transcript's read offset goes once its file is gone or untouched for 240 days", () => {
    clearAll();
    const dir = mkdtempSync(join(tmpdir(), "csm-unit-tfiles-"));
    const kept = join(dir, "kept.jsonl"), old = join(dir, "old.jsonl"), gone = join(dir, "gone.jsonl");
    writeFileSync(kept, "");
    writeFileSync(old, "");
    const now = Date.now();
    utimesSync(old, (now - 241 * DAY) / 1000, (now - 241 * DAY) / 1000);
    for (const f of [kept, old, gone]) dbm.db.query("INSERT INTO tfiles (path, sid, off) VALUES (?, 'made-up', 10)").run(f);
    Tk.pruneTokens(now);
    expect((dbm.db.query("SELECT path FROM tfiles").all() as { path: string }[]).map((r) => r.path)).toEqual([kept]);
  });
  test("a session's subagents' files, workflows' included", () => {
    const root = mkdtempSync(join(tmpdir(), "csm-unit-proj-"));
    const p = join(root, "-made-up-project");
    mkdirSync(join(p, "s4", "subagents", "workflows", "wf_1"), { recursive: true });
    writeFileSync(join(p, "s4.jsonl"), "");
    writeFileSync(join(p, "s4", "subagents", "agent-a1.jsonl"), "");
    writeFileSync(join(p, "s4", "subagents", "agent-a1.meta.json"), "{}");
    writeFileSync(join(p, "s4", "subagents", "workflows", "wf_1", "agent-w1.jsonl"), "");
    writeFileSync(join(p, "s4", "subagents", "workflows", "wf_1", "journal.jsonl"), "");
    const all = Tr.allTranscripts(root).map(([f, sid]) => [f.slice(p.length + 1), sid]).sort();
    expect(all).toEqual([["s4.jsonl", "s4"], ["s4/subagents/agent-a1.jsonl", "s4"], ["s4/subagents/workflows/wf_1/agent-w1.jsonl", "s4"]]);
  });
});

describe("the reply", () => {
  test("its shape for each range; the last block is the figures; time and heat add up to them", () => {
    clearAll();
    state.sessions.clear();
    const now = Date.now();
    St.addWorking({ project: "tide-tables", effort: "medium", model: "claude-sonnet-5-5" }, now - 5 * H, now - 4 * H);
    St.addWorking({ project: "seed-catalog", effort: "max", model: "claude-opus-5-5", ultra: true }, now - 9 * DAY, now - 9 * DAY + 20 * M);
    St.add(St.hourOf(now - 3 * H), "t:done", 2);
    flush();
    dbm.db.query("INSERT INTO waits (sid, at, ms) VALUES ('r1', ?, ?), ('r2', ?, ?), ('r3', ?, NULL)").run(now - 6 * H, 4 * M, now - 2 * H, 10 * M, now - 30 * M);
    for (const range of ["day", "week", "month"] as const) {
      const r = I.insights(range, now);
      expect(Object.keys(r).sort()).toEqual(["range", "now", "from", "to", "since", "tokens", "figures", "blocks", "time", "heat", "conc", "turns", "models", "projects", "top", "effort", "settings", "plan", "tasks"].sort());
      expect(Object.keys(r.figures).sort()).toEqual(["needs", "waitMs", "longestWaitMs", "medianWaitMs", "workMs", "atOnce", "out", "inp", "cacheWrite", "cacheRead"].sort());
      expect(Object.keys(r.turns).sort()).toEqual(["done", "asks", "error", "stopped", "apiOverloaded", "apiLimit", "fromCard"].sort());
      expect(Object.keys(r.plan).sort()).toEqual(["pct", "resets", "samples", "refills", "weeks"].sort());
      expect(r.blocks.starts.length).toBe(8);
      expect(r.blocks.starts[7]).toBe(r.from);
      expect(r.blocks.workMs[7]).toBe(r.figures.workMs);
      expect(r.blocks.needs[7]).toBe(r.figures.needs);
      expect(r.blocks.waitMs[7]).toBe(r.figures.waitMs);
      expect(r.blocks.out[7]).toBe(r.figures.out);
      expect(r.time.length).toBe(range === "day" ? 8 : range === "week" ? 7 : 30);
      expect(r.time.reduce((n, x) => n + x.needs, 0)).toBe(r.figures.needs);
      expect(r.heat.length).toBe(7);
      expect(r.heat.flat().reduce((n, x) => n + x, 0)).toBe(r.figures.workMs);
      expect(r.conc.length).toBe(24);
      expect(r.figures.needs).toBe(3);
      expect(r.figures.waitMs).toBe(4 * M + 10 * M + 30 * M);
      expect(r.figures.longestWaitMs).toBe(30 * M);
      expect(r.figures.medianWaitMs).toBe(10 * M);
    }
    const day = I.insights("day", now), month = I.insights("month", now);
    expect(day.figures.workMs).toBe(H);
    expect(day.figures.atOnce).toBe(1);
    expect(day.projects).toEqual([{ name: "tide-tables", workMs: H }]);
    expect(day.effort.medium).toBe(H);
    expect(day.turns.done).toBe(2);
    expect(day.blocks.workMs.slice(0, 7).every((x) => x === 0)).toBe(true);
    expect(I.insights("week", now).blocks.workMs[6]).toBe(20 * M); // nine days ago: the week before
    expect(month.figures.workMs).toBe(H + 20 * M);
    expect(month.settings.ultracodeMs).toBe(20 * M);
    expect(month.models.map((m) => m.model)).toEqual(["claude-sonnet-5-5", "claude-opus-5-5"]);
  });
});

describe("the page's words", () => {
  // Insights' page script is one closure in the page; its word helpers are taken out of the file as written.
  const src = require("node:fs").readFileSync(join(import.meta.dir, "..", "public", "insights.js"), "utf8") as string;
  const cut = (a: string, b: string) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error(`not in insights.js: ${a}`); return src.slice(i, j); };
  const page = new Function(`const H = 36e5; const pad = (n) => String(n).padStart(2, "0");
${cut("const hm = ", "const fig = ")}
${cut("function timeLabels(d)", "// ---------- needed you")}
return { tok, timeLabels };`)();

  test("tokens never read 1000K or 1000M", () => {
    expect([820, 4_200, 52_000, 999_499, 999_999, 3_100_000, 214_000_000, 999_950_000, 1_500_000_000].map(page.tok))
      .toEqual(["820", "4.2K", "52K", "999K", "1.0M", "3.1M", "214M", "1.0B", "1.5B"]);
  });
  test("a week's first bar says it starts at the window's start, before its day", () => {
    const from = new Date(2026, 10, 29, 23, 0).getTime();
    const day = (n: number) => new Date(2026, 10, 30 + n).getTime();
    const slots = Array.from({ length: 7 }, (_, i) => ({ at: day(i), end: day(i + 1) }));
    const L = page.timeLabels({ key: "week", slots, j: { from } });
    expect(L.tips[0]).toBe("Sun, Nov 29, 11 PM – Mon, Nov 30");
    expect(L.tips[1]).toBe("Tue, Dec 1");
    expect(L.labels[0]).toBe("Mon");
  });
});
