// What the server reads besides the log: the Claude app's session files (parsed again only when
// they change, written to the database only when they change, one file watched after a turn
// ends), the agent scan that skips quiet sessions, and the workflow name taken from the
// transcript alone. Everything happens in a temp folder. Run with `bun test test/reading.test.ts`.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The folders before any module reads them, and never the real ones.
process.env.CSM_DIR ??= mkdtempSync(join(tmpdir(), "csm-unit-"));
process.env.CSM_APP_SESSIONS ??= join(process.env.CSM_DIR, "app");
process.env.CSM_PROJECTS ??= join(process.env.CSM_DIR, "projects");

let D: typeof import("../src/desktop.ts");
let A: typeof import("../src/agents.ts");
let T: typeof import("../src/turns.ts");
let S: typeof import("../src/session.ts");
let state: typeof import("../src/state.ts");
let dbm: typeof import("../src/db.ts");
let APP = "", PROJECTS = "";
beforeAll(async () => {
  const config = await import("../src/config.ts");
  if (!config.DIR.startsWith(tmpdir())) throw new Error(`not a temp folder: ${config.DIR}`);
  APP = join(config.APP_SESSIONS, "acc", "org");
  PROJECTS = config.PROJECTS;
  mkdirSync(APP, { recursive: true });
  mkdirSync(PROJECTS, { recursive: true });
  D = await import("../src/desktop.ts");
  A = await import("../src/agents.ts");
  T = await import("../src/turns.ts");
  S = await import("../src/session.ts");
  state = await import("../src/state.ts");
  dbm = await import("../src/db.ts");
  dbm.openDatabase();
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const appFile = (n: number, extra: object = {}) =>
  writeFileSync(join(APP, `local_${n}.json`), JSON.stringify({ sessionId: `local_${n}`, cliSessionId: uuid(n), title: `Made-up ${n}`, ...extra }));
const changes = () => (dbm.db.query("SELECT total_changes() AS n").get() as any).n as number;
const newSession = (sid: string, over: Partial<import("../src/state.ts").Session> = {}) => {
  const now = Date.now();
  const s = { sid, status: "done" as const, since: now, first: now, last: now, lastMain: now, inFlight: 0,
    agents: new Map(), runs: new Map(), hydrated: true, ...over };
  state.sessions.set(sid, s);
  return s;
};

describe("app session files", () => {
  test("a file is parsed again only when it changes, and a gone one is dropped", () => {
    const old = Date.now() - 30 * 86_400_000; // older than a week: straight to the history
    appFile(1, { lastActivityAt: old, createdAt: old });
    appFile(2, { lastActivityAt: old, createdAt: old });
    D.readDesktopSessions();
    const after = D.parses;
    D.readDesktopSessions();
    expect(D.parses).toBe(after);
    appFile(2, { lastActivityAt: old, createdAt: old, title: "Made-up 2, renamed" });
    D.readDesktopSessions();
    expect(D.parses).toBe(after + 1);
    expect(state.appTitles.get(uuid(2))).toBe("Made-up 2, renamed");
    expect(state.localToCli.get("local_1")).toBe(uuid(1));
  });

  test("an older session is written to the database only when it changes", () => {
    const old = Date.now() - 40 * 86_400_000;
    appFile(3, { lastActivityAt: old, createdAt: old });
    D.readDesktopSessions();
    const c = changes();
    D.readDesktopSessions();
    D.readDesktopSessions();
    expect(changes()).toBe(c);
    appFile(3, { lastActivityAt: old, createdAt: old, isArchived: true });
    D.readDesktopSessions();
    expect(changes()).toBe(c + 1);
    const row = dbm.db.query("SELECT archived FROM sessions WHERE sid = ?").get(uuid(3)) as any;
    expect(row.archived).toBe(1);
  });

  test("after a turn ends, the session's own file is read again within a second or so", async () => {
    const sid = uuid(4);
    appFile(4, { lastActivityAt: Date.now() });
    D.readDesktopSessions();
    const s = newSession(sid, { classified: true, outcome: "asks", askText: "Tell me which one to keep." });
    D.readAppFileSoon(sid, 20, 2000);
    appFile(4, { lastActivityAt: Date.now(), lastAssistantUuid: "u9", lastTurnEdgeAt: Date.now(),
      postTurnSummary: { summarizes_uuid: "u9", status_category: "completed" } });
    await Bun.sleep(150);
    expect(s.appAsk).toEqual({ text: "", edge: expect.any(Number) });
    expect(s.outcome).toBe("done"); // the app read the turn as done
  });
});

describe("a guessed ask waits for the app's summary", () => {
  const transcript = (n: number) => {
    const tp = join(PROJECTS, `made-up-${n}.jsonl`);
    writeFileSync(tp, JSON.stringify({ type: "assistant", message: { role: "assistant",
      content: [{ type: "text", text: "Two drafts are ready. Tell me which one to keep." }] } }) + "\n");
    return tp;
  };

  test("a desktop session holds it, then asks once the wait is over", () => {
    appFile(5, { lastActivityAt: Date.now() });
    D.readDesktopSessions();
    const s = newSession(uuid(5), { since: Date.now() - 900, tp: transcript(5) });
    T.classifyTurn(s);
    expect(s.classified).toBeFalsy();
    s.since = Date.now() - 800 - D.APP_SUMMARY_WAIT_MS;
    T.classifyTurn(s);
    expect(s.classified).toBe(true);
    expect(s.outcome).toBe("asks");
  });

  test("with the summary in, it doesn't wait, and the summary decides", () => {
    appFile(6, { lastActivityAt: Date.now() });
    D.readDesktopSessions();
    const s = newSession(uuid(6), { since: Date.now() - 900, tp: transcript(6) });
    s.appAsk = { text: "", edge: Date.now() };
    T.classifyTurn(s);
    expect(s.classified).toBe(true);
    expect(s.outcome).toBe("done");
  });

  test("a terminal session asks right away", () => {
    const s = newSession("terminal-session", { since: Date.now() - 900, tp: transcript(7) });
    T.classifyTurn(s);
    expect(s.outcome).toBe("asks");
  });
});

describe("agent scan", () => {
  const assistant = (content: object[], stop = "end_turn") =>
    JSON.stringify({ type: "assistant", message: { role: "assistant", content, stop_reason: stop, usage: { input_tokens: 1 } } }) + "\n";
  const sessionWithAgents = (name: string) => {
    const tp = join(PROJECTS, `${name}.jsonl`);
    writeFileSync(tp, "");
    const sub = join(PROJECTS, name, "subagents");
    mkdirSync(sub, { recursive: true });
    return { s: newSession(name, { tp }), sub };
  };

  test("a session whose folders didn't change is skipped, until an agent is added", () => {
    const { s, sub } = sessionWithAgents("quiet");
    writeFileSync(join(sub, "agent-a1.jsonl"), assistant([{ type: "text", text: "done" }]));
    A.scanAllAgents();
    expect(s.agents.get("a1")?.finished).toBe(true);
    const w = A.walks;
    A.scanAllAgents();
    A.scanAllAgents();
    expect(A.walks).toBe(w);
    writeFileSync(join(sub, "agent-a2.jsonl"), assistant([{ type: "text", text: "done" }]));
    A.scanAllAgents();
    expect(A.walks).toBe(w + 1);
    expect(s.agents.has("a2")).toBe(true);
  });

  test("an agent that works again after it stopped is walked every pass", () => {
    const { s, sub } = sessionWithAgents("again");
    writeFileSync(join(sub, "agent-b1.jsonl"), assistant([{ type: "text", text: "done" }]));
    A.scanAllAgents();
    const t = Date.now();
    S.apply({ sid: "again", ev: "SubagentStop", agent: "b1", t } as any);
    S.apply({ sid: "again", ev: "PreToolUse", agent: "b1", tool: "Read", d: "notes.md", t: t + 1 } as any);
    expect(s.agents.get("b1")?.finished).toBe(false);
    // Its transcript grows; the folder's time doesn't change.
    appendFileSync(join(sub, "agent-b1.jsonl"), JSON.stringify({ type: "user", message: { content: "One more file" } }) + "\n" +
      assistant([{ type: "tool_use", name: "Read", input: { file_path: "notes.md" } }], "tool_use"));
    const w = A.walks;
    A.scanAllAgents();
    A.scanAllAgents();
    expect(A.walks).toBe(w + 2);
    expect(s.agents.get("b1")?.finished).toBe(false);
  });

  test("an agent that handed its report back is finished, one still calling it is not", () => {
    const { s, sub } = sessionWithAgents("handback");
    const handback = assistant([{ type: "tool_use", id: "h1", name: "SubagentHandback", input: { report: "Made-up report." } }], "tool_use");
    writeFileSync(join(sub, "agent-h1.jsonl"), handback);
    A.scanAllAgents();
    expect(s.agents.get("h1")?.finished).toBeFalsy(); // the call hasn't gone through yet
    appendFileSync(join(sub, "agent-h1.jsonl"), JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "h1", content: "Report delivered." }] } }) + "\n");
    A.scanAllAgents();
    expect(s.agents.get("h1")?.finished).toBe(true);
  });

  test("an agent's detail is one line of 160 characters at most", () => {
    const { s, sub } = sessionWithAgents("long");
    const command = "echo " + "x".repeat(400) + "\n  && echo done";
    writeFileSync(join(sub, "agent-c1.jsonl"), assistant([{ type: "tool_use", name: "Bash", input: { command } }], "tool_use"));
    A.scanAllAgents();
    const a = s.agents.get("c1")!;
    expect(a.tool).toBe("Bash");
    expect(a.detail!.length).toBe(160);
    expect(a.detail).not.toContain("\n");
  });

  test("an agent that ended its turn with its own command running works until the command's notice", () => {
    const { s, sub } = sessionWithAgents("bgwait");
    const side = (row: object) => JSON.stringify({ isSidechain: true, timestamp: new Date().toISOString(), ...row }) + "\n";
    const file = join(sub, "agent-d1.jsonl");
    writeFileSync(file,
      side({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "sleep 600", description: "Wait for the made-up suite" } }], stop_reason: "tool_use" } }) +
      side({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: "Command running in background with ID: bgd1. Output is being written to: /tmp/x" }] } }) +
      // A Read whose text quotes the same words starts nothing.
      side({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu2", name: "Read", input: { file_path: "notes.md" } }], stop_reason: "tool_use" } }) +
      side({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu2", content: "Command running in background with ID: quoted1." }] } }) +
      side({ type: "assistant", message: { content: [{ type: "text", text: "Waiting." }], stop_reason: "end_turn" } }));
    S.apply({ sid: "bgwait", ev: "SubagentStop", agent: "d1", t: Date.now() } as any);
    A.scanAllAgents();
    const a = s.agents.get("d1")!;
    expect(a.finished).toBe(true);
    expect(a.commands?.map((c) => c.id)).toEqual(["bgd1"]);
    expect(A.activeAgents(s).map((x) => x.id)).toEqual(["d1"]);
    expect(a.detail).toBe("Wait for the made-up suite");
    const { shownStatus } = require("../src/snapshot.ts");
    expect(shownStatus(s, A.activeAgents(s))).toBe("working");
    // The command ends: Claude Code queues its notice in the agent's transcript.
    appendFileSync(file, side({ type: "attachment", attachment: { type: "queued_command", prompt: "<task-notification> <task-id>bgd1</task-id> <status>completed</status>" } }));
    A.scanAllAgents();
    expect(A.activeAgents(s)).toEqual([]);
    expect(shownStatus(s, A.activeAgents(s))).toBe("done");
  });

  test("an agent's command can end in its session's queue instead of its own transcript", () => {
    const { s, sub } = sessionWithAgents("bgqueue");
    const side = (row: object) => JSON.stringify({ isSidechain: true, timestamp: new Date().toISOString(), ...row }) + "\n";
    writeFileSync(join(sub, "agent-e1.jsonl"),
      side({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu1", name: "Bash", input: { command: "sleep 600", description: "Wait for the made-up suite" } }], stop_reason: "tool_use" } }) +
      side({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: "Command running in background with ID: bge1. Output is being written to: /tmp/x" }] } }) +
      side({ type: "assistant", message: { content: [{ type: "text", text: "Waiting." }], stop_reason: "end_turn" } }));
    S.apply({ sid: "bgqueue", ev: "SubagentStop", agent: "e1", t: Date.now() } as any);
    A.scanAllAgents();
    expect(A.activeAgents(s).map((x) => x.id)).toEqual(["e1"]);
    appendFileSync(s.tp!, JSON.stringify({ type: "queue-operation", operation: "enqueue", content: "<task-notification>\n<task-id>bge1</task-id>\n<status>completed</status>\n</task-notification>" }) + "\n");
    A.scanAllAgents();
    expect(A.activeAgents(s)).toEqual([]);
  });
});

describe("background work in a transcript", () => {
  const at = new Date().toISOString();
  const call = (id: string, name: string, input: object) =>
    JSON.stringify({ type: "assistant", timestamp: at, message: { content: [{ type: "tool_use", id, name, input }] } }) + "\n";
  const result = (id: string, text: string, data?: object) =>
    JSON.stringify({ type: "user", timestamp: at, ...(data ? { toolUseResult: data } : {}), message: { content: [{ type: "tool_result", tool_use_id: id, content: text }] } }) + "\n";
  const queued = (body: string) => JSON.stringify({ type: "queue-operation", operation: "enqueue", content: `<task-notification>\n${body}\n</task-notification>` }) + "\n";
  const file = (name: string, text: string) => {
    const f = join(PROJECTS, name);
    writeFileSync(f, text);
    return f;
  };

  test("a command moved to the background after its timeout, said only in the text, counts", () => {
    const f = file("timeout.jsonl", call("t1", "Bash", { command: "make", description: "Build the made-up site" }) +
      result("t1", "Command did not complete within its 120s timeout and was moved to the background (ID: bto1). Output is being written to: /tmp/x"));
    expect(A.openCommands(f).map((c) => [c.id, c.detail])).toEqual([["bto1", "Build the made-up site"]]);
  });

  test("a Monitor counts until it ends or expires; its events don't end it", () => {
    const started = call("m1", "Monitor", { description: "Watch the made-up queue", command: "tail -f q.log" }) +
      result("m1", "Monitor started (task bmo1, expires in 15m unless the source ends first).", { taskId: "bmo1", timeoutMs: 900000, persistent: false });
    const event = queued("<task-id>bmo1</task-id>\n<summary>Monitor event: \"Watch the made-up queue\"</summary>\n<event>job 4 exit 0</event>");
    const f = file("monitor.jsonl", started + event);
    const [m] = A.openCommands(f);
    expect([m.id, m.monitor, m.until! - m.at]).toEqual(["bmo1", true, 900000]);
    expect(A.openCommands(file("monitor-done.jsonl", started + event + queued("<task-id>bmo1</task-id>\n<status>completed</status>")))).toEqual([]);
    expect(A.openCommands(file("monitor-gone.jsonl", started + queued("<task-id>bmo1</task-id>\n<event>[Monitor expired after 15m with no events delivered.]</event>")))).toEqual([]);
  });

  test("a session watching a Monitor after its turn shows working, until the watch expires", () => {
    const tp = file("watching.jsonl", call("m2", "Monitor", { description: "Watch the made-up deploy" }) +
      result("m2", "Monitor started (task bmo2, expires in 15m).", { taskId: "bmo2", timeoutMs: 900000 }));
    const s = newSession("watching", { tp });
    A.scanCommands(s);
    expect(A.activeCommands(s).map((c) => c.detail)).toEqual(["Watch the made-up deploy"]);
    s.commands![0].until = Date.now() - 1; // its 15 minutes are up
    expect(A.activeCommands(s)).toEqual([]);
  });
});

describe("usage readings", () => {
  test("within a week the share only goes up: a lower reading is an old one, and left out", async () => {
    const config = await import("../src/config.ts");
    const usage = await import("../src/usage.ts");
    const resets = Math.floor(Date.now() / 1000) + 3 * 86400;
    let n = 0;
    const write = (pct: number) => {
      const f = join(config.DIR, "usage.json");
      writeFileSync(f, JSON.stringify({ at: Date.now() / 1000 + n, week: { used_percentage: pct, resets_at: resets }, five_hour: null }));
      const t = Date.now() / 1000 + ++n; // a new mtime each time, as the server tells writes apart by it
      utimesSync(f, t, t);
      usage.readUsage();
      return usage.usageView(Date.now())?.week;
    };
    expect(write(20)?.pct).toBe(20);
    expect(write(8)?.pct).toBe(20); // a session that started again handed over an old number
    expect(write(25)?.pct).toBe(25);
    const kept = readFileSync(join(config.DIR, "usage-history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).pct);
    expect(kept).toEqual([20, 25]);
    // Old lower lines already in the history stay out of the week's curve. (A drop of more than
    // 20 points would be a limit reset: see below.)
    appendFileSync(join(config.DIR, "usage-history.jsonl"), JSON.stringify({ at: Date.now() + 9e5, pct: 12, resets: resets * 1000 }) + "\n");
    usage.loadHistory();
    expect(usage.usageView(Date.now())?.week?.samples.map((x) => x[1])).toEqual([20, 25]);
  });
});

describe("usage readings by their time", () => {
  test("a reading measured before the one held is left out, 5-hour share included", async () => {
    const config = await import("../src/config.ts");
    const usage = await import("../src/usage.ts");
    const resets = Math.floor(Date.now() / 1000) + 3 * 86400;
    const f = join(config.DIR, "usage.json");
    let n = 100;
    const write = (at: number, week: number, five: number) => {
      writeFileSync(f, JSON.stringify({ at, week: { used_percentage: week, resets_at: resets }, five_hour: { used_percentage: five, resets_at: resets - 86400 } }));
      const t = Date.now() / 1000 + ++n; // a new mtime each time
      utimesSync(f, t, t);
      usage.readUsage();
      return usage.usageView(Date.now());
    };
    const now = Date.now() / 1000 + 50;
    expect(write(now, 30, 40)?.five?.pct).toBe(40);
    expect(write(now - 600, 30, 10)?.five?.pct).toBe(40); // measured ten minutes earlier: older news
    expect(write(now + 60, 31, 12)?.five?.pct).toBe(12); // newer: the 5-hour share may go down
  });
});

// A limit reset starts the week's allowance again at 0% and keeps the week's reset time: the
// share drops, and a second reading confirms it. Old readings, lower or higher, still can't fake
// one. The module's state is shared by the tests, so each one starts from an empty history and
// no reading held, with its own week and times later than any before.
describe("limit resets", () => {
  const H = 3600_000, M = 60_000;
  let config: typeof import("../src/config.ts");
  let usage: typeof import("../src/usage.ts");
  let mt = Date.now() / 1000 + 10_000;
  let week = 0;
  beforeAll(async () => {
    config = await import("../src/config.ts");
    usage = await import("../src/usage.ts");
  });
  const fresh = () => {
    writeFileSync(join(config.DIR, "usage-history.jsonl"), "");
    usage.loadHistory();
    rmSync(join(config.DIR, "usage.json"), { force: true });
    usage.readUsage();
    week++;
    return { resets: Date.now() + 4 * 86400_000 + week * 3 * H, t0: Date.now() + 2 * H + week * 30 * H };
  };
  const read = (resets: number, at: number, pct: number) => {
    const f = join(config.DIR, "usage.json");
    writeFileSync(f, JSON.stringify({ at, week: { used_percentage: pct, resets_at: resets / 1000 }, five_hour: null }));
    utimesSync(f, ++mt, mt); // a new mtime each time, as the server tells writes apart by it
    usage.readUsage();
    return usage.usageView(Date.now())!.week!;
  };
  const kept = () => readFileSync(join(config.DIR, "usage-history.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).pct);

  test("a reset confirmed by a second reading starts a new allowance, kept in the history", () => {
    const { resets, t0 } = fresh();
    read(resets, t0, 40);
    read(resets, t0 + H, 80);
    expect(read(resets, t0 + 2 * H, 96).pct).toBe(96);
    // The drop alone is only a candidate: nothing shown, nothing kept.
    let w = read(resets, t0 + 3 * H, 3);
    expect([w.pct, w.refills]).toEqual([96, []]);
    expect(kept()).toEqual([40, 80, 96]);
    w = read(resets, t0 + 3 * H + 5 * M, 5);
    expect(w.pct).toBe(5);
    expect(w.refills).toEqual([{ at: t0 + 3 * H, before: 96 }]);
    expect(w.samples).toEqual([[t0, 40], [t0 + H, 80], [t0 + 2 * H, 96], [t0 + 3 * H, 3], [t0 + 3 * H + 5 * M, 5]]);
    expect(kept()).toEqual([40, 80, 96, 3, 5]);
    expect(usage.highest(resets)).toBe(5);
  });

  test("the probe is due while a reset waits, and no longer once it's confirmed", () => {
    const { resets, t0 } = fresh();
    read(resets, t0, 90);
    read(resets, t0 + H, 4);
    const held = usage.usageView(Date.now())!.at;
    expect(held).toBe(t0);
    // A session worked after the held reading: the probe looks again, and brings the confirmation.
    expect(usage.probeDue(t0 + H + 10 * M, t0 + H + 5 * M, held)).toBe(true);
    read(resets, t0 + H + 10 * M, 6);
    const at = usage.usageView(Date.now())!.at;
    expect(at).toBe(t0 + H + 10 * M);
    expect(usage.probeDue(at + 3 * M, at + 2 * M, at)).toBe(false); // where it used to stay due
  });

  test("an old lower reading within 20 points is ignored, as before", () => {
    const { resets, t0 } = fresh();
    read(resets, t0, 60);
    let w = read(resets, t0 + H, 45);
    w = read(resets, t0 + 2 * H, 47);
    expect([w.pct, w.refills]).toEqual([60, []]);
    expect(kept()).toEqual([60]);
  });

  test("after a reset, an old higher reading is rejected, until enough time has gone by", () => {
    const { resets, t0 } = fresh();
    read(resets, t0, 96);
    read(resets, t0 + H, 2);
    read(resets, t0 + H + 2 * M, 5);
    // A session that starts again hands over a number from before the reset, with a new time.
    expect(read(resets, t0 + H + 10 * M, 95).pct).toBe(5);
    expect(read(resets, t0 + H + 20 * M, 12).pct).toBe(12); // real use climbs slowly
    expect(read(resets, t0 + 7 * H, 40).pct).toBe(40); // six hours later, a climb under 30 points more is taken
    const w = usage.usageView(Date.now())!.week!;
    expect(w.refills).toEqual([{ at: t0 + H, before: 96 }]);
    expect(kept()).toEqual([96, 2, 5, 12, 40]);
  });

  test("after a reset, an old high reading with a fresh time after a long gap is held and then dropped", () => {
    const { resets, t0 } = fresh();
    read(resets, t0, 96);
    read(resets, t0 + H, 2);
    read(resets, t0 + H + 2 * M, 5);
    // Eight hours on, a stale 96 looks new: nothing shown, nothing kept.
    expect(read(resets, t0 + 9 * H, 96).pct).toBe(5);
    expect(kept()).toEqual([96, 2, 5]);
    // The real reading is lower than the held one, so the held one was old.
    expect(read(resets, t0 + 9 * H + 5 * M, 12).pct).toBe(12);
    expect(read(resets, t0 + 9 * H + 10 * M, 13).pct).toBe(13);
    expect(usage.usageView(Date.now())!.week!.refills).toEqual([{ at: t0 + H, before: 96 }]);
    expect(kept()).toEqual([96, 2, 5, 12, 13]);
  });

  test("after a reset, a real big climb after a long gap is confirmed by the next reading", () => {
    const { resets, t0 } = fresh();
    read(resets, t0, 96);
    read(resets, t0 + H, 2);
    read(resets, t0 + H + 2 * M, 5);
    expect(read(resets, t0 + 9 * H, 70).pct).toBe(5);
    expect(read(resets, t0 + 9 * H + 30_000, 71).pct).toBe(5); // under a minute later
    expect(read(resets, t0 + 9 * H + 5 * M, 72).pct).toBe(72);
    expect(kept()).toEqual([96, 2, 5, 72]);
  });

  test("a candidate is dropped by a reading back near the top, and too soon or equal doesn't confirm", () => {
    const { resets, t0 } = fresh();
    read(resets, t0, 90);
    read(resets, t0 + H, 20); // candidate
    read(resets, t0 + H + 5 * M, 85); // near the top: the 20 was old news
    let w = read(resets, t0 + H + 20 * M, 25); // a candidate of its own, not a confirmation
    expect([w.pct, w.refills]).toEqual([90, []]);
    w = read(resets, t0 + H + 20 * M + 30_000, 30); // under a minute later
    expect(w.pct).toBe(90);
    w = read(resets, t0 + H + 30 * M, 25); // the same share ten minutes on
    expect(w.pct).toBe(90);
    w = read(resets, t0 + H + 36 * M, 25); // the same share a quarter of an hour on
    expect([w.pct, w.refills]).toEqual([25, [{ at: t0 + H + 20 * M, before: 90 }]]);
    expect(kept()).toEqual([90, 25]);
  });

  test("a newer reading lower than the candidate takes its place", () => {
    const { resets, t0 } = fresh();
    read(resets, t0, 92);
    read(resets, t0 + H, 30); // an old number, as it turns out
    read(resets, t0 + H + 5 * M, 1); // the real reset
    const w = read(resets, t0 + H + 15 * M, 2);
    expect([w.pct, w.refills]).toEqual([2, [{ at: t0 + H + 5 * M, before: 92 }]]);
  });

  test("on startup a reading far under the history's top waits as a candidate, and the next one confirms it", () => {
    const { resets, t0 } = fresh();
    read(resets, t0, 50);
    read(resets, t0 + H, 92);
    rmSync(join(config.DIR, "usage.json")); // as after a restart: no reading held, the history kept
    usage.readUsage();
    usage.loadHistory();
    let w = read(resets, t0 + 2 * H, 8);
    expect([w.pct, w.refills]).toEqual([92, []]);
    w = read(resets, t0 + 2 * H + 5 * M, 10);
    expect([w.pct, w.refills]).toEqual([10, [{ at: t0 + 2 * H, before: 92 }]]);
    // A start-up reading with no real time can't be one.
    const again = fresh();
    read(again.resets, again.t0, 70);
    rmSync(join(config.DIR, "usage.json"));
    usage.readUsage();
    read(again.resets, 1000, 3);
    w = read(again.resets, again.t0 + 20 * M, 4);
    expect([w.pct, w.refills]).toEqual([70, []]);
  });

  test("the history read again gives the same resets, and old lower lines stay out", () => {
    const { resets, t0 } = fresh();
    const line = (at: number, pct: number) => JSON.stringify({ at, pct, resets }) + "\n";
    writeFileSync(join(config.DIR, "usage-history.jsonl"),
      line(t0, 50) + line(t0 + H, 88) + line(t0 + 2 * H, 4) + line(t0 + 3 * H, 9) + line(t0 + 4 * H, 30) + line(t0 + 5 * H, 96) + line(t0 + 6 * H, 1));
    usage.loadHistory();
    expect(usage.highest(resets)).toBe(1);
    const w = read(resets, t0 + 7 * H, 11);
    expect(w.pct).toBe(11);
    expect(w.refills).toEqual([{ at: t0 + 2 * H, before: 88 }, { at: t0 + 6 * H, before: 96 }]);
    expect(w.samples.map((x) => x[1])).toEqual([50, 88, 4, 9, 30, 96, 1, 11]);
    // Within 20 points under the top is an old line, as before: not a reset.
    appendFileSync(join(config.DIR, "usage-history.jsonl"), line(t0 + 8 * H, 3));
    usage.loadHistory();
    expect(usage.usageView(Date.now())!.week!.refills.length).toBe(2);
  });

  test("Insights' earlier weeks count the week's total, past 100 after a reset", () => {
    fresh();
    const D = 86400_000;
    const resets = Date.now() - 2 * D; // a week that ended two days ago
    const start = resets - 7 * D;
    const line = (at: number, pct: number) => JSON.stringify({ at, pct, resets }) + "\n";
    writeFileSync(join(config.DIR, "usage-history.jsonl"),
      line(start + 0.5 * D, 30) + line(start + 1.5 * D, 95) + line(start + 1.7 * D, 80) + line(start + 2.5 * D, 6) + line(start + 3.5 * D, 40));
    usage.loadHistory();
    expect(usage.planWeeks(null, Date.now())).toEqual([[0, 30, 95, 106, 140, 140, 140, 140]]);
  });
});

describe("workflow names", () => {
  const runTranscript = (name: string, input: object) => {
    const tp = join(PROJECTS, `${name}.jsonl`);
    writeFileSync(tp,
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu1", name: "Workflow", input }] } }) + "\n" +
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: "Started run wf-123" }] } }) + "\n");
    return newSession(name, { tp });
  };

  test("from the script's file name, without opening the script", () => {
    const script = join(PROJECTS, "nightly-review.js");
    writeFileSync(script, "export const meta = { name: 'from-the-file', description: 'Read from disk' };");
    const s = runTranscript("wf-path", { scriptPath: script });
    expect(A.runName(s, "wf-123")).toMatchObject({ name: "nightly-review", description: undefined });
  });

  test("from a script passed inline, as the transcript has it", () => {
    const s = runTranscript("wf-inline", { script: "export const meta = { name: 'made-up-flow', description: 'Checks the drafts' };" });
    expect(A.runName(s, "wf-123")).toMatchObject({ name: "made-up-flow", description: "Checks the drafts" });
  });
});

describe("a plan whose steps were set long ago", () => {
  const tool = (name: string, input: object) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu", name, input }] } });
  const items = (...st: string[]) => tool("mcp__ccd_turn__update_plan", { items: st.map((s, i) => ({ content: `Made-up step ${i + 1}`, status: s })) });
  // About 3 MB of other lines, as a long session writes between two calls: replies with a
  // cut-in-two accent, and a line of another kind that carries a copy of the conversation,
  // plan calls included, which never counts.
  const filler = () => {
    const out: string[] = [];
    out.push(JSON.stringify({ type: "copy-of-a-request", messages: [JSON.parse(items("completed", "completed", "completed"))] }));
    for (let i = 0; i < 300; i++) out.push(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "é".repeat(5_000) }] } }));
    return out;
  };
  const hydrated = (name: string, lines: string[]) => {
    const tp = join(PROJECTS, `${name}.jsonl`);
    writeFileSync(tp, lines.join("\n") + "\n");
    const s = newSession(name, { tp, hydrated: false, status: "working" });
    S.hydrate(s);
    return s.plan?.map((st) => st.s[0]).join("") ?? null;
  };

  test("the last 2 MB hold only a next step: it reads back to the steps", () => {
    expect(hydrated("plan-back", [items("in_progress", "pending", "pending"), ...filler(), tool("mcp__ccd_turn__update_plan", { advance: true })])).toBe("cip");
  });

  test("out of order and a wrap-up after it, in order", () => {
    expect(hydrated("plan-order", [items("in_progress", "pending", "pending", "pending"), tool("mcp__ccd_turn__update_plan", { done: [1], start: 3 }), ...filler(),
      tool("mcp__ccd_turn__update_plan", { done: [3], start: 2 }), tool("mcp__ccd_turn__wrap_up", { recap: "Made up." })])).toBe("cccp");
  });

  test("no plan call in the last 2 MB: no plan, even with an old one further back", () => {
    expect(hydrated("plan-old", [items("in_progress", "pending"), ...filler()])).toBe(null);
  });

  test("steps set in the last 2 MB: nothing read back", () => {
    expect(hydrated("plan-near", [items("completed", "completed"), ...filler(), items("in_progress", "pending"), tool("mcp__ccd_turn__update_plan", { advance: true })])).toBe("ci");
  });
});

describe("the database", () => {
  test("a write that fails is tried again on the next one", () => {
    const sid = uuid(90);
    newSession(sid, { title: "Made-up 90" });
    state.bump(sid);
    dbm.db.exec("ALTER TABLE sessions RENAME TO sessions_away");
    expect(() => dbm.persist()).toThrow();
    dbm.db.exec("ALTER TABLE sessions_away RENAME TO sessions");
    dbm.persist();
    expect((dbm.db.query("SELECT title FROM sessions WHERE sid = ?").get(sid) as any)?.title).toBe("Made-up 90");
  });
});

describe("opening sessions.db", () => {
  // Run in its own process and folder: openDatabase works on the one folder it was started with.
  const run = (setup: string) => {
    const dir = mkdtempSync(join(tmpdir(), "csm-open-"));
    const script = `
      import { Database } from "bun:sqlite";
      import { existsSync, readdirSync, writeFileSync } from "node:fs";
      const file = process.env.CSM_DIR + "/sessions.db";
      ${setup}
      const m = await import(${JSON.stringify(join(import.meta.dir, "../src/db.ts"))});
      const { health } = await import(${JSON.stringify(join(import.meta.dir, "../src/state.ts"))});
      let threw = "";
      try { m.openDatabase(); } catch (e) { threw = e.code ?? String(e); }
      const one = (sql) => { try { return m.db.query(sql).get().n; } catch { return -1; } };
      console.log(JSON.stringify({ threw, memoryOnly: m.memoryOnly, storage: health.storage ?? "", works: m.fileWorksAgain(),
        rows: one("SELECT count(*) AS n FROM sessions"),
        odd: one("SELECT count(*) AS n FROM sessions WHERE sid NOT LIKE '00000000-0000-4000-8000-%'"),
        hours: one("SELECT count(*) AS n FROM hours WHERE k = 'made-up'"),
        backfill: one("SELECT count(*) AS n FROM meta WHERE key = 'worked_backfill'"),
        files: readdirSync(process.env.CSM_DIR).filter((f) => f.startsWith("sessions.db")).sort() }));`;
    const r = Bun.spawnSync(["bun", "-e", script], { env: { ...process.env, CSM_DIR: dir, CSM_APP_SESSIONS: join(dir, "app"), CSM_PROJECTS: join(dir, "projects") } });
    return JSON.parse(r.stdout.toString().trim().split("\n").at(-1)!) as { threw: string; memoryOnly: boolean; storage: string; works: boolean; rows: number; odd: number; hours: number; backfill: number; files: string[] };
  };
  // A made-up History of 3000 sessions with an hour of Insights and the working-times mark, then
  // one page of the file overwritten: the index's first page, or one of the table's.
  const damaged = (page: "index" | "table") => `
      const { openSync, writeSync, closeSync } = require("node:fs");
      const a = new Database(file);
      a.exec("PRAGMA journal_mode = WAL");
      a.exec("CREATE TABLE sessions (sid TEXT PRIMARY KEY, title TEXT, first_at INTEGER, last_at INTEGER, status TEXT, archived INTEGER NOT NULL DEFAULT 0)");
      const put = a.prepare("INSERT INTO sessions (sid, title, first_at, last_at, status) VALUES (?, ?, ?, ?, 'done')");
      a.transaction(() => { for (let i = 0; i < 3000; i++) put.run("00000000-0000-4000-8000-" + String(i).padStart(12, "0"), "Made-up " + i, 1700000000000 + i, 1700000000000 + i); })();
      put.finalize();
      a.exec("CREATE INDEX sessions_last ON sessions(last_at)");
      a.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)");
      a.exec("INSERT INTO meta VALUES ('worked_backfill', '1'), ('log_pos', '{}')");
      a.exec("CREATE TABLE hours (hour INTEGER NOT NULL, k TEXT NOT NULL, v REAL NOT NULL, PRIMARY KEY (hour, k)) WITHOUT ROWID");
      a.exec("INSERT INTO hours VALUES (472222, 'made-up', 60000)");
      const size = a.query("PRAGMA page_size").get().page_size;
      const at = ${page === "index" ? `a.query("SELECT rootpage FROM sqlite_master WHERE name = 'sessions_last'").get().rootpage` : `a.query("SELECT rootpage FROM sqlite_master WHERE name = 'sessions'").get().rootpage + 20`};
      a.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      a.close(true);
      const fd = openSync(file, "r+");
      writeSync(fd, Buffer.alloc(size - 8, 0x5a), 0, size - 8, (at - 1) * size + 8); // all of that page but its type
      closeSync(fd);
    `;
  const unusable = (out: { storage: string }) => out.storage.startsWith("sessions.db can't be used: ");

  test("a locked database is not moved aside", () => {
    const out = run(`
      const a = new Database(file);
      a.exec("PRAGMA journal_mode = DELETE");
      a.exec("CREATE TABLE sessions (sid TEXT PRIMARY KEY)");
      a.exec("BEGIN EXCLUSIVE"); // held for the whole run
      globalThis.keep = a; // so it is not collected and released
    `);
    // Waited for, then left where it is: History lives in memory this run, and the page says why.
    expect(out.threw).toBe("");
    expect(out.files).toEqual(["sessions.db"]);
    expect(out.memoryOnly).toBe(true);
    expect(out.storage).toBe("sessions.db can't be used: another program keeps it locked.");
    expect(out.works).toBe(false); // still locked: no restart
  }, 30_000);

  test("a folder where sessions.db should be: memory only, nothing moved", () => {
    const out = run(`require("node:fs").mkdirSync(file);`);
    expect(out.threw).toBe("");
    expect(out.memoryOnly).toBe(true);
    expect(out.rows).toBe(0); // the tables are there, in memory
    expect(unusable(out)).toBe(true);
    expect(out.works).toBe(false);
    expect(out.files).toEqual(["sessions.db"]);
  }, 30_000);

  test("a read-only sessions.db: memory only, the file left as it is", () => {
    const out = run(`
      const a = new Database(file);
      a.exec("CREATE TABLE sessions (sid TEXT PRIMARY KEY)");
      a.close();
      require("node:fs").chmodSync(file, 0o444);
    `);
    expect(out.threw).toBe("");
    expect(out.memoryOnly).toBe(true);
    expect(unusable(out)).toBe(true);
    expect(out.works).toBe(false);
    expect(out.files).toEqual(["sessions.db"]);
  }, 30_000);

  test("a sessions table without a column it needs: memory only, and no restart into the same trouble", () => {
    const out = run(`
      const a = new Database(file);
      a.exec("CREATE TABLE sessions (sid TEXT PRIMARY KEY, title TEXT, last_at INTEGER, archived INTEGER NOT NULL DEFAULT 0)");
      a.close();
    `);
    expect(out.threw).toBe("");
    expect(out.memoryOnly).toBe(true);
    expect(out.storage).toBe("sessions.db can't be used: it isn't in a form this version can use.");
    expect(out.works).toBe(false);
    expect(out.files.filter((f) => !/^sessions\.db(-wal|-shm)?$/.test(f))).toEqual([]); // nothing set aside
  }, 30_000);

  test("a tokens table without a column it needs: memory only, and the minute's check says so too", () => {
    const out = run(`
      const a = new Database(file);
      a.exec("CREATE TABLE tfiles (path TEXT PRIMARY KEY, sid TEXT)");
      a.close();
    `);
    expect(out.memoryOnly).toBe(true);
    expect(out.works).toBe(false);
  }, 30_000);

  test("a damaged index: moved aside, and everything it holds read back into the new one", () => {
    const out = run(damaged("index"));
    expect(out.threw).toBe("");
    expect(out.memoryOnly).toBe(false);
    expect(out.files).toContain("sessions.db.bad");
    expect(out.rows).toBe(3000);
    expect(out.hours).toBe(1); // Insights' hours
    expect(out.backfill).toBe(1); // and what was already done, so it isn't done twice
    expect(out.works).toBe(true);
  }, 30_000);

  test("a damaged table page: moved aside, the rest read back, nothing made of junk", () => {
    const out = run(damaged("table"));
    expect(out.threw).toBe("");
    expect(out.files).toContain("sessions.db.bad");
    expect(out.rows).toBeGreaterThan(2000);
    expect(out.rows).toBeLessThan(3000); // the damaged page's rows are gone
    expect(out.odd).toBe(0);
    expect(out.hours).toBe(1);
  }, 30_000);

  test("a file that is not a database moves aside, and an earlier .bad is kept", () => {
    const out = run(`
      writeFileSync(file, "this is not a database ".repeat(20));
      writeFileSync(file + ".bad", "the first one");
    `);
    expect(out.threw).toBe("");
    expect(out.files).toContain("sessions.db.bad");
    expect(out.files).toContain("sessions.db.bad2");
  }, 30_000);
});

describe("buttons held over a turn you didn't start", () => {
  test("which prompts aren't yours", async () => {
    const { notYours } = await import("../src/answers.ts");
    for (const p of ["<system-reminder> The session \"Shed\" you started finished a turn.", "<task-notification> <task-id>a1</task-id>",
      "  <side-sessions-event>None of the sessions…", "<cross-session-message from=\"local_x\">Hi", "<ci-monitor-event>checks passed"]) expect(notYours(p)).toBe(true);
    for (const p of ["Sí, adelante", "Use <b>bold</b> here", "", undefined, "<systemreminder>"]) expect(notYours(p)).toBe(false);
  });

  test("the same question asked again, with choices added or punctuation changed", async () => {
    const { sameQuestion } = await import("../src/answers.ts");
    expect(sameQuestion("¿Pido las luces del porche hoy?", "¿Pido las luces del porche hoy: 1) sí, o 2) espero al viernes?")).toBe(true);
    expect(sameQuestion("Should I order the porch lights tonight?", "should I order the porch lights tonight")).toBe(true);
    expect(sameQuestion("Should I order the porch lights tonight?", "Which bulbs should I order, warm or cool?")).toBe(false);
    expect(sameQuestion("Should I order the porch lights tonight?", "Should I order the porch lights tomorrow?")).toBe(false);
    expect(sameQuestion("Ship it?", "Ship it now or wait?")).toBe(false); // too short to tell
    expect(sameQuestion(undefined, "Ship it?")).toBe(false);
  });
});

describe("a permission wait", () => {
  const T0 = Date.now() - 60_000;
  const ev = (sid: string, dt: number, x: object) => S.apply({ sid, t: T0 + dt, ...x } as any);
  const shown = (sid: string) => { const s = state.sessions.get(sid)!; return [s.status, s.waitKind]; };
  // The working time these made-up turns counted goes to the database here, not into another file's test.
  afterAll(async () => {
    for (const sid of ["perm-parallel", "perm-moved", "perm-denied", "perm-notified"]) {
      ev(sid, 9000, { ev: "Stop" }); // their turns end, so no open working time is left behind
      state.sessions.delete(sid);
    }
    const St = await import("../src/stats.ts");
    dbm.db.transaction(() => St.flushStats(dbm.db))();
    St.statsWritten();
  });

  test("another tool of its batch, starting or finishing beside it, doesn't end it; its own tool's result does", () => {
    const sid = "perm-parallel";
    ev(sid, 0, { ev: "UserPromptSubmit", prompt: "Read the made-up notes" });
    ev(sid, 10, { ev: "PreToolUse", tool: "Read", d: "/made-up/inside.md" });
    ev(sid, 20, { ev: "PreToolUse", tool: "WebFetch", d: "https://example.invalid/a" });
    ev(sid, 30, { ev: "PermissionRequest", tool: "WebFetch" });
    ev(sid, 40, { ev: "Notification", nt: "permission_prompt", msg: "Claude needs your permission to use WebFetch" });
    expect(shown(sid)).toEqual(["waiting", "permission"]);
    ev(sid, 50, { ev: "PostToolUse", tool: "Read" }); // the other call finished
    expect(shown(sid)).toEqual(["waiting", "permission"]);
    ev(sid, 130, { ev: "PreToolUse", tool: "Grep", d: "made-up" }); // one more of the same batch started beside it
    expect(shown(sid)).toEqual(["waiting", "permission"]);
    ev(sid, 140, { ev: "PostToolUse", tool: "Grep" });
    expect(shown(sid)).toEqual(["waiting", "permission"]);
    ev(sid, 6000, { ev: "PostToolUse", tool: "WebFetch" }); // allowed, and it ran
    expect(shown(sid)).toEqual(["working", undefined]);
  });

  test("a tool that starts well after the request ends it: Claude moved on, as after a permission you denied", () => {
    const sid = "perm-moved";
    ev(sid, 0, { ev: "UserPromptSubmit", prompt: "Clean the made-up cache" });
    ev(sid, 10, { ev: "PreToolUse", tool: "Bash", d: "rm -rf .cache" });
    ev(sid, 20, { ev: "PermissionRequest", tool: "Bash" });
    expect(shown(sid)).toEqual(["waiting", "permission"]);
    ev(sid, 5020, { ev: "PreToolUse", tool: "Read", d: "/made-up/README.md" }); // denied 5 s later: nothing comes for Bash
    expect(shown(sid)).toEqual(["working", undefined]);
  });

  test("denied, and the same tool asks again at once: it waits again", () => {
    const sid = "perm-again";
    ev(sid, 0, { ev: "UserPromptSubmit", prompt: "Sort the made-up photos" });
    ev(sid, 10, { ev: "PreToolUse", tool: "Bash", d: "mv a b" });
    ev(sid, 20, { ev: "PermissionRequest", tool: "Bash" });
    ev(sid, 5020, { ev: "PreToolUse", tool: "Bash", d: "cp a b" });
    expect(shown(sid)).toEqual(["working", undefined]);
    ev(sid, 5030, { ev: "PermissionRequest", tool: "Bash" });
    expect(shown(sid)).toEqual(["waiting", "permission"]);
  });

  test("a request whose tool ran already, or whose turn is over, is late: it changes nothing", () => {
    const sid = "perm-late";
    ev(sid, 0, { ev: "UserPromptSubmit", prompt: "Sort the made-up photos" });
    ev(sid, 10, { ev: "PreToolUse", tool: "Bash", d: "mv a b" });
    ev(sid, 3000, { ev: "PostToolUse", tool: "Bash" });
    ev(sid, 3010, { ev: "PermissionRequest", tool: "Bash" });
    expect(shown(sid)).toEqual(["working", undefined]);
    ev(sid, 3020, { ev: "PreToolUse", tool: "Read", d: "/made-up/a.md" });
    ev(sid, 3500, { ev: "Stop" });
    ev(sid, 3600, { ev: "PermissionRequest", tool: "Read" });
    expect(shown(sid)[0]).toBe("done");
  });

  test("a denied tool's failure ends it", () => {
    const sid = "perm-denied";
    ev(sid, 0, { ev: "UserPromptSubmit", prompt: "Clean the made-up builds" });
    ev(sid, 10, { ev: "PreToolUse", tool: "Bash", d: "rm -rf build" });
    ev(sid, 20, { ev: "PermissionRequest", tool: "Bash" });
    ev(sid, 30, { ev: "PostToolUseFailure", tool: "Bash" });
    expect(shown(sid)).toEqual(["working", undefined]);
  });

  test("a wait known only from the notification ends at the next tool's result, as before", () => {
    const sid = "perm-notified";
    ev(sid, 0, { ev: "UserPromptSubmit", prompt: "Install the made-up tool" });
    ev(sid, 10, { ev: "PreToolUse", tool: "Bash", d: "make install" });
    ev(sid, 20, { ev: "Notification", nt: "permission_prompt", msg: "Claude needs your permission to use Bash" });
    ev(sid, 30, { ev: "PostToolUse", tool: "Read" });
    expect(shown(sid)).toEqual(["working", undefined]);
  });

  test("the log's replay counts working time by the same rule", async () => {
    const { workedFromLog } = await import("../src/worked.ts");
    const sid = "perm-replay";
    const t = Date.now() - 3_600_000;
    const line = (dt: number, x: object) => JSON.stringify({ sid, t: t + dt, ...x });
    const w = workedFromLog([[
      line(0, { ev: "UserPromptSubmit", prompt: "Read the made-up notes" }),
      line(1000, { ev: "PreToolUse", tool: "Read" }),
      line(1000, { ev: "PreToolUse", tool: "WebFetch" }),
      line(2000, { ev: "PermissionRequest", tool: "WebFetch" }),
      line(3000, { ev: "PostToolUse", tool: "Read" }),
      line(60_000, { ev: "PostToolUse", tool: "WebFetch" }),
      line(61_000, { ev: "Stop" }),
    ].join("\n") + "\n"]).get(sid)!;
    expect(Object.values(w.d).reduce((a, b) => a + b, 0)).toBe(2000 + 1000); // not the minute it waited on you
  });
});

describe("the app's note, seen", () => {
  test("opening the session in the app is sent to the page at once", () => {
    const sid = uuid(30);
    const edge = Date.now() - 2 * 86_400_000;
    const base = { lastActivityAt: edge, lastTurnEdgeAt: edge, lastAssistantUuid: "u30", postTurnSummary: { summarizes_uuid: "u30", needs_action: "Pick a made-up color" } };
    appFile(30, base);
    newSession(sid, { since: edge, last: edge, classified: true, outcome: "asks", askText: "Which color?" });
    D.readDesktopSessions();
    expect(state.sessions.get(sid)!.appAsk?.seen).toBeUndefined();
    appFile(30, { ...base, lastFocusedAt: edge + 60_000 });
    const f = join(APP, "local_30.json"), later = Date.now() / 1000 + 5;
    utimesSync(f, later, later); // a new time, as the app's own write gives it
    const v = state.version;
    D.readDesktopSessions();
    expect(state.sessions.get(sid)!.appAsk?.seen).toBe(true);
    expect(state.version).toBeGreaterThan(v);
  });
});

describe("background commands, read on as the transcript grows", () => {
  const at = new Date().toISOString();
  const call = (id: string, input: object) =>
    JSON.stringify({ type: "assistant", timestamp: at, message: { content: [{ type: "tool_use", id, name: "Bash", input }] } }) + "\n";
  const result = (id: string, task: string) =>
    JSON.stringify({ type: "user", timestamp: at, toolUseResult: { backgroundTaskId: task }, message: { content: [{ type: "tool_result", tool_use_id: id, content: `Command running in background with ID: ${task}` }] } }) + "\n";
  const filler = (kb: number) => JSON.stringify({ type: "user", timestamp: at, message: { content: "x".repeat(kb * 1024) } }) + "\n";
  const queued = (task: string) => JSON.stringify({ type: "queue-operation", operation: "enqueue", content: `<task-notification>\n<task-id>${task}</task-id>\n<status>completed</status>\n</task-notification>` }) + "\n";

  test("a command started before the last 256 KB still counts, until it ends", () => {
    const tp = join(PROJECTS, "bg-far.jsonl");
    writeFileSync(tp, filler(1));
    const s = newSession("bg-far", { tp });
    A.scanCommands(s); // read once, before the turn
    appendFileSync(tp, call("f1", { command: "make serve", description: "Serve the made-up site" }) + result("f1", "bgf1") + filler(300));
    A.scanCommands(s); // the turn's end: the call is more than 256 KB back
    expect(A.activeCommands(s).map((c) => c.id)).toEqual(["bgf1"]);
    appendFileSync(tp, filler(1));
    A.scanCommands(s);
    expect(A.activeCommands(s).map((c) => c.id)).toEqual(["bgf1"]);
    appendFileSync(tp, queued("bgf1"));
    A.scanCommands(s);
    expect(A.activeCommands(s)).toEqual([]);
  });
});

// Usage credits: the one line of /usage that says what is spent of the limit (all the screen text here is made up).
describe("usage credits", () => {
  const screen = (line: string) => `\x1b[2J ▐▛███▛█ Settings Status Usage ✳ Scanning… ${line} ←/→ to switch · esc to close ✢`;
  const line = "Usage credits ▋ 35% used  $12.40 / $40.00 spent · Resets Feb 1, 2027 (Etc/UTC)";
  test("a whole line gives what is spent, the limit, the sign and the reset day", async () => {
    const { parseCredits } = await import("../src/usage.ts");
    expect(parseCredits(screen(line))).toEqual({ spent: 12.4, limit: 40, cur: "$", resets: "Feb 1" });
    expect(parseCredits(screen("Usage credits ██ 16% used 7,25 € / 45,00 € spent · Resets Mar 1, 2027"))).toEqual({ spent: 7.25, limit: 45, cur: "€", resets: "Mar 1" });
  });
  test("the last whole line wins, and pieces of one are no reading", async () => {
    const { parseCredits } = await import("../src/usage.ts");
    const old = "Usage credits ▌ 10% used $4.00 / $40.00 spent · Resets Feb 1, 2027";
    expect(parseCredits(screen(old) + screen(line))?.spent).toBe(12.4);
    expect(parseCredits(screen("Usag :  ██ 35% used $12.40 / $40.00 spe t · Res ts Feb 1"))).toBeNull(); // drawn in pieces
    expect(parseCredits(screen("Usage credits  $12.40 spent · Resets Feb 1, 2027"))).toBeNull(); // no limit set
    expect(parseCredits(screen("Usage credits 5% used $x / $40.00 spent · Resets Feb 1, 2027"))).toBeNull();
    expect(parseCredits(screen("Usage credits 5% used $1.00 / $0.00 spent · Resets Feb 1, 2027"))).toBeNull(); // a limit of nothing
    expect(parseCredits(screen("Usage credits 5% used $1.00 / $40.00 spent · Resets Xyz 1, 2027"))).toBeNull(); // not a month
    expect(parseCredits("")).toBeNull();
  });
  test("it looks only while the week is used up, the hook is in use, and something happened since", async () => {
    const { creditsDue } = await import("../src/usage.ts");
    const now = Date.now(), M = 60_000, week = (pct: number, resets: number | null = now + 3 * 86400_000) => ({ pct, resets });
    expect(creditsDue(now, now - M, week(100), 0, 0)).toBe(true);
    expect(creditsDue(now, now - M, week(99), 0, 0)).toBe(false); // not used up
    expect(creditsDue(now, now - M, null, 0, 0)).toBe(false);
    expect(creditsDue(now, now - M, week(100, now - 1), 0, 0)).toBe(false); // past its reset
    expect(creditsDue(now, now - 8 * 86400_000, week(100), 0, 0)).toBe(false); // the hook isn't in use
    expect(creditsDue(now, now - 20 * M, week(100), now - 5 * M, 0)).toBe(false); // nothing happened since the reading
    expect(creditsDue(now, now - M, week(100), now - 30 * M, now - 3 * M)).toBe(false); // tried 3 minutes ago
    expect(creditsDue(now, now - M, week(100), now - 30 * M, now - 9 * M)).toBe(true);
    expect(creditsDue(now, now - M, week(100), 0, now + 50 * M)).toBe(false); // a try that found nothing waits an hour
  });
  test("the view says 'using credits' only at 100% with room under the limit, from a reading of this week", async () => {
    const config = await import("../src/config.ts");
    const usage = await import("../src/usage.ts");
    const resets = Math.floor(Date.now() / 1000) + 4 * 86400; // a week no other test here used
    let n = 0;
    const put = (pct: number, c: object | null) => {
      writeFileSync(join(config.DIR, "usage.json"), JSON.stringify({ at: Date.now() / 1000 + 600 + ++n, week: { used_percentage: pct, resets_at: resets }, five_hour: null }));
      const t = Date.now() / 1000 + Math.random() * 50 + 100;
      utimesSync(join(config.DIR, "usage.json"), t, t);
      usage.readUsage();
      if (c) writeFileSync(join(config.DIR, "credits.json"), JSON.stringify(c));
      usage.loadCredits();
      return usage.usageView(Date.now());
    };
    const c = (over: object = {}) => ({ at: Date.now(), spent: 12.4, limit: 40, cur: "$", resets: "Feb 1", ...over });
    expect(put(100, null)?.credits).toBeUndefined(); // no reading yet: today's "limit reached"
    expect(put(100, c())?.credits).toMatchObject({ spent: 12.4, limit: 40, cur: "$", resets: "Feb 1" });
    expect(put(100, c({ spent: 40 }))?.credits).toBeUndefined(); // the limit is spent
    expect(put(100, c({ at: Date.now() - 9 * 86400_000 }))?.credits).toBeUndefined(); // read before this week began
    expect(put(100, c())?.credits?.spent).toBe(12.4);
    // 60% of a week that began later: the week isn't used up, so credits aren't in use
    const later = (usage as any);
    writeFileSync(join(config.DIR, "usage.json"), JSON.stringify({ at: Date.now() / 1000 + 900, week: { used_percentage: 60, resets_at: resets + 7 * 86400 }, five_hour: null }));
    utimesSync(join(config.DIR, "usage.json"), Date.now() / 1000 + 900, Date.now() / 1000 + 900);
    later.readUsage();
    expect(usage.usageView(Date.now())?.credits).toBeUndefined();
  });
});
