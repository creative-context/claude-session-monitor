// End-to-end checks of the state machine against the cases that broke other tools.
// Starts a second server on port 4749 with its own temp folder, writes hook lines,
// and reads /api/state. Never touches ~/.claude-session-monitor.
//
//   bun test/scenarios.ts

import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { Database } from "bun:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeCron, nextRun, parseCron, prevRun } from "../cron.ts";
import { createHmac } from "node:crypto";
import { playMod } from "./answer-mod.ts";
import { DEMO_PAGE_KEY as TEST_PAGE_KEY, demoKeyHash, makeNonce, pageHeaders, pluginProofOf, proofOf, readPluginKey } from "./keys.ts";
import { cacheBytes, madeUpCache, writeCache } from "./cloud-cache.ts";

const PORT = 4749; // not the demo's 4748, so both can run at once
const dir = mkdtempSync(join(tmpdir(), "csm-test-"));
const fill = mkdtempSync(join(tmpdir(), "csm-fill-")); // for filling in working times from the log
const log = join(dir, "events.jsonl");
writeFileSync(log, "");

let t = Date.now() - 60_000;
const ev = (sid: string, e: Record<string, unknown>) =>
  appendFileSync(log, JSON.stringify({ t: t++, sid, cwd: "/tmp/demo", ...e }) + "\n");
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// A transcript whose last lines are the given rows
const transcript = (name: string, rows: object[]) => {
  const file = join(dir, name);
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  return file;
};
const said = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });

// 1. A PostToolUse that arrives after Stop keeps the session finished (Vibe Notch #98)
ev(id(1), { ev: "UserPromptSubmit", prompt: "Start the server" });
ev(id(1), { ev: "PreToolUse", tool: "Bash", d: "Start dev server" });
ev(id(1), { ev: "Stop" });
ev(id(1), { ev: "PostToolUse", tool: "Bash" });

// 50. The Claude app compacts a session that sits idle after its turn: it stays done
ev(id(50), { ev: "UserPromptSubmit", prompt: "Tidy the notes" });
ev(id(50), { ev: "Stop" });
ev(id(50), { ev: "PreCompact" });
ev(id(50), { ev: "SubagentStop", agent: "c50" });

// 51. A compaction in the middle of a turn shows as working
ev(id(51), { ev: "UserPromptSubmit", prompt: "Keep going" });
ev(id(51), { ev: "PreToolUse", tool: "Read", d: "/x/a.ts" });
ev(id(51), { ev: "PostToolUse", tool: "Read" });
ev(id(51), { ev: "PreCompact" });

// 52. Saved as working, but its transcript says the turn ended: it's done
{
  const tp = transcript("t52.jsonl", [said("Started."), said("All set, the notes are tidy."), { type: "system", subtype: "stop_hook_summary" }]);
  ev(id(52), { ev: "UserPromptSubmit", prompt: "Tidy more notes", tp, t: Date.now() - 5 * 60_000 });
}

// 53. A closing message that quotes a question it sent to someone else doesn't ask you
{
  const tp = transcript("t53.jsonl", [said("Yes, it went out. I checked it in the chat after sending it:\n\n> Could you send an example? A screen would work.")]);
  ev(id(53), { ev: "UserPromptSubmit", prompt: "Did you send it?", tp });
  ev(id(53), { ev: "Stop", tp });
}

// 2. Subagent events do not change the session's status (Vibe Notch #36),
//    and each agent is tracked by id until its SubagentStop
ev(id(2), { ev: "UserPromptSubmit", prompt: "Review everything" });
ev(id(2), { ev: "PreToolUse", tool: "Agent", d: "Review files" });
ev(id(2), { ev: "SubagentStart", agent: "a1" });
ev(id(2), { ev: "PreToolUse", tool: "Read", d: "/x/y.ts", agent: "a1" });
ev(id(2), { ev: "SubagentStop", agent: "a1" });
ev(id(2), { ev: "SubagentStart", agent: "a2" });

// 3. A question waits on you, and answering it resumes work
ev(id(3), { ev: "UserPromptSubmit", prompt: "Pick one" });
ev(id(3), { ev: "PreToolUse", tool: "AskUserQuestion", x: { q: "Which one do you prefer?" } });

// 405. Taking over the screen: the computer-use tool asks in its own dialog in the Claude app,
//      with no permission event, and waits; unanswered past a moment, it needs you.
// 406. One already granted answers at once: it never asked you.
ev(id(405), { ev: "UserPromptSubmit", prompt: "Check the window" });
ev(id(405), { ev: "PreToolUse", tool: "mcp__computer-use__request_full_control" });
ev(id(406), { ev: "UserPromptSubmit", prompt: "Open the app" });
ev(id(406), { ev: "PreToolUse", tool: "mcp__computer-use__request_access" });
ev(id(406), { ev: "PostToolUse", tool: "mcp__computer-use__request_access" });
ev(id(406), { ev: "PreToolUse", tool: "mcp__computer-use__screenshot" });
// 408. A new session offered to you (New session / Do it here) waits for your choice: it needs you.
// 409. One it starts or proposes on its own doesn't wait on you, however long it takes.
// 410. A setting it wants to change waits for your approval: it needs you.
ev(id(408), { ev: "UserPromptSubmit", prompt: "Split this off" });
ev(id(408), { ev: "PreToolUse", tool: "mcp__ccd_session__start_session", d: "Clean the old logs", x: { init: "offer" } });
ev(id(409), { ev: "UserPromptSubmit", prompt: "Start the other one" });
ev(id(409), { ev: "PreToolUse", tool: "mcp__ccd_session__start_session", d: "Clean the old logs", x: { init: "user_asked" } });
ev(id(410), { ev: "UserPromptSubmit", prompt: "Keep the Mac awake" });
ev(id(410), { ev: "PreToolUse", tool: "mcp__ccd_settings__set_setting" });

// 411. A prompt with accents and capitals, for History's search.
// 412. Fields of the wrong type from another writer: the event still counts, the field goes.
// 413. A time hours ahead (a clock that ran ahead) is brought back to now.
ev(id(411), { ev: "UserPromptSubmit", prompt: "Éxito del plan de Ñandú" });
ev(id(412), { ev: "UserPromptSubmit", prompt: "Odd fields", cwd: { not: "a path" } as any });
ev(id(412), { ev: "PreToolUse", tool: 42 as any, d: ["x"] as any, x: "not an object" as any });
ev(id(413), { ev: "UserPromptSubmit", prompt: "From a clock ahead", t: Date.now() + 3 * 3600_000 });
appendFileSync(log, JSON.stringify({ t: "soon", sid: id(414), ev: "UserPromptSubmit", prompt: "A time that isn't one" }) + "\n");
// 415 and 416. A recap and question that arrive as an object and a list (another writer) are
// left out at the door, so the database still saves 416, and 415 beside it.
ev(id(415), { ev: "UserPromptSubmit", prompt: "Saved beside the odd one" });
ev(id(416), { ev: "UserPromptSubmit", prompt: "The odd closing" });
ev(id(416), { ev: "PreToolUse", tool: "mcp__ccd_turn__wrap_up", x: { recap: { a: 1 }, ask: ["q"], acts: "nope" } });

// 4. A permission prompt waits until the next real activity (agents-observe)
ev(id(4), { ev: "UserPromptSubmit", prompt: "Install it" });
ev(id(4), { ev: "PreToolUse", tool: "Bash", d: "npm install" });
ev(id(4), { ev: "Notification", nt: "permission_prompt", msg: "Claude needs your permission to use Bash" });

// 5. Plan, then wrap-up and Stop: done with the recap and the question
ev(id(5), { ev: "UserPromptSubmit", prompt: "Make the plan" });
ev(id(5), { ev: "PreToolUse", tool: "mcp__ccd_turn__update_plan", x: { items: [{ c: "One", s: "in_progress" }, { c: "Two", s: "pending" }] } });
ev(id(5), { ev: "PreToolUse", tool: "mcp__ccd_turn__update_plan", x: { advance: true } });
ev(id(5), { ev: "PreToolUse", tool: "mcp__ccd_turn__wrap_up", x: { recap: "Plan is ready.", ask: "Should I publish it?" } });
ev(id(5), { ev: "Stop" });

// 6. A dead process ends the session (claude-glance, Vibe Notch)
ev(id(6), { ev: "UserPromptSubmit", prompt: "Something", pid: 999_999 });

// 7. Interrupt: the session goes quiet and the transcript ends with the marker
const tp = join(dir, "t7.jsonl");
writeFileSync(tp, [
  JSON.stringify({ type: "user", message: { content: "Do something long" } }),
  JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "On it" }] } }),
  JSON.stringify({ type: "user", message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } }),
].join("\n") + "\n");
ev(id(7), { ev: "UserPromptSubmit", prompt: "Do something long", tp });

// 8. A broken line does not stop the rest
appendFileSync(log, "{esto no es json\n");
ev(id(8), { ev: "UserPromptSubmit", prompt: "After the broken line" });

// 9. A workflow keeps a finished session busy. Its agents never send SubagentStart;
//    they are found from their files, and the run is named after its script file.
const tp9 = join(dir, "s9.jsonl");
const run9 = "wf_test0001-abc";
writeFileSync(tp9, [
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_wf9", name: "Workflow", input: { scriptPath: "/tmp/nowhere/w9-test.js" } }] } }),
  JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_wf9", content: `Workflow started. Run ${run9}` }] } }),
].join("\n") + "\n");
const runDir = join(dir, "s9", "subagents", "workflows", run9);
mkdirSync(runDir, { recursive: true });
writeFileSync(join(runDir, "journal.jsonl"), [
  JSON.stringify({ type: "launched" }),
  JSON.stringify({ type: "started", agentId: "aaa1", label: "design:x · high", phase: "Design" }),
].join("\n") + "\n");
writeFileSync(join(runDir, "agent-aaa1.meta.json"), JSON.stringify({ agentType: "workflow-subagent", description: "design:x · high", workflowPhase: "Design", model: "opus" }));
writeFileSync(join(runDir, "agent-aaa1.jsonl"), JSON.stringify({
  type: "assistant",
  message: {
    stop_reason: "tool_use",
    usage: { input_tokens: 10, cache_read_input_tokens: 120000, output_tokens: 500 },
    content: [{ type: "tool_use", name: "Read", input: { file_path: "/a/b.ts" } }],
  },
}) + "\n");
ev(id(9), { ev: "UserPromptSubmit", prompt: "Run the workflow", tp: tp9 });
ev(id(9), { ev: "Stop", tp: tp9 });

// 11. A turn that ends on a question asks you, even without the app's next-step box
const tp11 = transcript("t11.jsonl", [
  { type: "user", message: { content: "Draft the post" } },
  said("Here is the draft.\n\nIt has 180 words. ¿Lo publico en el blog? Cuando me confirmes, lo subo."),
]);
ev(id(11), { ev: "UserPromptSubmit", prompt: "Draft the post", tp: tp11 });
ev(id(11), { ev: "Stop", tp: tp11 });

// 12. A turn that ends without a question is done
const tp12 = transcript("t12.jsonl", [
  { type: "user", message: { content: "Fix the bug" } },
  said("Fixed it? Yes. The test passes now and the build is green."),
]);
ev(id(12), { ev: "UserPromptSubmit", prompt: "Fix the bug", tp: tp12 });
ev(id(12), { ev: "Stop", tp: tp12 });

// 13. An API error that ends the turn, with a Stop
const tp13 = transcript("t13.jsonl", [
  { type: "user", message: { content: "Keep going" } },
  { type: "assistant", isApiErrorMessage: true, error: "rate_limit", message: { content: [{ type: "text", text: "You've hit your session limit" }] } },
]);
ev(id(13), { ev: "UserPromptSubmit", prompt: "Keep going", tp: tp13 });
ev(id(13), { ev: "Stop", tp: tp13 });

// 14. An API error with no Stop at all: the session goes quiet
const tp14 = transcript("t14.jsonl", [
  { type: "user", message: { content: "Run it" } },
  { type: "assistant", isApiErrorMessage: true, error: "server_error", message: { content: [{ type: "text", text: "API Error: Can't reach the API server" }] } },
]);
ev(id(14), { ev: "UserPromptSubmit", prompt: "Run it", tp: tp14 });

// 0. A background Agent-tool subagent, finished by its SubagentStop
const tp0 = join(dir, "s0.jsonl");
writeFileSync(tp0, "");
const sub0 = join(dir, "s0", "subagents");
mkdirSync(sub0, { recursive: true });
writeFileSync(join(sub0, "agent-bbb2.meta.json"), JSON.stringify({ description: "Review files", requestShape: "background" }));
writeFileSync(join(sub0, "agent-bbb2.jsonl"), JSON.stringify({
  type: "assistant",
  message: { stop_reason: "tool_use", content: [{ type: "tool_use", name: "Grep", input: { pattern: "TODO" } }] },
}) + "\n");
ev(id(0), { ev: "UserPromptSubmit", prompt: "Review in the background", tp: tp0 });
ev(id(0), { ev: "Stop", tp: tp0 });
ev(id(0), { ev: "PreToolUse", tool: "Grep", d: "TODO", agent: "bbb2", tp: tp0 });

// 15. A request with no question mark still asks you
const tp15 = transcript("t15.jsonl", [
  { type: "user", message: { content: "Draft the email" } },
  said("Quedó el borrador.\n\nSolo me falta saber si lo publicas tú o si lo publico yo. Con un \"publícalo\" lo subo."),
]);
ev(id(15), { ev: "UserPromptSubmit", prompt: "Draft the email", tp: tp15, pm: "default" });
ev(id(15), { ev: "Stop", tp: tp15, pm: "plan" }); // its permission mode: the last event's

// 16. A courtesy closing is not a request
const tp16 = transcript("t16.jsonl", [
  { type: "user", message: { content: "Publish it" } },
  said("Publiqué el reporte y el enlace ya funciona. Si necesitas algo más, avísame."),
]);
ev(id(16), { ev: "UserPromptSubmit", prompt: "Publish it", tp: tp16 });
ev(id(16), { ev: "Stop", tp: tp16 });

// 17. A session from 8 days ago: out of Last 7 Days, still in All Sessions
ev(id(17), { ev: "UserPromptSubmit", prompt: "Migrate the billing tables", t: Date.now() - 8 * 86_400_000 });
ev(id(17), { ev: "Stop", t: Date.now() - 8 * 86_400_000 + 60_000 });

// 18. A question from two days ago is still a question, but it no longer needs you
const tp18 = transcript("t18.jsonl", [
  { type: "user", message: { content: "Draft the post" } },
  said("Escribí el borrador con los tres ejemplos. ¿Lo publico hoy?"),
]);
ev(id(18), { ev: "UserPromptSubmit", prompt: "Draft the post", tp: tp18, t: Date.now() - 2 * 86_400_000 });
ev(id(18), { ev: "Stop", tp: tp18, t: Date.now() - 2 * 86_400_000 + 60_000 });

// 19. A run of a scheduled task that ended asking you something. The tasks and the link
// come from the app's own files: scheduled-tasks.json and the run's session file.
ev(id(19), { ev: "UserPromptSubmit", prompt: "Weekday digest" });
ev(id(19), { ev: "PreToolUse", tool: "mcp__ccd_turn__wrap_up", x: { recap: "Three items today.", ask: "Should I send it to the team?" } });
ev(id(19), { ev: "Stop" });
const appDir = join(dir, "app", "account", "org");
mkdirSync(appDir, { recursive: true });
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// The daily tasks below (34–38) are due at an hour that started at least 15 minutes ago,
// so the scenario holds at any time of day, just after dueAt too.
const dueAt = (() => {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  if (Date.now() - d.getTime() < 15 * 60_000) d.setHours(d.getHours() - 1);
  return d.getTime();
})();
const daily = `0 ${new Date(dueAt).getHours()} * * *`;
const iso = (ms: number) => new Date(ms).toISOString();
writeFileSync(join(appDir, "scheduled-tasks.json"), JSON.stringify({ scheduledTasks: [
  { id: "t-digest", displayName: "Weekday digest", cronExpression: "30 9 * * 1-5", enabled: true, cwd: "/tmp/demo", model: "claude-sonnet-5-5",
    createdAt: Date.now() - 30 * 24 * HOUR, lastScheduledFor: iso(prevRun(parseCron("30 9 * * 1-5")!, Date.now() - 11 * 60_000)!) },
  { id: "t-paused", displayName: "Paused report", cronExpression: "0 9 * * *", enabled: false, model: "not a model id", createdAt: Date.now() - 30 * 24 * HOUR },
  // Ran three hours ago, and not since: its last hourly run is missing.
  { id: "t-hourly", displayName: "Hourly check", cronExpression: "0 * * * *", enabled: true,
    createdAt: Date.now() - 2 * 24 * HOUR, lastScheduledFor: iso(Date.now() - 3 * HOUR) },
  // One-time tasks: one still to come, set up by session 33 under a changed ID, and one
  // that already ran and turned itself off.
  { id: "noon-check-2", displayName: "Noon check", fireAt: iso(Date.now() + 3 * HOUR), enabled: true, createdAt: Date.now() - 50_000 },
  { id: "t-once-ran", displayName: "Send the recap", fireAt: iso(Date.now() - 5 * HOUR), enabled: false,
    createdAt: Date.now() - 24 * HOUR, lastRunAt: iso(Date.now() - 5 * HOUR + 60_000) },
  { id: "t-once-on", displayName: "Left on after it ran", fireAt: iso(Date.now() - 6 * HOUR), enabled: true,
    createdAt: Date.now() - 24 * HOUR, lastRunAt: iso(Date.now() - 6 * HOUR + 30_000) },
  // 34. Due today and blocked: the app keeps skipping it because yesterday's run is
  // still open. 35. Skipped at first, then it started.
  { id: "t-blocked", displayName: "Midnight cleanup", cronExpression: daily, enabled: true, cwd: "/tmp/demo",
    createdAt: Date.now() - 30 * 24 * HOUR, lastRunAt: iso(dueAt - DAY + 6 * 60_000), lastScheduledFor: iso(dueAt - DAY) },
  // 37. Held up by a run that's busy and moving: it just waits. 38. By one that says it's
  // working but hasn't done anything since yesterday: stuck, so it needs you.
  { id: "t-queued", displayName: "Midnight sync", cronExpression: daily, enabled: true,
    createdAt: Date.now() - 30 * 24 * HOUR, lastRunAt: iso(dueAt - DAY + 6 * 60_000), lastScheduledFor: iso(dueAt - DAY) },
  { id: "t-stuck", displayName: "Midnight export", cronExpression: daily, enabled: true,
    createdAt: Date.now() - 30 * 24 * HOUR, lastRunAt: iso(dueAt - DAY + 6 * 60_000), lastScheduledFor: iso(dueAt - DAY) },
  { id: "t-stale", displayName: "Midnight report", cronExpression: daily, enabled: true,
    createdAt: Date.now() - 30 * 24 * HOUR, lastRunAt: iso(dueAt - DAY + 60_000), lastScheduledFor: iso(dueAt - DAY) },
  { id: "t-unblocked", displayName: "Midnight backup", cronExpression: daily, enabled: true,
    createdAt: Date.now() - 30 * 24 * HOUR, lastRunAt: iso(dueAt - DAY + 60_000), lastScheduledFor: iso(dueAt - DAY) },
], recordedSkips: {
  // Skipped since just after it was due, and still trying now.
  "t-blocked": [dueAt + 53_000, Date.now() - 2 * 60_000, Date.now() - 60_000].map((at) => ({ at, reason: "per_task_limit" }))
    .concat([{ at: dueAt - DAY - HOUR, reason: "per_task_limit" }]), // before its last run: old news
  "t-queued": [dueAt + 53_000, Date.now() - 2 * 60_000, Date.now() - 60_000].map((at) => ({ at, reason: "per_task_limit" })),
  "t-stuck": [dueAt + 53_000, Date.now() - 2 * 60_000, Date.now() - 60_000].map((at) => ({ at, reason: "per_task_limit" })),
  // 36. Skipped for a while, then the app stopped trying (it was closed): no longer blocked.
  "t-stale": [dueAt + 53_000, dueAt + 113_000].map((at) => ({ at, reason: "per_task_limit" })),
  "t-unblocked": [{ at: dueAt + 53_000, reason: "per_task_limit" }],
} }));
// Yesterday's run of the blocked task, still open; today's run of the other one.
writeFileSync(join(appDir, "local_run34.json"), JSON.stringify({
  cliSessionId: id(34), scheduledTaskId: "t-blocked", title: "Midnight cleanup", originCwd: "/tmp/demo",
  createdAt: dueAt - DAY + 6 * 60_000, lastActivityAt: dueAt - DAY + 9 * 60_000,
}));
writeFileSync(join(appDir, "local_run35.json"), JSON.stringify({
  cliSessionId: id(35), scheduledTaskId: "t-unblocked", title: "Midnight backup", originCwd: "/tmp/demo",
  createdAt: dueAt + 2 * 60_000, lastActivityAt: dueAt + 4 * 60_000,
}));
ev(id(34), { ev: "UserPromptSubmit", prompt: "Midnight cleanup", t: dueAt - DAY + 6 * 60_000 });
ev(id(34), { ev: "Stop", t: dueAt - DAY + 9 * 60_000 });
for (const [n, task, name] of [[37, "t-queued", "Midnight sync"], [38, "t-stuck", "Midnight export"]] as const) {
  writeFileSync(join(appDir, `local_run${n}.json`), JSON.stringify({
    cliSessionId: id(n), scheduledTaskId: task, title: name, originCwd: "/tmp/demo",
    createdAt: dueAt - DAY + 6 * 60_000, lastActivityAt: dueAt - DAY + 7 * 60_000,
  }));
  ev(id(n), { ev: "UserPromptSubmit", prompt: name, t: dueAt - DAY + 6 * 60_000 });
}
ev(id(37), { ev: "PreToolUse", tool: "Bash", d: "Sync the files", t: Date.now() - 60_000 });
ev(id(38), { ev: "PreToolUse", tool: "Bash", d: "Export the data", t: dueAt - DAY + 7 * 60_000 });
// 39–41. The Claude app's own summary of the last turn. 39: it names something you need to
// do, though the closing has no question. 40: the same, but about an earlier turn. 41: done.
// 54: what it names is to be done in another session, named in brackets. 56: it only
// invites the next piece of work. 61: it says to answer in another session, by name.
// 62–63: they mention more or another, but ask you here. 640–641: they leave the next step to
// whenever you like: done. 642–643: the same, but leave you a choice: they still ask.
for (const [n, cat, action, about] of [
  [39, "blocked", "In Settings, turn on the shared folder for the two tasks", "u-last"],
  [40, "blocked", "Approve the old plan", "u-older"],
  [41, "completed", "", "u-last"],
  [42, "completed", "", "u-last"],
  [54, "blocked", "Give the OK to [Routines 39] in its own session so it sends the report", "u-last"],
  [56, "blocked", "Send the next part when it's ready", "u-last"],
  [61, "blocked", "Answer in the weekday digest session: which day works best", "u-last"],
  [62, "blocked", "Give the OK to push, or ask for more changes", "u-last"],
  [63, "blocked", "Tell it which option you want, or pick another", "u-last"],
  [640, "blocked", "Cuando gustes, manda la siguiente foto del menú", "u-last"],
  [641, "blocked", "Whenever you're ready, share the next batch of garden photos", "u-last"],
  [642, "blocked", "Elige el color del botón cuando quieras", "u-last"],
  [643, "blocked", "Pick a plan for the backups whenever you're ready", "u-last"],
] as const) {
  // 42: a request with no question mark ("dime cuál") that the app read as done.
  const close = n === 42 ? "Revisé las notas. Dime cuál lista ordeno primero." : "Listo, quedó arreglado.";
  const tp = transcript(`t${n}.jsonl`, [{ type: "user", message: { content: "Fix the routines" } }, said(close)]);
  const stop = Date.now() - 30_000 + n;
  ev(id(n), { ev: "UserPromptSubmit", prompt: "Fix the routines", tp, t: stop - 60_000 });
  ev(id(n), { ev: "Stop", tp, t: stop });
  writeFileSync(join(appDir, `local_sum${n}.json`), JSON.stringify({
    cliSessionId: id(n), title: `Routines ${n}`, originCwd: "/tmp/demo", createdAt: stop - 60_000, lastActivityAt: stop,
    lastTurnEdgeAt: stop, lastAssistantUuid: "u-last",
    postTurnSummary: { status_category: cat, status_detail: "Some detail", needs_action: action, summarizes_uuid: about },
  }));
}
// 644–651. You wrote just an "ok" or a "not yet", and the reply only reminds you of what waits.
// 644: "Todavía no" to its question. 645: "ok" to a reminder, after a note the app put before
// it. 651: in a terminal, with no app file. All done, though the app's note says to act. These
// still ask: 646, an "ok" that says yes to a question, 650, to its next-step box's; 647, whose
// turn did something; 648, whose reply has a question; 649, a prompt that says more than "ok".
{
  const box = (name: string, input: object) => ({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
  const result = { type: "user", message: { content: [{ type: "tool_result", content: "ok" }] } };
  const asks = said("Las macetas ya están listas. ¿Las pinto hoy?");
  const tells = said("Las macetas ya están listas. Para pintarlas, dime el color.");
  const reminds = said("Va. Las macetas se quedan sin pintar hasta que me digas el color.");
  for (const [n, before, prompt, reply] of [
    [644, [asks], "Todavía no", [reminds]],
    [645, [tells], [{ type: "text", text: "<system-reminder>\nMade-up note. Is it read?\n</system-reminder>" }, { type: "text", text: "ok" }], [reminds]],
    [646, [asks], "ok", [reminds]],
    [647, [tells], "ok", [box("Read", { file_path: "/tmp/demo/pots.md" }), result, reminds]],
    [648, [tells], "gracias", [said("De nada. ¿De qué color las pinto? Dime cuál.")]],
    [649, [tells], "ok, pero lija las grandes", [reminds]],
    [650, [box("mcp__ccd_turn__wrap_up", { recap: "The pots are ready.", ask: "Paint them today?" }), result, said("Las macetas ya están listas.")], "ok", [reminds]],
    [651, [asks], "Not yet, thanks!", [said("Fine. The pots stay as they are. Let me know which color.")]],
  ] as [number, object[], string | object[], object[]][]) {
    const tp = transcript(`t${n}.jsonl`, [{ type: "user", message: { content: "Get the pots ready" } }, ...before, { type: "user", message: { content: prompt } }, ...reply]);
    const stop = Date.now() - 20_000 + n;
    ev(id(n), { ev: "UserPromptSubmit", prompt: "ok", tp, t: stop - 5000 });
    ev(id(n), { ev: "Stop", tp, t: stop });
    if (n !== 651) writeFileSync(join(appDir, `local_pots${n}.json`), JSON.stringify({
      cliSessionId: id(n), title: `Pots ${n}`, originCwd: "/tmp/demo", createdAt: stop - 60_000, lastActivityAt: stop,
      lastTurnEdgeAt: stop, lastAssistantUuid: "u-last",
      postTurnSummary: { status_category: "blocked", status_detail: "Some detail", needs_action: "Say which color the pots get", summarizes_uuid: "u-last" },
    }));
  }
}
const stop611 = Date.now() - 0.3 * HOUR; // 611's turn end, for its note after the restart
// 600–610. The app's note and how long a question waits. 600: a request without a question
// mark that only says what a new item will wait for, in a turn the app read as ready for your
// review: done. 601: a real question the app read so all the same: it still asks. 602: a
// question the app still marks, a day and a half old: it still needs you. 603: the same, but
// you opened the session in the app since: a day on, it no longer does. 604: the app closed its
// process minutes after a question it still marks: it still asks. 605: one closed after a turn
// the app read as complete stays closed. 606: a terminal session closed after its question
// stays closed. 607: like 604, archived. 608: closed, passing on 609's question, which 609
// shows: once, in 609. 610: its process closes while the server watches (below).
{
  const at = (h: number) => Date.now() - h * HOUR;
  const turn = (n: number, close: string, stop: number, end?: number) => {
    const tp = transcript(`t${n}.jsonl`, [{ type: "user", message: { content: "Tidy the list" } }, said(close)]);
    ev(id(n), { ev: "UserPromptSubmit", prompt: "Tidy the list", tp, t: stop - 60_000 });
    ev(id(n), { ev: "Stop", tp, t: stop });
    if (end) ev(id(n), { ev: "SessionEnd", tp, t: end });
  };
  const app = (n: number, stop: number, cat: string, action: string, more: Record<string, unknown> = {}) =>
    writeFileSync(join(appDir, `local_note${n}.json`), JSON.stringify({
      sessionId: `local_${id(n)}`, cliSessionId: id(n), title: `Shelf ${n}`, originCwd: "/tmp/demo", createdAt: stop - 60_000,
      lastActivityAt: stop, lastTurnEdgeAt: stop, lastFocusedAt: stop - 30_000, lastAssistantUuid: "u-last",
      postTurnSummary: { status_category: cat, status_detail: "Some detail", needs_action: action, summarizes_uuid: "u-last" }, ...more,
    }));
  turn(600, "Apunté el cambio de las cortinas para el sábado. Ese cambio espera tu visto bueno; mientras, mido las ventanas.", at(0.5));
  app(600, at(0.5), "review_ready", "");
  turn(601, "Pinté el letrero. ¿Le agrego un borde?", at(0.5));
  app(601, at(0.5), "review_ready", "");
  turn(602, "Listo, quedó arreglado.", at(36));
  app(602, at(36), "blocked", "Pick the paint for the garden fence");
  turn(603, "Listo, quedó arreglado.", at(36));
  app(603, at(36), "blocked", "Pick the paint for the garden fence", { lastFocusedAt: at(35) });
  turn(604, "Listo, quedó arreglado.", at(2), at(2) + 3 * 60_000);
  app(604, at(2), "blocked", "Choose the tagline for the banner");
  turn(605, "Ya quedó. ¿Lo subo?", at(2), at(2) + 3 * 60_000);
  app(605, at(2), "completed", "");
  turn(606, "Ya quedó. ¿Lo subo?", at(2), at(2) + 3 * 60_000);
  turn(607, "Listo, quedó arreglado.", at(2), at(2) + 3 * 60_000);
  app(607, at(2), "blocked", "Choose the tagline for the banner", { isArchived: true });
  turn(609, "Two ways to start. Which one do you want first?", at(1));
  app(609, at(1), "blocked", "Choose which way to start");
  turn(608, `The layout session is waiting for you to pick where to start: [Shelf 609](#local_${id(609)}).`, at(0.9), at(0.9) + 60_000);
  app(608, at(0.9), "blocked", "choose which to start with");
  turn(610, "Listo, quedó arreglado.", at(0.2));
  app(610, at(0.2), "blocked", "Approve the new layout");
  // 611: like 600, with a tool line 20 s after its turn ended and no note from the app until
  // after the restart, which starts the session's time from its last line (below).
  turn(611, "Dejé las cortinas en tus notas. Ese cambio espera tu visto bueno.", stop611);
  ev(id(611), { ev: "PostToolUse", tool: "Read", t: stop611 + 20_000 });
}

// 57. A closing message that asks you on behalf of a session it links to; that session
// gets a message afterwards (you answered there), so 57 no longer needs you. 59 links one
// that got nothing since, so it still asks. 68: the questions are in a list whose lead-in
// says they're the linked session's. 66 and 70 link a session that then gets a message,
// but their question is their own: they still ask.
const link = (n: number) => `[Draft review ${n}](#local_${id(n)})`;
for (const [n, other, answered, close] of [
  [57, 58, true, `The ${link(58)} session can't start until you answer: which cover goes first?`],
  [59, 60, false, `The ${link(60)} session can't start until you answer: which cover goes first?`],
  [66, 67, true, `I started ${link(67)} for the icons. Should I also push the branch?`],
  [68, 69, true, `La sesión ${link(69)} te hace dos preguntas; contéstalas en esa sesión:\n\n1. ¿Quién la va a ver?\n2. ¿Qué tamaños?`],
  [70, 71, true, `Aparte, ${link(71)} te espera en esa sesión.\n\n¿Subo los cambios?`],
] as const) {
  const tp = transcript(`t${n}.jsonl`, [said(close)]);
  const at = Date.now() - 5 * 60_000;
  ev(id(n), { ev: "UserPromptSubmit", prompt: "Where are we?", tp, t: at });
  ev(id(n), { ev: "Stop", tp, t: at + 1000 });
  ev(id(other), { ev: "UserPromptSubmit", prompt: "Draft review", t: at - 60_000 });
  ev(id(other), { ev: "Stop", t: at - 30_000 });
  if (answered) ev(id(other), { ev: "UserPromptSubmit", prompt: "The blue one", t: at + 60_000 });
  const local = `local_${id(other)}`;
  writeFileSync(join(appDir, `${local}.json`), JSON.stringify({
    sessionId: local, cliSessionId: id(other), title: `Draft review ${other}`, originCwd: "/tmp/demo", createdAt: at - 60_000, lastActivityAt: at + 60_000,
  }));
}

// 87. It passes on 88's question, and 88 shows that question itself: it shows once, in 88.
{
  const at = Date.now() - 5 * 60_000;
  const tp88 = transcript("t88.jsonl", [said("Two ways to start. Which one do you want first?")]);
  ev(id(88), { ev: "UserPromptSubmit", prompt: "Plan the design", tp: tp88, t: at - 60_000 });
  ev(id(88), { ev: "Stop", tp: tp88, t: at - 30_000 });
  writeFileSync(join(appDir, `local_${id(88)}.json`), JSON.stringify({
    sessionId: `local_${id(88)}`, cliSessionId: id(88), title: "Draft review 88", originCwd: "/tmp/demo", createdAt: at - 60_000, lastActivityAt: at - 30_000,
  }));
  const tp87 = transcript("t87.jsonl", [said(`The design session is waiting for you to pick where to start: ${link(88)}.`)]);
  ev(id(87), { ev: "UserPromptSubmit", prompt: "Where are we?", tp: tp87, t: at });
  ev(id(87), { ev: "Stop", tp: tp87, t: at + 1000 });
  // 89: the same in Spanish, with the closing asking nothing itself and the app's note
  // asking for the other session's pick.
  const tp89 = transcript("t89.jsonl", [said(`La sesión del borrador espera que escojas una de las dos portadas: ${link(88)}.\n\nAparte, las pruebas pasan.`)]);
  ev(id(89), { ev: "UserPromptSubmit", prompt: "¿Cómo vamos?", tp: tp89, t: at });
  ev(id(89), { ev: "Stop", tp: tp89, t: at + 1000 });
  writeFileSync(join(appDir, `local_${id(89)}.json`), JSON.stringify({
    sessionId: `local_${id(89)}`, cliSessionId: id(89), title: "Notes 89", originCwd: "/tmp/demo", createdAt: at - 60_000, lastActivityAt: at + 1000,
    lastTurnEdgeAt: at + 1000, lastAssistantUuid: "u-last",
    postTurnSummary: { status_category: "blocked", needs_action: "choose which to start with", summarizes_uuid: "u-last" },
  }));
}

// 720–736. A turn that hands your next step to another session: it sends that session a message,
// and what it asks of you names it, by a link's words or its exact title, short as it may be.
// The step is there while that session works on it or asks you, and while the message hasn't
// reached it (half an hour); once that session asks you, or you write to it, this turn is done
// for good; if it stops without asking, the step is back here. 720 → 721 Shed still works on
// it. 722 → 723 Kiln (the app's note asks, the closing doesn't) stopped without asking.
// 724 → 725 Loom asked you. 726 names Tide (727) but sent no message: it asks, its card shows
// the link's words. 728 sent a message and names no session: it asks. 729 → 730 Wharf hasn't
// got the message yet. 731 names a session only the Claude app knows (Lantern): it asks. 733 names
// Wharf, but its message went to Reef (734): it asks. 735 → 736 Mast stopped without asking,
// then you wrote to it: done here for good.
{
  const at = Date.now() - 5 * 60_000;
  const appFile = (n: number, title: string, extra: object = {}) => writeFileSync(join(appDir, `local_${id(n)}.json`), JSON.stringify({
    sessionId: `local_${id(n)}`, cliSessionId: id(n), title, originCwd: "/tmp/demo", createdAt: at - 60_000, lastActivityAt: at + 20_000, ...extra,
  }));
  const handsOff = (n: number, prompt: string, close: string, sends = true) => {
    const tp = transcript(`t${n}.jsonl`, [said(close)]);
    ev(id(n), { ev: "UserPromptSubmit", prompt, tp, t: at });
    if (sends) {
      ev(id(n), { ev: "PreToolUse", tool: "SendMessage", tp, t: at + 10_000 });
      ev(id(n), { ev: "PostToolUse", tool: "SendMessage", tp, t: at + 10_500 });
    }
    ev(id(n), { ev: "Stop", tp, t: at + 20_000 });
  };
  const gets = (n: number, from: number, t: number) =>
    ev(id(n), { ev: "UserPromptSubmit", prompt: `<cross-session-message from="local_${id(from)}" from-name="Session ${from}"> Here is the list for you.`, t });
  for (const [n, title] of [[721, "Shed"], [723, "Kiln"], [725, "Loom"], [727, "Tide"], [730, "Wharf"], [734, "Reef"], [736, "Mast"]] as const) {
    appFile(n, title);
    ev(id(n), { ev: "UserPromptSubmit", prompt: "Get ready", t: at - 120_000 });
    ev(id(n), { ev: "Stop", t: at - 110_000 });
  }
  appFile(720, "Bake sale 720");
  handsOff(720, "Send the order on", "The order is with Shed now.\n\nApprove it in [Shed](#local_ab12cd) once it shows the totals.");
  gets(721, 720, at + 15_000); // and it's still working on it
  appFile(722, "Pottery 722", { lastTurnEdgeAt: at + 20_000, lastAssistantUuid: "u-last",
    postTurnSummary: { status_category: "blocked", needs_action: "pick a glaze once Kiln posts the samples", summarizes_uuid: "u-last" } });
  handsOff(722, "Send the glazes on", "Kiln has the glaze samples.");
  gets(723, 722, at + 30_000);
  ev(id(723), { ev: "Stop", t: at + 40_000, tp: transcript("t723.jsonl", [said("Saved the samples to the shared folder.")]) });
  appFile(724, "Weaving 724");
  handsOff(724, "Send the threads on", "Loom has the thread samples now. Pick one in Loom when they're up.");
  gets(725, 724, at + 15_000);
  ev(id(725), { ev: "Stop", t: at + 40_000, tp: transcript("t725.jsonl", [said("Two weaves are ready. Which one goes first?")]) });
  appFile(726, "Records 726");
  handsOff(726, "Check the records", "Check the tide chart in [Tide](#local_9f8e) and tell me if we sail.", false);
  appFile(728, "Notes 728");
  handsOff(728, "Pass the notes on", "Wharf has the notes. Should I push the changes?");
  appFile(729, "Harbor 729");
  handsOff(729, "Send the map on", "The route map is with Wharf. Pick one in Wharf before noon.");
  appFile(731, "Covers 731");
  // Lantern: a session only the Claude app knows, too old to be loaded.
  writeFileSync(join(appDir, `local_${id(732)}.json`), JSON.stringify({
    sessionId: `local_${id(732)}`, cliSessionId: id(732), title: "Lantern", originCwd: "/tmp/demo",
    createdAt: at - 12 * 86_400_000, lastActivityAt: at - 11 * 86_400_000,
  }));
  handsOff(731, "Send the covers on", "Pick the cover in Lantern before noon.");
  appFile(733, "Photos 733");
  handsOff(733, "Send the photos on", "Reef has the photos. Pick one in Wharf before noon.");
  gets(734, 733, at + 15_000);
  appFile(735, "Crates 735");
  handsOff(735, "Send the crates on", "Mast has the crate list. Confirm it in Mast before we load.");
  gets(736, 735, at + 15_000);
  ev(id(736), { ev: "Stop", t: at + 25_000, tp: transcript("t736.jsonl", [said("Saved the crate list.")]) });
  ev(id(736), { ev: "UserPromptSubmit", prompt: "Load the blue crates first", t: at + 60_000 });
  ev(id(736), { ev: "Stop", t: at + 70_000 });
}

// 740–745. A turn that sends you to a session it linked, which the Claude app is holding before
// its first step: the app's note asks ("open that session and approve its plan"), and the card
// names that session. Once the session starts (its first prompt), the request was done there.
// 741: the app gives it a Claude Code ID only when it starts, while the server watches (below).
// 743: its file has the ID from the start, with nothing from the session yet. 745: the ID and the
// first prompt come while the server is down (the restart, below). 746: like 742, closed by the
// app after its turn, while its note still asks; 747 starts while the server watches.
const LOCAL741 = `local_${id(9741)}`, LOCAL745 = `local_${id(9745)}`;
const heldFile = (local: string, title: string, cli?: string) => writeFileSync(join(appDir, `${local}.json`), JSON.stringify({
  sessionId: local, ...(cli ? { cliSessionId: cli } : {}), title, originCwd: "/tmp/demo",
  createdAt: Date.now() - 6 * 60_000, lastActivityAt: Date.now() - 6 * 60_000,
}));
{
  const at = Date.now() - 5 * 60_000;
  const sends = (n: number, title: string, close: string, note: string, closed = false) => {
    const tp = transcript(`t${n}.jsonl`, [said(close)]);
    ev(id(n), { ev: "UserPromptSubmit", prompt: "Set it up", tp, t: at });
    ev(id(n), { ev: "Stop", tp, t: at + 1000 });
    if (closed) ev(id(n), { ev: "SessionEnd", tp, t: at + 90_000 });
    writeFileSync(join(appDir, `local_${id(n)}.json`), JSON.stringify({
      sessionId: `local_${id(n)}`, cliSessionId: id(n), title, originCwd: "/tmp/demo", createdAt: at - 60_000, lastActivityAt: at + 1000,
      lastTurnEdgeAt: at + 1000, lastAssistantUuid: "u-last",
      postTurnSummary: { status_category: "blocked", needs_action: note, summarizes_uuid: "u-last" },
    }));
  };
  heldFile(LOCAL741, "Garden beds, spring");
  sends(740, "Allotment 740", `[Garden beds](#${LOCAL741}) is set up and paused before its first step. Open that session and approve its plan to begin.`,
    "open that session and approve its plan");
  heldFile(`local_${id(9743)}`, "Huerto 743", id(743));
  sends(742, "Semillas 742", `Dejé lista [Huerto 743](#local_${id(9743)}). Para empezar, abre esa sesión y elige la carpeta de salida.`,
    "abre esa sesión y elige la carpeta de salida");
  heldFile(LOCAL745, "Cuaderno 745");
  sends(744, "Riego 744", `Preparé [Cuaderno 745](#${LOCAL745}) y quedó en pausa antes de su primer paso.\n\nPara seguir, ve a la otra sesión y aprueba el plan.`,
    "ve a la otra sesión y aprueba el plan");
  heldFile(`local_${id(9747)}`, "Compost 747", id(747));
  sends(746, "Mulch 746", `[Compost 747](#local_${id(9747)}) is ready to begin. Open that session and approve its plan.`,
    "open that session and approve its plan", true);
}

// 417. A session only the Claude app knows (no event here), with an accented title.
writeFileSync(join(appDir, `local_${id(417)}.json`), JSON.stringify({
  sessionId: `local_${id(417)}`, cliSessionId: id(417), title: "Revisión del año 417", originCwd: "/tmp/demo",
  createdAt: Date.now() - 3 * 86_400_000, lastActivityAt: Date.now() - 3 * 86_400_000 + 60_000,
}));

// 120. Like 89, but 121 asked, then got your answer and finished: 120 is answered, and stays
// so after a restart, though the app's note on its turn still asks for the pick.
{
  const at = Date.now() - 5 * 60_000;
  // Its transcript as it ends: the question, your answer, and its turn on it.
  const tp121 = transcript("t121.jsonl", [said("Two ways to start. Which one do you want first?"),
    { type: "user", message: { content: "The second one" } }, said("Started with the second one.")]);
  ev(id(121), { ev: "UserPromptSubmit", prompt: "Plan the design", tp: tp121, t: at - 60_000 });
  ev(id(121), { ev: "Stop", tp: tp121, t: at - 30_000 });
  writeFileSync(join(appDir, `local_${id(121)}.json`), JSON.stringify({
    sessionId: `local_${id(121)}`, cliSessionId: id(121), title: "Draft review 121", originCwd: "/tmp/demo", createdAt: at - 60_000, lastActivityAt: at + 90_000,
  }));
  const tp120 = transcript("t120.jsonl", [said(`La sesión del borrador espera que escojas una de las dos portadas: ${link(121)}.\n\nAparte, las pruebas pasan.`)]);
  ev(id(120), { ev: "UserPromptSubmit", prompt: "¿Cómo vamos?", tp: tp120, t: at });
  ev(id(120), { ev: "Stop", tp: tp120, t: at + 1000 });
  writeFileSync(join(appDir, `local_${id(120)}.json`), JSON.stringify({
    sessionId: `local_${id(120)}`, cliSessionId: id(120), title: "Notes 120", originCwd: "/tmp/demo", createdAt: at - 60_000, lastActivityAt: at + 1000,
    lastTurnEdgeAt: at + 1000, lastAssistantUuid: "u-last",
    postTurnSummary: { status_category: "blocked", needs_action: "choose which to start with", summarizes_uuid: "u-last" },
  }));
  ev(id(121), { ev: "UserPromptSubmit", prompt: "The second one", tp: tp121, t: at + 60_000 });
  ev(id(121), { ev: "Stop", tp: tp121, t: at + 90_000 });
}

// 142. A turn that closed with its next-step box and no question in it (the next step is
// another session's), though the app's note asks you to check the draft: done.
{
  const at = Date.now() - 3 * 60_000;
  ev(id(142), { ev: "UserPromptSubmit", prompt: "Add the line to the draft", t: at });
  ev(id(142), { ev: "PreToolUse", tool: "mcp__ccd_turn__wrap_up", x: { recap: "Added the line to the draft and passed it to the planning session, which sends it." }, t: at + 20_000 });
  ev(id(142), { ev: "Stop", t: at + 21_000 });
  writeFileSync(join(appDir, `local_${id(142)}.json`), JSON.stringify({
    sessionId: `local_${id(142)}`, cliSessionId: id(142), title: "Draft note 142", originCwd: "/tmp/demo", createdAt: at, lastActivityAt: at + 21_000,
    lastTurnEdgeAt: at + 21_000, lastAssistantUuid: "u-last",
    postTurnSummary: { status_category: "blocked", needs_action: "Review the new draft and confirm it goes out", summarizes_uuid: "u-last" },
  }));
}

// 139–141. A closing that says the session it's about to start will ask you, naming none;
// the app's note asks the questions here. 140 is the side session you then started from
// 139, so 139 no longer needs you; 141 said the same and started nothing yet, so it still does.
for (const [n, side] of [[139, 140], [141, 0]] as const) {
  const at = Date.now() - 4 * 60_000 + n;
  const tp = transcript(`t${n}.jsonl`, [said("Abrí una tarjeta para la sesión del póster. Antes de dibujar, esa sesión te va a hacer dos preguntas: el color y la portada.")]);
  ev(id(n), { ev: "UserPromptSubmit", prompt: `Plan the poster ${n}`, tp, t: at });
  ev(id(n), { ev: "Stop", tp, t: at + 1000 });
  writeFileSync(join(appDir, `local_${id(n)}.json`), JSON.stringify({
    sessionId: `local_${id(n)}`, cliSessionId: id(n), title: `Poster ${n}`, originCwd: "/tmp/demo", createdAt: at, lastActivityAt: at + 1000,
    lastTurnEdgeAt: at + 1000, lastAssistantUuid: "u-last",
    postTurnSummary: { status_category: "blocked", needs_action: "¿Va en azul o en verde? ¿Lleva portada?", summarizes_uuid: "u-last" },
  }));
  if (!side) continue;
  ev(id(side), { ev: "UserPromptSubmit", prompt: "Design the poster", t: at + 30_000 });
  writeFileSync(join(appDir, `local_${id(side)}.json`), JSON.stringify({
    sessionId: `local_${id(side)}`, cliSessionId: id(side), title: `Poster design ${side}`, originCwd: "/tmp/demo", createdAt: at + 30_000,
    lastActivityAt: at + 30_000, spawnedFrom: { sessionId: `local_${id(n)}` },
  }));
}

// 145–146. Like 139, but the side session 146 started during 145's turn and then asked you
// itself: the question shows once, in 146, and still so after a restart.
{
  const at = Date.now() - 4 * 60_000 + 145;
  const tp = transcript("t145.jsonl", [said("Abrí una tarjeta para la sesión del póster. Antes de dibujar, esa sesión te va a hacer dos preguntas: el color y la portada.")]);
  const tp146 = transcript("t146.jsonl", [said("Tengo dos opciones listas. ¿Va en azul o en verde?")]);
  ev(id(145), { ev: "UserPromptSubmit", prompt: "Plan the poster 145", tp, t: at });
  ev(id(146), { ev: "UserPromptSubmit", prompt: "Design the poster", tp: tp146, t: at + 10_000 });
  ev(id(145), { ev: "Stop", tp, t: at + 20_000 });
  ev(id(146), { ev: "Stop", tp: tp146, t: at + 40_000 });
  writeFileSync(join(appDir, `local_${id(145)}.json`), JSON.stringify({
    sessionId: `local_${id(145)}`, cliSessionId: id(145), title: "Poster 145", originCwd: "/tmp/demo", createdAt: at, lastActivityAt: at + 20_000,
    lastTurnEdgeAt: at + 20_000, lastAssistantUuid: "u-last",
    postTurnSummary: { status_category: "blocked", needs_action: "¿Va en azul o en verde? ¿Lleva portada?", summarizes_uuid: "u-last" },
  }));
  writeFileSync(join(appDir, `local_${id(146)}.json`), JSON.stringify({
    sessionId: `local_${id(146)}`, cliSessionId: id(146), title: "Poster design 146", originCwd: "/tmp/demo", createdAt: at + 10_000,
    lastActivityAt: at + 40_000, spawnedFrom: { sessionId: `local_${id(145)}` },
  }));
}

// 43–45. Side sessions: 44 was started from 43 (the app names 43 by its own ID, here only
// in the file name); 45 names a session the app no longer has.
for (const [n, file, extra] of [
  // 55: the app's note on 43 sends you to its side session 44, named in words.
  [43, "local_par43", { lastAssistantUuid: "u-last", lastTurnEdgeAt: Date.now() - 20 * 60_000 + 43 + 60_000,
    postTurnSummary: { status_category: "blocked", needs_action: "In the Pricing page 44 session, choose one of the two prices", summarizes_uuid: "u-last" } }],
  [44, "local_kid44", { sessionId: "local_kid44", spawnedFrom: { sessionId: "local_par43", title: "Side work", name: "side-work" } }],
  [45, "local_kid45", { spawnedFrom: { sessionId: "local_gone" } }],
  // 64: its note starts with the same words as its side session 65's title, but asks you here.
  [64, "local_par64", { title: "Login fixes 64", lastAssistantUuid: "u-last", lastTurnEdgeAt: Date.now() - 20 * 60_000 + 64 + 60_000,
    postTurnSummary: { status_category: "blocked", needs_action: "Review the diff and approve the push", summarizes_uuid: "u-last" } }],
  [65, "local_kid65", { title: "Review the login 65", sessionId: "local_kid65", spawnedFrom: { sessionId: "local_par64" } }],
] as const) {
  const at = Date.now() - 20 * 60_000 + n;
  ev(id(n), { ev: "UserPromptSubmit", prompt: `Pricing page ${n}`, t: at });
  ev(id(n), { ev: "Stop", t: at + 60_000 });
  writeFileSync(join(appDir, `${file}.json`), JSON.stringify({
    cliSessionId: id(n), title: `Pricing page ${n}`, originCwd: "/tmp/demo", createdAt: at, lastActivityAt: at + 60_000, ...extra,
  }));
}
ev(id(35), { ev: "UserPromptSubmit", prompt: "Midnight backup", t: dueAt + 2 * 60_000 });
ev(id(35), { ev: "Stop", t: dueAt + 4 * 60_000 });
writeFileSync(join(appDir, "local_run19.json"), JSON.stringify({
  cliSessionId: id(19), scheduledTaskId: "t-digest", title: "Weekday digest", originCwd: "/tmp/demo",
  createdAt: Date.now() - 60_000, lastActivityAt: Date.now(),
}));
// 86. A session that asked you something today, then archived in the app: it never needs you.
const tp86 = transcript("t86.jsonl", [said("¿Lo mando así?")]);
ev(id(86), { ev: "UserPromptSubmit", prompt: "Archived question", tp: tp86 });
ev(id(86), { ev: "Stop", tp: tp86 });
writeFileSync(join(appDir, "local_arch86.json"), JSON.stringify({
  cliSessionId: id(86), title: "Archived question", originCwd: "/tmp/demo", createdAt: Date.now() - 60_000, lastActivityAt: Date.now(), isArchived: true,
}));

// 20. A workflow agent asks for permission while the main agent is quiet; once that agent
// runs its tool, the session no longer needs you.
ev(id(20), { ev: "UserPromptSubmit", prompt: "Run the audit workflow" });
ev(id(20), { ev: "Stop" });
ev(id(20), { ev: "PreToolUse", agent: "wf20a", tool: "Bash", d: "Build two trees" });
ev(id(20), { ev: "PermissionRequest", agent: "wf20a", tool: "Bash", d: "Build two trees" });
ev(id(20), { ev: "Notification", nt: "permission_prompt", msg: "Claude needs your permission to use Bash" });
ev(id(20), { ev: "PostToolUse", agent: "wf20a", tool: "Bash", d: "Build two trees" });
// 21. The same, still unanswered: it needs you.
ev(id(21), { ev: "UserPromptSubmit", prompt: "Run the other workflow" });
ev(id(21), { ev: "Stop" });
ev(id(21), { ev: "PreToolUse", agent: "wf21a", tool: "Bash", d: "Delete the old builds" });
ev(id(21), { ev: "PermissionRequest", agent: "wf21a", tool: "Bash", d: "Delete the old builds" });
ev(id(21), { ev: "Notification", nt: "permission_prompt", msg: "Claude needs your permission to use Bash" });
ev(id(21), { ev: "PreToolUse", agent: "wf21b", tool: "Read", d: "notes.md" }); // another agent keeps going

// 22. A finished plan doesn't carry over into the next request.
ev(id(22), { ev: "UserPromptSubmit", prompt: "Ship it" });
ev(id(22), { ev: "PreToolUse", tool: "mcp__ccd_turn__update_plan", x: { items: [{ c: "Build", s: "completed" }, { c: "Ship", s: "completed" }] } });
ev(id(22), { ev: "Stop" });
ev(id(22), { ev: "UserPromptSubmit", prompt: "And one more thing" });

// 700–701. A plan taken out of order: each step keeps its place. 700 leaves step 2 for later
// to work on step 3; 701 then goes back to step 2 with step 3 done.
for (const n of [700, 701]) {
  ev(id(n), { ev: "UserPromptSubmit", prompt: "Tidy the garden shed" });
  ev(id(n), { ev: "PreToolUse", tool: "mcp__ccd_turn__update_plan", x: { items: [{ c: "Sort the tools", s: "in_progress" }, { c: "Fix the shelf", s: "pending" }, { c: "Sweep the floor", s: "pending" }, { c: "Paint the door", s: "pending" }] } });
  ev(id(n), { ev: "PreToolUse", tool: "mcp__ccd_turn__update_plan", x: { done: [1], start: 3 } });
}
ev(id(701), { ev: "PreToolUse", tool: "mcp__ccd_turn__update_plan", x: { done: [3], start: 2 } });

// 23–27. An open offer for more is a courtesy closing, and so is a short "anything else?",
// in Spanish or English. An offer of one specific thing still asks you.
const closing = (n: number, text: string) => {
  const tp = transcript(`t${n}.jsonl`, [{ type: "user", message: { content: "Ship it" } }, said(text)]);
  ev(id(n), { ev: "UserPromptSubmit", prompt: "Ship it", tp });
  ev(id(n), { ev: "Stop", tp });
};
closing(23, "Ya está publicada la versión nueva. Si quieres seguir con otro ajuste, dime.");
closing(24, "El banner ya está arriba. ¿Algo más?");
closing(25, "Dejé el borrador listo. Si quieres que lo suba, dime.");
closing(26, "Done. Let me know if you want me to make any other changes.");
closing(27, "The draft is ready. Let me know if you want me to push it.");
// 72–76. A closing that ends on a list: a point that asks you, or waits for your OK, needs
// you even when it isn't in the last two sentences. A point that only adds an option, or a
// question a point answers itself, doesn't.
closing(72, "Quedó terminada la primera parte.\n\n**Lo que queda:**\n1. **La segunda parte, el menú.** Es grande: de 6 a 10 rondas. ¿La arranco?\n2. **Los textos de la portada** siguen siendo propuesta mía.\n3. **Los zips son de la versión 2.0.** Si vas a mandar algo, los saco con un comando.");
closing(73, "Here's where it stands:\n\n- The build passes.\n\n- The icons need your approval before I export them.\n\n- The zips are still on 2.0. Nothing else changed. No new commits.");
closing(74, "Listo el cambio.\n\nPendientes:\n- Los textos nuevos esperan tu visto bueno.\n- La versión es la 2.1. El zip sigue igual. No hay commits nuevos.");
closing(75, "**A tener en cuenta:**\n- **Colores:** en la portada el azul es más oscuro que en el menú. Si prefieres que coincidan, los igualo.\n- **Otras versiones:** siguen en la liga de antes.\n- **Sin commit:** no exporté nada. Estos cambios no están en commit.");
closing(76, "**Qué cambió:**\n1. **¿Por qué fallaba?** La regla estaba en otra hoja de estilos.\n2. **Pruebas:** 17 de 17, en desarrollo y en build.");
// 81–84. A closing that says something waits on your choice, without a question mark, asks
// you; one that says nothing waits, or only if it happens, doesn't.
closing(81, "Quedó anotado el cambio. El correo sigue esperando que elijas versión: tal cual, o con la línea nueva.");
closing(82, "The notes are filed. The invite is still waiting for you to pick a slot.");
closing(83, "Revisé las tres sesiones. Nada espera tu respuesta.");
closing(84, "Sigo vigilando. Solo te escribo si algo espera tu respuesta y no lo has visto.");

// 85. An agent that stopped and then got another message from its session works again,
// after the session's turn ended: the session shows it in the background.
ev(id(85), { ev: "UserPromptSubmit", prompt: "Check the build" });
ev(id(85), { ev: "SubagentStart", agent: "a85" });
ev(id(85), { ev: "PreToolUse", tool: "Bash", d: "Build it", agent: "a85" });
ev(id(85), { ev: "SubagentStop", agent: "a85" });
ev(id(85), { ev: "Stop" });
ev(id(85), { ev: "SubagentStart", agent: "a85" });
ev(id(85), { ev: "PreToolUse", tool: "Bash", d: "Build it again", agent: "a85" });

// 77–80. A turn that ends with a command still running in the background stays active until
// Claude Code's notice that it ended, a TaskStop, or two hours. 77 gets its notice later on.
const background = (n: number, extra: object[] = [], ago = 60_000) => {
  const tp = transcript(`t${n}.jsonl`, [
    { type: "user", message: { content: "Compare the frames" } },
    { type: "assistant", message: { content: [{ type: "tool_use", id: `toolu_${n}`, name: "Bash", input: { command: "python3 compare.py", description: "Compare the frames one by one" } }] } },
    { type: "user", timestamp: new Date(Date.now() - ago).toISOString(), toolUseResult: { backgroundTaskId: `bg${n}`, timedOutAfterMs: 180000 },
      message: { content: [{ type: "tool_result", tool_use_id: `toolu_${n}`, content: "Command did not complete within its 180s timeout and was moved to the background." }] } },
    said("The comparison is still running. I'll tell you what it finds when it ends."),
    { type: "system", subtype: "stop_hook_summary" },
    ...extra,
  ]);
  ev(id(n), { ev: "UserPromptSubmit", prompt: "Compare the frames", tp });
  ev(id(n), { ev: "Stop", tp });
  return tp;
};
const notice = (n: number) => ({ type: "queue-operation", operation: "enqueue", content: `<task-notification>\n<task-id>bg${n}</task-id>\n<status>completed</status>\n</task-notification>` });
const tp77 = background(77);
background(78, [notice(78)]);
background(79, [{ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_s79", name: "TaskStop", input: { task_id: "bg79" } }] } }]);
background(80, [], 3 * 60 * 60_000);

// 28–33. Reminders a session sets for itself, and scheduled tasks it sets up.
const later = Date.now() + 2 * HOUR;
// 28. A wakeup: the session shows when it picks up again.
ev(id(28), { ev: "UserPromptSubmit", prompt: "Watch the deploy" });
ev(id(28), { ev: "PostToolUse", tool: "ScheduleWakeup", x: { at: later, delay: 1800 } });
ev(id(28), { ev: "Stop" });
// 29. A repeating cron job: how often, the next run, and when it stops.
ev(id(29), { ev: "UserPromptSubmit", prompt: "Check the queue" });
ev(id(29), { ev: "PostToolUse", tool: "CronCreate", x: { id: "c29", at: Date.now() + 5 * 60_000, cron: "*/5 * * * *", rec: true } });
ev(id(29), { ev: "Stop" });
// 30. A reminder it deleted again is gone.
ev(id(30), { ev: "UserPromptSubmit", prompt: "Remind me at noon" });
ev(id(30), { ev: "PostToolUse", tool: "CronCreate", x: { id: "c30", at: later, cron: "0 12 * * *", rec: false } });
ev(id(30), { ev: "PostToolUse", tool: "CronDelete", x: { id: "c30" } });
ev(id(30), { ev: "Stop" });
// 31. One that already fired is gone, and so is a wakeup loop it stopped.
ev(id(31), { ev: "UserPromptSubmit", prompt: "Ping me", t: Date.now() - 2 * HOUR });
ev(id(31), { ev: "PostToolUse", tool: "CronCreate", x: { id: "c31", at: Date.now() - HOUR, cron: "0 9 * * *", rec: false }, t: Date.now() - 2 * HOUR + 1 });
ev(id(31), { ev: "PostToolUse", tool: "ScheduleWakeup", x: { at: later, delay: 600 } });
ev(id(31), { ev: "PostToolUse", tool: "ScheduleWakeup", x: { delay: 600, stop: true } });
ev(id(31), { ev: "Stop" });
// 32. A session that closes takes its reminders with it.
ev(id(32), { ev: "UserPromptSubmit", prompt: "Every hour, check the build" });
ev(id(32), { ev: "PostToolUse", tool: "CronCreate", x: { id: "c32", at: later, cron: "7 * * * *", rec: true } });
ev(id(32), { ev: "SessionEnd" });
// 33. Scheduled tasks it set up: one under the ID it asked for, one the app renamed, and
// one it asked for that was never made.
ev(id(33), { ev: "UserPromptSubmit", prompt: "Schedule the digest and a noon check" });
ev(id(33), { ev: "PostToolUse", tool: "mcp__scheduled-tasks__create_scheduled_task", x: { task: "t-digest" } });
ev(id(33), { ev: "PostToolUse", tool: "mcp__scheduled-tasks__create_scheduled_task", x: { task: "noon-check" } });
ev(id(33), { ev: "PostToolUse", tool: "mcp__scheduled-tasks__create_scheduled_task", x: { task: "never-made" } });
ev(id(33), { ev: "Stop" });

// The plan's usage from the status line: a week that resets later, 5 hours that already reset
writeFileSync(join(dir, "usage.json"), JSON.stringify({
  at: Date.now() / 1000 - 60,
  week: { used_percentage: 42.6, resets_at: Math.floor(Date.now() / 1000) + 3 * 86400 },
  five_hour: { used_percentage: 90, resets_at: Math.floor(Date.now() / 1000) - 60 },
}));
// The week's readings kept so far: one from last week, which doesn't count, and one from this week.
const weekResets = (Math.floor(Date.now() / 1000) + 3 * 86400) * 1000;
writeFileSync(join(dir, "usage-history.jsonl"), [
  { at: Date.now() - 2 * 86400_000, pct: 95, resets: Date.now() - 86400_000 },
  { at: Date.now() - 86400_000, pct: 30, resets: weekResets },
].map((r) => JSON.stringify(r)).join("\n") + "\n");

// 130–136. Questions with answer buttons, answered from the card. 130 has no way back, 131 sent to a
// mod that asks by hand, 132 never picked up, 133 has no mod, 134 offers an app action, 136
// is answered through the helper that plays the mod, and 135's buttons come back from its
// transcript after a restart.
const wrap = (n: number, ask: string, acts: object[], extra: object = {}) => {
  ev(id(n), { ev: "UserPromptSubmit", prompt: `Draft the release note ${n}`, ...extra });
  ev(id(n), { ev: "PreToolUse", tool: "mcp__ccd_turn__wrap_up", x: { recap: "The note is drafted.", ask, acts }, ...extra });
  ev(id(n), { ev: "Stop", ...extra });
};
// 143–144: answered while their mod isn't asking, then the session moves on before it asks
// again, with no prompt: 143 starts working (a background task woke it), 144 asks for a
// permission. The answer is dropped, never handed to the mod.
for (const n of [130, 131, 132, 133, 136, 137, 138, 143, 144]) wrap(n, "Should I post the note?", [{ l: "Yes, post it" }, { l: "Not yet" }]);
// 160–166. Words you dictated on a card and sent. 160 is done and its mod (the helper) takes them;
// 161 is done with a mod asking by hand; 162 works, 163 waits on a permission, 164 ended and
// 165 has no mod, so none of them takes words; 166's mod asked once and went, and the session
// starts working before it asks again, so the words are dropped.
for (const n of [160, 161, 165, 166]) {
  ev(id(n), { ev: "UserPromptSubmit", prompt: `Sort the seed packets ${n}` });
  ev(id(n), { ev: "Stop" });
}
ev(id(162), { ev: "UserPromptSubmit", prompt: "Sort the seed packets 162" });
ev(id(162), { ev: "PreToolUse", tool: "Read", d: "/tmp/demo/seeds.md" });
ev(id(163), { ev: "UserPromptSubmit", prompt: "Sort the seed packets 163" });
ev(id(163), { ev: "PreToolUse", tool: "Bash", d: "Move the files" });
ev(id(163), { ev: "Notification", nt: "permission_prompt", msg: "Claude needs your permission to use Bash" });
ev(id(164), { ev: "UserPromptSubmit", prompt: "Sort the seed packets 164" });
ev(id(164), { ev: "Stop" });
ev(id(164), { ev: "SessionEnd" });
wrap(134, "Ready to commit the note?", [{ l: "ignored", a: "commit" }, { l: "Keep editing" }]);
{
  const tp = transcript("t135.jsonl", [
    { type: "user", message: { content: "Draft the release note 135" } },
    { type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_w135", name: "mcp__ccd_turn__wrap_up",
      input: { recap: "The note is drafted.", ask: "Should I post the note?", actions: [{ label: "Yes,   post it" }, { action: "verify", label: "x" }, { label: "Third" }] } }] } },
  ]);
  wrap(135, "Should I post the note?", [{ l: "Yes, post it" }, { l: "x", a: "verify" }], { tp });
}
// 785–787. A turn you didn't start (a note from a session it started) after a question with
// buttons: 785 asks the same again with choices added, and keeps the buttons; 786 asks something
// else, and has none; 787 had your own prompt in between, and has none.
{
  const note = '<system-reminder> The session "Shed" you started finished a turn.';
  const held = (n: number, mine: string | null, again: string) => {
    const rows: object[] = [
      { type: "user", message: { content: `Plan the porch lights ${n}` } },
      { type: "assistant", message: { content: [{ type: "tool_use", id: `toolu_w${n}`, name: "mcp__ccd_turn__wrap_up",
        input: { recap: "The plan is ready.", ask: "Should I order the porch lights tonight?", actions: [{ label: "Order them" }, { label: "Wait" }] } }] } },
      ...(mine ? [{ type: "user", message: { content: mine } }, said("Two strings, then.")] : []),
      { type: "user", message: { content: note } }, said(again),
    ];
    const tp = transcript(`t${n}.jsonl`, rows);
    ev(id(n), { ev: "UserPromptSubmit", prompt: `Plan the porch lights ${n}`, tp });
    ev(id(n), { ev: "PreToolUse", tool: "mcp__ccd_turn__wrap_up", x: { recap: "The plan is ready.", ask: "Should I order the porch lights tonight?", acts: [{ l: "Order them" }, { l: "Wait" }] }, tp });
    ev(id(n), { ev: "Stop", tp });
    if (mine) {
      ev(id(n), { ev: "UserPromptSubmit", prompt: mine, tp });
      ev(id(n), { ev: "Stop", tp });
    }
    ev(id(n), { ev: "UserPromptSubmit", prompt: note, tp });
    ev(id(n), { ev: "Stop", tp });
  };
  held(785, null, "Done with the list. Should I order the porch lights tonight: 1) yes, or 2) wait until Friday?");
  held(786, null, "Done with the list. Which bulbs should I order, warm or cool?");
  held(787, "Make it two strings", "Done with the list. Should I order the porch lights tonight: 1) yes, or 2) wait until Friday?");
}
// 147: its next-step box asks, its closing ends on a longer question, and the app's note
// repeats the closing's. After a restart it still asks: the box's question isn't lost.
{
  const closing = "The draft is ready. Should I post it now, or do you want to read it first?";
  const tp = transcript("t147.jsonl", [
    { type: "user", message: { content: "Draft the release note 147" } },
    { type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_w147", name: "mcp__ccd_turn__wrap_up",
      input: { recap: "The note is drafted.", ask: "Should I post it?", actions: [{ label: "Post it" }, { label: "I'll read it" }] } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_w147", content: "ok" }] } },
    said(closing),
  ]);
  wrap(147, "Should I post it?", [{ l: "Post it" }, { l: "I'll read it" }], { tp });
  const at = Date.now();
  writeFileSync(join(appDir, `local_${id(147)}.json`), JSON.stringify({
    sessionId: `local_${id(147)}`, cliSessionId: id(147), title: "Release note 147", originCwd: "/tmp/demo", createdAt: at - 60_000, lastActivityAt: at,
    lastTurnEdgeAt: at, lastAssistantUuid: "u-last",
    postTurnSummary: { status_category: "blocked", needs_action: closing, summarizes_uuid: "u-last" },
  }));
}

// Never read the real desktop app's sessions or transcripts in a test.
// 148. The app's file says the model, its effort and that ultracode is on; they reach the
// card, and change when the file does. 149: a session in a terminal has no such file, so its
// model is the one of its last reply (an error line's "<synthetic>" is no model).
const appFile148 = (effort: string, ultracode: boolean) => writeFileSync(join(appDir, `local_${id(148)}.json`), JSON.stringify({
  sessionId: `local_${id(148)}`, cliSessionId: id(148), title: "Sketch the garden plan", originCwd: "/tmp/demo",
  createdAt: Date.now() - 120_000, lastActivityAt: Date.now() - 60_000, model: "claude-opus-5-5", effort, sessionSettings: { ultracode },
}));
appFile148("xhigh", true);
ev(id(148), { ev: "UserPromptSubmit", prompt: "Sketch the garden plan", t: Date.now() - 120_000 });
ev(id(148), { ev: "Stop", t: Date.now() - 60_000 });
{
  const tp = transcript("t149.jsonl", [{ type: "assistant", message: { model: "claude-sonnet-5-5", content: [{ type: "text", text: "Looking at the beds." }] } },
    { type: "assistant", message: { model: "<synthetic>", content: [{ type: "text", text: "The list of plants is sorted." }] } }]);
  ev(id(149), { ev: "UserPromptSubmit", prompt: "Sort the plant list", tp, t: Date.now() - 90_000 });
  ev(id(149), { ev: "Stop", tp, t: Date.now() - 80_000 });
}
// 203. Fast mode, from the reply itself (usage.speed), in the app or a terminal: 203's last
// reply ran fast (a line with no speed after it says nothing either way); 204 went back to
// standard. 149's replies don't say, so it shows none.
for (const [n, speeds] of [[203, ["standard", "fast", undefined]], [204, ["fast", "standard"]]] as const) {
  const tp = transcript(`t${n}.jsonl`, speeds.map((speed, i) => ({ type: "assistant",
    message: { model: "claude-opus-5-5", ...(speed ? { usage: { speed } } : {}), content: [{ type: "text", text: `Step ${i + 1} of the rename.` }] } })));
  ev(id(n), { ev: "UserPromptSubmit", prompt: "Rename the helpers", tp, t: Date.now() - 70_000 });
  ev(id(n), { ev: "Stop", tp, t: Date.now() - 65_000 });
}

// 190–202. The model that advises a session while one is turned on, from its transcript: the
// row turning it on or off (an advisor_tool attachment) or a call to it (a server tool, no hook
// event) and its answer; the latest of these decides. advisorModel on every assistant row alone
// means nothing. 190 has only that, a subagent's call and declaration, a tool result that quotes
// a call and a request's list of tools that names the advisor; 191 asked the advisor, its model
// from the call's row and then from the answer's usage; 192, 193, 194 and 196 have a call row;
// 195 asked earlier, then its call scrolls out of the tail and its transcript goes before a
// restart. 197 turned it on and never asked it; 198 turned it on, then off; 199 turned Opus on,
// then a Fable advisor answered; 200 turned it on more than 8 MB before its transcript's end,
// with a line longer than a read between; 201's transcript is written anew, shorter; 202 turns
// it off while the server runs. Claude Code writes a call's row when its answer arrives, so none
// of them is ever "asking".
const SECRET_ADVICE = "compare the cart totals before the retry-QK83";
const advCall = (cid: string, model = "claude-fable-5-2") => ({ type: "assistant", advisorModel: model,
  message: { content: [{ type: "server_tool_use", id: cid, name: "advisor", input: { note: SECRET_ADVICE } }] } });
const advAnswer = (cid: string, model?: string) => ({ type: "assistant", advisorModel: "claude-fable-5-2",
  message: { content: [{ type: "advisor_tool_result", tool_use_id: cid, content: SECRET_ADVICE }], ...(model ? { usage: { iterations: [{ type: "message" }, { type: "advisor_message", model }] } } : {}) } });
const advised = (text: string) => ({ type: "assistant", advisorModel: "claude-fable-5-2", message: { content: [{ type: "text", text }] } });
const stopped = { type: "user", message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } };
const tpAdv = (n: number, rows: object[]) => transcript(`t${n}.jsonl`, rows);
// The row Claude Code writes when the advisor is turned on (/advisor, or at a session's start), or off.
const declare = (model = "claude-fable-5-2", on = true) => ({ type: "attachment", isSidechain: false,
  attachment: { type: "advisor_tool", available: on, model, toolChange: on ? "add" : "remove" } });
const filler = (n: number, len: number) => advised(`Row ${n} ${"y".repeat(len)}`);
{
  const tp = tpAdv(190, [advised("Looking at the list."), { ...advCall("srvtoolu_side190"), isSidechain: true }, { ...declare(), isSidechain: true },
    { type: "api-request-shape", shape: { tools: [{ name: "Read" }, { name: "advisor", type: "advisor_20260301", model: "claude-opus-5-5", defer_loading: true }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_190", content: '{"type":"server_tool_use","id":"srvtoolu_q190","name":"advisor","input":{}}' }] } },
    advised("The list is sorted.")]);
  ev(id(190), { ev: "UserPromptSubmit", prompt: "Sort the seed list", tp });
  ev(id(190), { ev: "Stop", tp });
}
for (const [n, rows] of [[191, [advised("Reading the tests."), advCall("srvtoolu_191", "claude-opus-5-5")]], [192, [advCall("srvtoolu_192")]],
  [193, [advCall("srvtoolu_193"), stopped]], [194, [advCall("srvtoolu_194")]], [196, [advCall("srvtoolu_196")]]] as const) {
  ev(id(n), { ev: "UserPromptSubmit", prompt: `Plan the beds ${n}`, tp: tpAdv(n, rows as unknown as object[]) });
}
const tp195 = tpAdv(195, [advCall("srvtoolu_195"), advAnswer("srvtoolu_195"), advised("The beds are planned.")]);
ev(id(195), { ev: "UserPromptSubmit", prompt: "Plan the beds", tp: tp195 });
ev(id(195), { ev: "Stop", tp: tp195 });
for (const [n, rows] of [[197, [advised("Reading the beds."), declare(), advised("The beds are read.")]],
  [198, [declare(), advised("Reading the beds."), declare("claude-fable-5-2", false), advised("The beds are read.")]],
  [199, [declare("claude-opus-5-5"), advised("Reading the beds."), advCall("srvtoolu_199", "claude-opus-5-5"), advAnswer("srvtoolu_199", "claude-fable-5-2")]],
  [201, [declare(), ...Array.from({ length: 40 }, (_, i) => filler(i, 2000))]],
  [202, [declare(), advised("Reading the beds.")]]] as const) {
  const tp = tpAdv(n, rows as unknown as object[]);
  ev(id(n), { ev: "UserPromptSubmit", prompt: `Plan the beds ${n}`, tp });
  ev(id(n), { ev: "Stop", tp });
}
// 200: the row turning it on, then a line of 5 MB (longer than one read), then about 10 MB of
// lines of uneven lengths.
const tp200 = join(dir, "t200.jsonl");
const declared200 = JSON.stringify(declare());
writeFileSync(tp200, [advised("Reading the beds."), declare(), filler(-1, 5 << 20)].map((r) => JSON.stringify(r)).join("\n") + "\n" +
  Array.from({ length: 4000 }, (_, i) => JSON.stringify(filler(i, 300 + ((i * 7919) % 4700)))).join("\n") + "\n");
ev(id(200), { ev: "UserPromptSubmit", prompt: "Plan the beds 200", tp: tp200 });
ev(id(200), { ev: "Stop", tp: tp200 });

const bad = mkdtempSync(join(tmpdir(), "csm-test-bad-")); // a folder with a broken database

// 500–507. Cloud sessions, from a made-up copy of the Claude app's web cache (test/cloud-cache.ts).
// The main server has the cache but not the switch, so it reads nothing (500); a server of its own
// at the end turns it on (501–507). Tests never read the real cache.
const web = mkdtempSync(join(tmpdir(), "csm-test-web-"));
const archived = {
  id: "session_01ArchivedRenameFlags0", title: "Rename the old flags", environment_kind: "anthropic_cloud", session_status: "archived",
  status_bucket: "completed", created_at: new Date(Date.now() - 50 * 60_000).toISOString(), updated_at: new Date(Date.now() - 45 * 60_000).toISOString(),
  tags: [], session_context: { model: "claude-opus-5-5", sources: [], outcomes: [] },
};
// 508. Blocked, but last updated two days ago (the Claude app was closed): it still shows, but no longer needs you.
const staleAsk = {
  id: "session_01StaleBlockedQuestion", title: "Choose the cache size", environment_kind: "anthropic_cloud", session_status: "idle",
  status_bucket: "blocked", post_turn_summary: { status_category: "need_input" }, created_at: new Date(Date.now() - 50 * 3600_000).toISOString(),
  updated_at: new Date(Date.now() - 48 * 3600_000).toISOString(), tags: [], session_context: { model: "claude-opus-5-5", sources: [], outcomes: [] },
};
const webNow = Date.now();
const cloudExtra = [archived, staleAsk];
const cacheFile = writeCache(web, madeUpCache(webNow, cloudExtra));
// What the server prints, as the app's server.log would hold it; its errors still show here.
let serverOutput = "";
const keep = async (stream: ReadableStream<Uint8Array>, echo: boolean) => {
  const text = new TextDecoder();
  for await (const chunk of stream) {
    serverOutput += text.decode(chunk, { stream: true });
    if (echo) process.stderr.write(chunk);
  }
};
const start = (d = dir, extra: Record<string, string> = {}) => {
  const p = Bun.spawn(["bun", join(import.meta.dir, "..", "server.ts")], {
    env: {
      ...process.env, CSM_PORT: String(PORT), CSM_DIR: d,
      // Cloud sessions off unless a test turns them on, and never the real cache.
      // Tokens for Insights off unless a test turns them on, and then only from a made-up projects folder.
      CSM_CLOUD: "", CSM_CLAUDE_WEB: web, CSM_TOKENS: "", ...extra, CSM_ANSWER_GIVE_UP_MS: "3000", CSM_ANSWER_ARRIVE_MS: "15000",
      // A permission's timers, shortened: held 1.5 s a round, its mod gone after 3 s of silence, dropped
      // when its session shows no wait in 3 s, a decision no mod picked up fails after 2 s, and
      // one handed over whose session still waits fails after 3 s.
      CSM_PERMIT_HOLD_MS: "1500", CSM_PERMIT_HEARD_MS: "3000", CSM_PERMIT_SHOW_MS: "3000", CSM_PERMIT_GIVE_UP_MS: "2000",
      CSM_APP_SESSIONS: join(d, "app"), CSM_PROJECTS: join(d, "no-projects"),
      // What the app passes: the hash of the key it puts in its page. The plugin's key the server writes itself.
      CSM_PAGE_KEY_SHA256: demoKeyHash(TEST_PAGE_KEY),
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  void keep(p.stdout, false).catch(() => {});
  void keep(p.stderr, true).catch(() => {});
  return p;
};
let server = start();

// Forgets where reading the log stopped, with the server stopped: the next start reads the log's
// tail again over sessions.db. serverOutput from `from` on says how that start read it.
function forgetPosition(d: string) {
  const db = new Database(join(d, "sessions.db"));
  db.exec("PRAGMA busy_timeout = 5000");
  db.query("DELETE FROM meta WHERE key = 'log_pos'").run();
  db.close();
  rmSync(join(d, "events.pos.json"), { force: true });
}
const readTail = (from: number) => serverOutput.slice(from).includes("the log read from its last part");

async function history(q = ""): Promise<any> {
  return (await fetch(`http://127.0.0.1:${PORT}/api/history?limit=200&q=${encodeURIComponent(q)}`)).json();
}

let snap: any = null; // the whole last answer, for its counts
async function state(): Promise<any[]> {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/state`);
      if (r.ok) return (snap = await r.json()).sessions;
    } catch {}
    await Bun.sleep(150);
  }
  throw new Error("server did not start");
}

let failed = 0;
function check(name: string, ok: boolean, got?: unknown) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  → ${JSON.stringify(got)}`}`);
  if (!ok) failed++;
}
const find = (list: any[], n: number) => list.find((s) => s.sid === id(n));

try {
  let s = await state();
  check("1 late PostToolUse after Stop stays done", find(s, 1)?.status === "done", find(s, 1));
  check("500 cloud sessions off: a cache there, but no cloud cards and nothing read", !s.some((x: any) => x.kind === "cloud" || String(x.sid).startsWith("cloud:")) &&
    !serverOutput.includes("cloud sessions"), s.filter((x: any) => x.kind === "cloud"));
  {
    const a = find(s, 148), b = find(s, 149);
    check("148 the app file's model, effort and ultracode reach the card", a?.model === "claude-opus-5-5" && a?.effort === "xhigh" && a?.ultra === true, a);
    check("149 a terminal session's model is its last reply's, with no effort or ultracode", b?.model === "claude-sonnet-5-5" && !b?.effort && !b?.ultra && !b?.fast, b);
    check("203 a last reply that ran in fast mode marks the card fast", find(s, 203)?.fast === true, find(s, 203));
    check("204 a reply back at standard speed takes the mark off", find(s, 204) && !find(s, 204).fast, find(s, 204));
    // The file changes: effort to medium, ultracode off. A new session makes the server look soon.
    appFile148("medium", false);
    ev(id(150), { ev: "SessionStart", t: Date.now() });
    let c: any;
    for (let i = 0; i < 30; i++) {
      c = find(await state(), 148);
      if (c?.effort === "medium") break;
      await Bun.sleep(200);
    }
    check("148 a change in the app's file changes the card's effort and ultracode", c?.effort === "medium" && !c?.ultra && c?.model === "claude-opus-5-5", c);
  }
  check("50 an idle session compacted by the app stays done", find(s, 50)?.status === "done" && find(s, 50)?.tool == null, find(s, 50));
  check("51 a compaction mid-turn shows as working", find(s, 51)?.status === "working" && find(s, 51)?.tool === "Compact", find(s, 51));
  check("usage: the week's share and reset, from the status line", snap.usage?.week?.pct === 42.6 && snap.usage.week.resets > Date.now(), snap.usage);
  check("usage: a window past its reset is dropped", snap.usage?.five === null, snap.usage);
  const samples = snap.usage?.week?.samples ?? [];
  check("usage: this week's readings, not last week's, with the latest one", samples.length === 2 && samples[0][1] === 30 && samples[1][1] === 42.6, samples);
  // A new reading adds a line; the same share again doesn't.
  writeFileSync(join(dir, "usage.json"), JSON.stringify({ at: Date.now() / 1000, week: { used_percentage: 45, resets_at: weekResets / 1000 }, five_hour: null }));
  check("2 subagents leave status working", find(s, 2)?.status === "working", find(s, 2));
  check("2 only the agent without SubagentStop counts", find(s, 2)?.agentCount === 1, find(s, 2)?.agents);
  check("85 an agent that works again after its SubagentStop keeps the session working", find(s, 85)?.status === "working" && find(s, 85)?.background === true && find(s, 85)?.agentCount === 1, find(s, 85));
  const s9 = find(s, 9);
  check("9 workflow keeps a finished session busy", s9?.status === "working" && s9?.background === true, s9);
  check("9 workflow named after its script file", s9?.workflows?.[0]?.name === "w9-test", s9?.workflows);
  check("9 workflow phase and agent label", s9?.workflows?.[0]?.phase === "Design" && s9?.agents?.[0]?.label === "design:x · high", s9?.agents);
  check("9 agent tokens from its transcript", s9?.agents?.[0]?.tokens === 120510, s9?.agents?.[0]?.tokens);
  const s0 = find(s, 0);
  check("0 background agent keeps the session busy", s0?.status === "working" && s0?.agents?.[0]?.label === "Review files", s0);
  check("2 detail stays the main agent's", find(s, 2)?.detail === "Review files", find(s, 2)?.detail);
  check("3 question waits on you", find(s, 3)?.status === "waiting" && find(s, 3)?.wait === "Which one do you prefer?", find(s, 3));
  check("4 permission waits on you", find(s, 4)?.status === "waiting" && find(s, 4)?.waitKind === "permission", find(s, 4));
  check("5 the app's next-step question makes it ask you", find(s, 5)?.status === "asks" && find(s, 5)?.ask === "Should I publish it?" && find(s, 5)?.recap === "Plan is ready.", find(s, 5));
  check("11 a closing question asks you", find(s, 11)?.status === "asks" && find(s, 11)?.ask === "¿Lo publico en el blog?", find(s, 11));
  check("12 a question mid-text is not the ending: done", find(s, 12)?.status === "done", find(s, 12));
  check("13 an API error is an error", find(s, 13)?.status === "error" && find(s, 13)?.error === "You've hit your session limit", find(s, 13));
  const s77 = find(s, 77);
  check("77 a command left running in the background keeps the session working", s77?.status === "working" && s77?.background === true && s77?.commandCount === 1 && s77?.commands?.[0]?.detail === "Compare the frames one by one", s77);
  check("78 once Claude Code says the command ended, it's done", find(s, 78)?.status === "done" && find(s, 78)?.commandCount === 0, find(s, 78));
  check("79 a command it stopped doesn't count", find(s, 79)?.status === "done", find(s, 79));
  check("80 a command started over two hours ago doesn't count", find(s, 80)?.status === "done", find(s, 80));
  appendFileSync(tp77, JSON.stringify(notice(77)) + "\n"); // its notice arrives; checked after the wait below
  check("asks and errors come right after waiting", s.findIndex((x) => x.status === "asks") < s.findIndex((x) => x.status === "working"), s.map((x) => x.status));
  check("5 plan fully checked off", find(s, 5)?.plan?.done === 2, find(s, 5)?.plan);
  check("6 dead process is closed", !find(s, 6) || find(s, 6).status === "ended", find(s, 6));
  check("8 events after a broken line still count", find(s, 8)?.status === "working", find(s, 8));
  check("waiting sessions come first", s[0]?.status === "waiting", s.map((x) => x.status));
  check("18 an old question is still a question", find(s, 18)?.status === "asks", find(s, 18));
  check("18 but it no longer needs you", find(s, 18)?.needsYou === false && find(s, 11)?.needsYou === true, [find(s, 18), find(s, 11)?.needsYou]);
  // Scheduled tasks
  const task = (tid: string) => snap.tasks?.find((x: any) => x.id === tid);
  const digest = task("t-digest");
  const next = digest && new Date(digest.next);
  check("tasks are read from the app's file, one-time ones too", snap.tasks?.length === 11, snap.tasks?.map((x: any) => x.id));
  const q = task("t-queued"), st = task("t-stuck");
  check("37 held up by a run that's busy and moving, it just waits: it doesn't need you", q?.blocked?.queued === true && q?.blocked?.run?.sid === id(37) && q?.rank === 1, q?.blocked);
  check("38 held up by a run with no activity since yesterday, it needs you", st?.blocked?.queued === false && st?.blocked?.run?.sid === id(38) && st?.rank === 0, st?.blocked);
  const blk = task("t-blocked");
  check("34 a task the app keeps skipping is blocked, not missed, with the run that holds it up",
    blk?.blocked?.reason === "per_task_limit" && blk?.blocked?.tries === 3 && blk?.blocked?.run?.sid === id(34) && blk?.missed === null && blk?.rank === 0, blk);
  check("35 a task that started after a skip isn't blocked", task("t-unblocked")?.blocked === null, task("t-unblocked")?.blocked);
  check("36 once the app stops trying, it isn't blocked anymore", task("t-stale")?.blocked === null, task("t-stale")?.blocked);
  check("34 blocked since the first skip after its last run", blk?.blocked?.since === dueAt + 53_000, blk?.blocked?.since);
  check("a task's schedule in words", digest?.schedule === "Weekdays at 9:30 AM", digest?.schedule);
  check("its next run is the next weekday at 9:30", Boolean(next && digest.next > Date.now() && next.getHours() === 9 && next.getMinutes() === 30 && next.getDay() >= 1 && next.getDay() <= 5), digest?.next);
  check("19 its last run is linked, asks you, and nothing was missed", digest?.lastRun?.sid === id(19) && digest?.lastRun?.status === "asks" && digest?.missed === null, digest);
  check("a task carries its model ID, and a field of another shape is dropped",
    task("t-digest")?.model === "claude-sonnet-5-5" && task("t-paused")?.model === "" && task("t-hourly")?.model === "", [task("t-digest")?.model, task("t-paused")?.model]);
  check("19 the run knows its task", find(s, 19)?.task === "t-digest" && find(s, 19)?.taskName === "Weekday digest", find(s, 19));
  check("what needs you comes first: a task whose last run asks you, and one that can't run",
    ["t-digest", "t-blocked", "t-stuck"].every((id) => snap.tasks?.slice(0, 3).some((x: any) => x.id === id)), snap.tasks?.map((x: any) => x.id));
  check("a paused task has no next run and comes after the ones that run", task("t-paused")?.enabled === false && task("t-paused")?.next === null && snap.tasks?.at(-3)?.id === "t-paused", snap.tasks?.map((x: any) => x.id));
  const on = task("t-once-on");
  check("a one-time task that ran is done even if the app left it on", on?.ran === true && on?.next === null && on?.missed === null, on);
  const noon = task("noon-check-2");
  check("a one-time task runs once, at its time", noon?.once != null && noon?.next === noon?.once && /^Once, /.test(noon?.schedule ?? "") && !noon?.ran && noon?.missed === null, noon);
  const ran = task("t-once-ran");
  check("a one-time task that ran is done, not paused or missed, and comes last", ran?.ran === true && ran?.next === null && ran?.missed === null && snap.tasks?.at(-1)?.id === "t-once-ran", ran);
  check("a run that didn't happen counts as missed", typeof task("t-hourly")?.missed === "number" && task("t-hourly")?.lastRun === null, task("t-hourly"));
  check("20 an agent's permission, once its tool ran, no longer needs you", find(s, 20)?.status !== "waiting" && find(s, 20)?.needsYou === false, find(s, 20));
  check("21 an agent's unanswered permission needs you, whatever other agents do", find(s, 21)?.status === "waiting" && find(s, 21)?.needsYou === true, find(s, 21));
  check("22 a finished plan is dropped when the next request comes", find(s, 22)?.status === "working" && find(s, 22)?.plan === null, find(s, 22)?.plan);
  check("700 a step left for later keeps its place", JSON.stringify(find(s, 700)?.plan) === JSON.stringify({ done: 1, total: 4, current: "Sweep the floor", index: 3, steps: "cpip" }), find(s, 700)?.plan);
  check("701 going back to an earlier step keeps the later one done", JSON.stringify(find(s, 701)?.plan) === JSON.stringify({ done: 2, total: 4, current: "Fix the shelf", index: 2, steps: "cicp" }), find(s, 701)?.plan);
  // What needs you: one list the header, the Dock and the menu bar count.
  const att: any[] = snap.attention ?? [];
  check("the needs count is the length of what needs you", snap.needs === att.length && snap.needs > 0, [snap.needs, att.length]);
  check("every session that needs you is in it once, by its ID",
    s.filter((x) => x.needsYou).every((x) => att.filter((a) => a.sid === x.sid).length === 1) && att.filter((a) => a.sid).length === s.filter((x) => x.needsYou).length,
    att.map((a) => [a.kind, a.sid]));
  const ab = att.find((a) => a.id === "t-blocked");
  check("34 a task that can't run is in it as blocked, with the run that holds it up",
    ab?.kind === "blocked" && /^Didn.t run /.test(ab?.words ?? "") && ab?.run === id(34) && !ab?.sid, ab);
  check("37 a task that only waits its turn isn't in it", !att.some((a) => a.id === "t-queued"), att.map((a) => a.id));
  const rank = { session: 0, blocked: 1, error: 2 } as Record<string, number>;
  check("in order: sessions waiting or asking, then blocked tasks, then errors",
    att.every((a, i) => i === 0 || rank[att[i - 1].kind] <= rank[a.kind]) && att.some((a) => a.kind === "error"), att.map((a) => a.kind));
  check("86 an archived session isn't on the main view", !find(s, 86), find(s, 86));

  // Answering from the card. The mod is there for 130 and 136 (the helper), and for 131 and 132
  // (one ask each by hand; 132's goes away at once).
  // Who calls: the window (the page key, for sending an answer and deciding), the plugin (its key
  // and a nonce, for asking for an answer and holding a permission), or a stranger with only the header.
  type Who = "auto" | "none" | "csm" | "page" | "wrong-page" | "plugin" | "wrong-plugin";
  const pluginRoute = (kind: string, path: string) => kind === "answer" ? path.endsWith("/next") : !path.endsWith("/decide");
  const call = async (kind: "answer" | "permission", path: string, init: RequestInit = {}, who: Who = "auto"): Promise<Response & { proven?: boolean }> => {
    if (who === "auto") who = pluginRoute(kind, path) ? "plugin" : "page";
    const nonce = makeNonce();
    const key = who === "plugin" || who === "wrong-plugin" ? await readPluginKey(dir) : ""; // wrong-plugin: a proof made with another key
    const headers: Record<string, string> =
      who === "none" ? {} : who === "csm" ? { "x-csm": "1" } : who === "page" ? pageHeaders(TEST_PAGE_KEY) :
      who === "wrong-page" ? pageHeaders("0".repeat(64)) :
      { "x-csm": "1", "x-csm-plugin": pluginProofOf(who === "plugin" ? key : "f".repeat(64), nonce), "x-csm-nonce": nonce };
    const res: Response & { proven?: boolean } = await fetch(`http://127.0.0.1:${PORT}/api/${kind}/${path}`, { ...init, headers });
    res.proven = res.headers.get("x-csm-proof") === proofOf(key, nonce);
    return res;
  };
  const api = (path: string, init: RequestInit = {}, who: Who | boolean = "auto") => call("answer", path, init, who === true ? "auto" : who === false ? "csm" : who);
  const send = (n: number, i: number, who: Who = "auto") => api(id(n), { method: "POST", body: JSON.stringify({ i }) }, who);
  const mod = playMod({ port: PORT, log, dir, sids: [id(130), id(136)] });
  const sayMod = playMod({ port: PORT, log, dir, sids: [id(160)] });
  const say = (n: number, text: string) => api(id(n), { method: "POST", body: JSON.stringify({ text }) });
  for (const n of [161, 162, 163, 164]) api(`${id(n)}/next`).catch(() => {});
  const ask131 = api(`${id(131)}/next`);
  api(`${id(137)}/next`).catch(() => {});
  api(`${id(138)}/next`).catch(() => {});
  const got: Record<number, number> = {}; // what the mod's ask got, by session
  // 132, 143 and 144 ask once and go away: their mod was there, and isn't asking at the click.
  const gone = new AbortController();
  for (const n of [132, 143, 144, 166]) api(`${id(n)}/next`, { signal: gone.signal }).catch(() => {});
  await Bun.sleep(300);
  gone.abort();
  s = await state();
  check("785 a turn you didn't start that asks the same again keeps the earlier buttons",
    find(s, 785)?.status === "asks" && JSON.stringify(find(s, 785)?.answers) === JSON.stringify([{ label: "Order them" }, { label: "Wait" }]), find(s, 785));
  check("785 and its title is still your prompt, not the note", find(s, 785)?.title === "Plan the porch lights 785", find(s, 785)?.title);
  check("786 one that asks something else has none", find(s, 786)?.status === "asks" && !find(s, 786)?.answers, find(s, 786));
  check("787 after your own prompt, none", find(s, 787)?.status === "asks" && !find(s, 787)?.answers, find(s, 787));
  const a130 = find(s, 130);
  check("130 the card gets the question's buttons, and the mod is there", a130?.status === "asks" && a130?.answers?.length === 2 &&
    a130.answers[0].label === "Yes, post it" && !a130.answers[0].app && a130.canAnswer === true && !a130.reply, a130);
  check("133 with no mod asking, it can't send", find(s, 133)?.canAnswer === false && find(s, 133)?.answers?.length === 2, find(s, 133));
  check("134 an app action carries its name and the app's words", find(s, 134)?.answers?.[0]?.app === "commit" && find(s, 134)?.answers?.[0]?.label === "Commit" && !find(s, 134)?.answers?.[1]?.app, find(s, 134)?.answers);
  check("answer: with no mod asking, 409 (the page opens the session)", (await send(133, 0)).status === 409);
  check("answer: an app action, a button it didn't offer and a session that doesn't ask are refused",
    (await send(134, 0)).status === 404 && (await send(130, 5)).status === 404 && (await send(1, 0)).status === 404);
  check("answer: without the header, refused", (await send(130, 0, "none")).status === 403 && (await api(`${id(130)}/next`, {}, "none")).status === 403);
  // The keys. x-csm: 1 alone is no longer enough on any of the four routes; the window's key and the
  // plugin's key each work on their own routes only.
  {
    const pid = id(130), body = JSON.stringify({ i: 0 });
    const hold = JSON.stringify({ id: "pk", tool: "Bash", what: "x" }), dec = JSON.stringify({ id: "pk", allow: true });
    const four = async (who: Who) => (await Promise.all([
      call("answer", pid, { method: "POST", body }, who), call("answer", `${pid}/next`, {}, who),
      call("permission", pid, { method: "POST", body: hold }, who), call("permission", `${pid}/decide`, { method: "POST", body: dec }, who),
    ])).map((r) => r.status);
    check("keys: x-csm: 1 alone gets 403 on all four routes", (await four("csm")).every((c) => c === 403), await four("csm"));
    check("keys: with no header at all, 403 on all four routes", (await four("none")).every((c) => c === 403), await four("none"));
    check("keys: a wrong page key gets 403 on the page routes (send an answer, decide)", (await send(130, 0, "wrong-page")).status === 403 &&
      (await call("permission", `${pid}/decide`, { method: "POST", body: dec }, "wrong-page")).status === 403);
    check("keys: a wrong plugin key gets 403 on the plugin routes (ask for an answer, hold)", (await call("answer", `${pid}/next`, {}, "wrong-plugin")).status === 403 &&
      (await call("permission", pid, { method: "POST", body: hold }, "wrong-plugin")).status === 403);
    check("keys: the page key on a plugin route gets 403", (await call("answer", `${pid}/next`, {}, "page")).status === 403 &&
      (await call("permission", pid, { method: "POST", body: hold }, "page")).status === 403);
    check("keys: the plugin key on a page route gets 403", (await call("answer", pid, { method: "POST", body }, "plugin")).status === 403 &&
      (await call("permission", `${pid}/decide`, { method: "POST", body: dec }, "plugin")).status === 403);
    check("keys: a refused call carries no proof", !(await call("answer", `${pid}/next`, {}, "wrong-plugin")).headers.has("x-csm-proof"));
    // The proof: the plugin never sends the key. It sends HMAC-SHA256(key, "plugin:" + nonce), and the
    // reply carries HMAC-SHA256(key, "server:" + nonce), whatever its status.
    const key = await readPluginKey(dir);
    const hmac = (msg: string) => createHmac("sha256", key).update(msg).digest("hex");
    const nonce = "T3stN0nce" + "a1B2c3D4";
    const hdr = (n: string | null, plugin: string) => ({ "x-csm": "1", "x-csm-plugin": plugin, ...(n ? { "x-csm-nonce": n } : {}) });
    const at = (route: string, headers: Record<string, string>, method = "GET") => fetch(`http://127.0.0.1:${PORT}/api/${route}`, { method, headers });
    const r = await at("answer/not-a-session/next", hdr(nonce, hmac("plugin:" + nonce)));
    check("keys: a reply's x-csm-proof is HMAC-SHA256(plugin key, \"server:\" + nonce), even on a 404", r.status === 404 &&
      r.headers.get("x-csm-proof") === hmac("server:" + nonce), [r.status, r.headers.get("x-csm-proof")]);
    check("keys: and that proof isn't the plugin's own (a reply can't just echo the request) nor the nonce's bare HMAC",
      r.headers.get("x-csm-proof") !== hmac("plugin:" + nonce) && r.headers.get("x-csm-proof") !== hmac(nonce));
    const r2 = await at(`permission/${pid}`, hdr(nonce, hmac("plugin:" + nonce)));
    check("keys: and on a 405 from the permission route", r2.status === 405 && r2.headers.get("x-csm-proof") === hmac("server:" + nonce), r2.status);
    check("keys: the raw key in x-csm-plugin gets 403, on both plugin routes", (await at("answer/not-a-session/next", hdr(nonce, key))).status === 403 &&
      (await at(`permission/${pid}`, hdr(nonce, key), "POST")).status === 403);
    check("keys: a proof made for another nonce gets 403, on both plugin routes", (await at("answer/not-a-session/next", hdr(nonce, hmac("plugin:" + nonce + "x")))).status === 403 &&
      (await at(`permission/${pid}`, hdr(nonce, hmac("plugin:" + makeNonce())), "POST")).status === 403);
    check("keys: a proof with the server's prefix, or none, gets 403", (await at("answer/not-a-session/next", hdr(nonce, hmac("server:" + nonce)))).status === 403 &&
      (await at("answer/not-a-session/next", hdr(nonce, hmac(nonce)))).status === 403);
    check("keys: a right proof with no nonce, or a bad one, gets 403 with no proof", (await at("answer/not-a-session/next", hdr(null, hmac("plugin:" + nonce)))).status === 403 &&
      (await at("answer/not-a-session/next", hdr("short", hmac("plugin:short")))).status === 403 && !(await at("answer/not-a-session/next", hdr("short", hmac("plugin:short")))).headers.has("x-csm-proof"));
    check("keys: a refused call has no proof, even with a good nonce", !(await at("answer/not-a-session/next", hdr(nonce, key))).headers.has("x-csm-proof"));
    check("keys: the proof of one nonce isn't the proof of another", proofOf(key, nonce) !== proofOf(key, nonce + "x"));
    check("keys: the key the plugin reads is 64 hex characters", /^[0-9a-f]{64}$/.test(key), key.length);
    const mode = (f: string) => (statSync(f).mode & 0o777).toString(8);
    check("keys: plugin.key is mode 0600 and the data folder 0700", mode(join(dir, "plugin.key")) === "600" && mode(dir) === "700", [mode(join(dir, "plugin.key")), mode(dir)]);
    check("keys: plugin.key is 64 hex characters and a newline, nothing else", /^[0-9a-f]{64}\n$/.test(readFileSync(join(dir, "plugin.key"), "utf8")));
    check("keys: neither key is in the state the page gets", !JSON.stringify(snap).includes(key) && !JSON.stringify(snap).includes(TEST_PAGE_KEY));
    // An ask's ID always asks the same thing: the same ID with another command is refused, so
    // the card can't show one command while Allow goes to another.
    {
      const sid = "00000000-0000-4000-8000-000000000418";
      const holdAs = (what: string) => call("permission", sid, { method: "POST", body: JSON.stringify({ id: "same-id-1", tool: "Bash", what }) });
      const first = holdAs("ls");
      await Bun.sleep(150);
      const other = await holdAs("rm -rf ~/work");
      check("keys: an ask's ID can't be held again for another command", other.status === 409 && other.proven === true, other.status);
      await first.catch(() => {});
    }
  }
  check("answer: there's no taking one back", (await api(`${id(130)}/undo`, { method: "POST" })).status === 404);
  check("answer: 131, 132 and 136 sent", (await send(131, 0)).status === 204 && (await send(132, 1)).status === 204 && (await send(136, 0)).status === 204 &&
    (await send(137, 0)).status === 204 && (await send(138, 0)).status === 204);
  s = await state();
  check("132 with its mod not asking, the answer waits for it: you answered, so it doesn't need you", find(s, 132)?.reply?.state === "pending" && find(s, 132)?.reply?.text === "Not yet" &&
    find(s, 132)?.needsYou === false, find(s, 132));
  check("131 with its mod asking, the answer goes at once", find(s, 131)?.reply?.state === "sent", find(s, 131));
  check("answer: 143 and 144 sent", (await send(143, 0)).status === 204 && (await send(144, 0)).status === 204);

  // Your words, from the mic.
  check("canSay: a done session with its mod listening takes words, and a question too",
    find(s, 160)?.canSay === true && find(s, 161)?.canSay === true && find(s, 130)?.canSay === true, [find(s, 160)?.canSay, find(s, 161)?.canSay, find(s, 130)?.canSay]);
  check("canSay: not while it works, waits on a permission, ended, or with no mod",
    [162, 163, 164, 165].every((n) => find(s, n)?.canSay === false), [162, 163, 164, 165].map((n) => [find(s, n)?.status, find(s, n)?.canSay]));
  check("say: empty, blank or over 1,000 characters is refused (400)",
    (await say(161, "")).status === 400 && (await say(161, "  \n ")).status === 400 && (await say(161, "a".repeat(1001))).status === 400);
  check("say: 1,000 characters after the spaces are folded is fine",
    (await say(161, "  " + "a ".repeat(500))).status === 204 && find(await state(), 161)?.reply?.text.length === 999, find(await state(), 161)?.reply);
  check("say: refused while it works, waits on a permission, ended, or with no mod (409)",
    (await say(162, "Go on")).status === 409 && (await say(163, "Go on")).status === 409 && (await say(164, "Go on")).status === 409 && (await say(165, "Go on")).status === 409);
  check("say: an unknown session is 404, and the header is needed",
    (await say(9999, "Go on")).status === 404 && (await api(id(160), { method: "POST", body: JSON.stringify({ text: "Go on" }) }, "none")).status === 403);
  const since160 = find(await state(), 160)?.since;
  const sayAt = (n: number, since: number) => api(id(n), { method: "POST", body: JSON.stringify({ text: "Go on", since }) });
  check("say: words for an earlier turn (a different since) get 409 and send nothing", (await sayAt(160, since160 - 1)).status === 409 && !find(await state(), 160)?.reply, find(await state(), 160)?.reply);
  check("say: 160 and 166 sent, trimmed and folded", (await say(160, "  Yes,   plant the\n tomatoes first  ")).status === 204 && (await say(166, "Label them too")).status === 204);
  s = await state();
  check("166 with its mod not asking, the words wait for it, on its done card", find(s, 166)?.reply?.state === "pending" && find(s, 166)?.reply?.text === "Label them too" &&
    find(s, 166)?.reply?.said === true && find(s, 166)?.status === "done", find(s, 166));
  ev(id(166), { ev: "PreToolUse", tool: "Read", d: "/tmp/demo/labels.md", t: Date.now() });
  ev(id(143), { ev: "PreToolUse", tool: "Bash", d: "Check the build", t: Date.now() });
  ev(id(144), { ev: "Notification", nt: "permission_prompt", msg: "Claude needs your permission to use Bash", t: Date.now() });
  await Bun.sleep(400);
  for (const n of [143, 144, 166]) api(`${id(n)}/next`).then((r) => (got[n] = r.status)).catch(() => {}); // their mod asks again

  // Answer the question and approve the permission
  ev(id(3), { ev: "PostToolUse", tool: "AskUserQuestion", t: Date.now() });
  ev(id(4), { ev: "PostToolUse", tool: "Bash", t: Date.now() });
  // New prompt clears the old recap
  ev(id(5), { ev: "UserPromptSubmit", prompt: "Something else", t: Date.now() });
  ev(id(610), { ev: "SessionEnd", t: Date.now() }); // the app closes its process: its question stays
  // The workflow agent reports its result; the background agent stops
  appendFileSync(join(runDir, "journal.jsonl"), JSON.stringify({ type: "result", agentId: "aaa1", result: "ok" }) + "\n");
  ev(id(0), { ev: "SubagentStop", agent: "bbb2", tp: tp0, t: Date.now() });
  await Bun.sleep(1500);
  s = await state();
  check("3 answering resumes work", find(s, 3)?.status === "working", find(s, 3));
  check("4 approving resumes work", find(s, 4)?.status === "working", find(s, 4));

  check("5 new prompt clears recap and ask", find(s, 5)?.status === "working" && !find(s, 5)?.ask && !find(s, 5)?.recap, find(s, 5));
  check("610 a question the app still marks stays when the app closes the process, with no answering from the card",
    find(s, 610)?.status === "asks" && find(s, 610)?.needsYou === true && find(s, 610)?.ask === "Approve the new layout" && !find(s, 610)?.canSay && !find(s, 610)?.canAnswer && find(s, 610)?.paused === true, find(s, 610));

  // The interrupt check needs 8 s of quiet
  await Bun.sleep(10_000);
  s = await state();
  check("7 interrupt marks the session stopped", find(s, 7)?.status === "done" && find(s, 7)?.note === "You stopped it", find(s, 7));
  check("14 an API error with no Stop is caught once it goes quiet", find(s, 14)?.status === "error" && /API Error/.test(find(s, 14)?.error ?? ""), find(s, 14));
  check("9 journal result ends the agent, session back to done", find(s, 9)?.status === "done" && find(s, 9)?.agentCount === 0, find(s, 9));
  check("0 SubagentStop ends the agent, session back to done", find(s, 0)?.status === "done" && find(s, 0)?.agentCount === 0, find(s, 0));
  // The answers went out at the click; 132's, with no mod to take it, gave up 3 s later.
  const got131 = await ask131;
  check("131 the mod's ask gets the button's words", got131.status === 200 && (await got131.json()).text === "Yes, post it");
  check("131 sent: the card says so and doesn't need you", find(s, 131)?.reply?.state === "sent" && find(s, 131)?.needsYou === false, find(s, 131));
  check("132 an answer no mod took couldn't be sent: it needs you again", find(s, 132)?.reply?.state === "failed" && find(s, 132)?.needsYou === true &&
    snap.attention.some((x: any) => x.sid === id(132) && x.words === "Couldn't send your answer"), [find(s, 132), snap.attention.find((x: any) => x.sid === id(132))]);
  check("136 the mod submitted it and the session works on it", mod.answered.length === 1 && mod.answered[0].text === "Yes, post it" &&
    find(s, 136)?.status === "working" && find(s, 136)?.title === "Yes, post it" && !find(s, 136)?.answers && !find(s, 136)?.reply, [mod.answered, find(s, 136)]);
  mod.stop();
  check("160 the mod submitted your words, folded to one line, and the session works on them",
    sayMod.answered.length === 1 && sayMod.answered[0].text === "Yes, plant the tomatoes first" && find(s, 160)?.status === "working" && !find(s, 160)?.reply, [sayMod.answered, find(s, 160)]);
  sayMod.stop();
  check("166 a session that started working before your words went out never gets them",
    got[166] !== 200 && find(s, 166)?.status === "working" && !find(s, 166)?.reply, [got[166], find(s, 166)]);
  check("143 a session that started working before its answer went out never gets it, and its buttons go",
    got[143] !== 200 && find(s, 143)?.status === "working" && !find(s, 143)?.reply && !find(s, 143)?.answers, [got[143], find(s, 143)]);
  check("144 a session that asks for a permission before its answer went out never gets it",
    got[144] !== 200 && find(s, 144)?.status === "waiting" && !find(s, 144)?.reply, [got[144], find(s, 144)]);
  check("138 handed over, it's marked sent", find(s, 138)?.reply?.state === "sent", find(s, 138));
  // a new closing, before any prompt came
  ev(id(138), { ev: "PreToolUse", tool: "mcp__ccd_turn__wrap_up", x: { recap: "Posted.", ask: "Should I also tag it?", acts: [{ l: "Yes, tag it" }, { l: "No" }] } });
  ev(id(138), { ev: "Stop" });
  ev(id(131), { ev: "UserPromptSubmit", prompt: "Yes, post it", t: Date.now() }); // its prompt arrives
  await Bun.sleep(400);
  s = await state();
  check("138 a new closing removes the old reply and shows its own buttons", !find(s, 138)?.reply && find(s, 138)?.answers?.[0]?.label === "Yes, tag it" && find(s, 138)?.needsYou === true, find(s, 138));
  {
    const words = (n: number) => snap.attention?.find((a: any) => a.sid === id(n))?.words;
    check("740 sends you to a session the app hasn't started: it asks, naming it by the link's words",
      find(s, 740)?.status === "asks" && find(s, 740)?.needsYou === true && find(s, 740)?.ask === "open \u201CGarden beds\u201D and approve its plan" &&
      words(740) === find(s, 740)?.ask, [find(s, 740), words(740)]);
    check("742 the same with a session whose ID the app gave from the start: it asks, naming it by its title",
      find(s, 742)?.status === "asks" && find(s, 742)?.ask === "abre \u201CHuerto 743\u201D y elige la carpeta de salida", find(s, 742));
    check("746 closed by the app while its note asks: it still needs you", find(s, 746)?.needsYou === true, find(s, 746));
    check("744 the same, in Spanish, with the link a paragraph above", find(s, 744)?.status === "asks" &&
      find(s, 744)?.ask === "ve a \u201CCuaderno 745\u201D y aprueba el plan", find(s, 744));
  }
  // The Claude app starts 741: it gives it a Claude Code ID, and 741 gets its first prompt. 743 gets its own.
  heldFile(LOCAL741, "Garden beds, spring", id(741));
  ev(id(741), { ev: "UserPromptSubmit", prompt: "Approve the plan", t: Date.now() });
  ev(id(743), { ev: "UserPromptSubmit", prompt: "La carpeta de salida es la de siempre", t: Date.now() });
  ev(id(747), { ev: "UserPromptSubmit", prompt: "Approved", t: Date.now() });
  await Bun.sleep(6000); // 137's answer was handed over about 18 s ago and no prompt came
  s = await state();
  check("137 an answer handed over that never became a prompt fails, and it needs you again", find(s, 137)?.reply?.state === "failed" && find(s, 137)?.needsYou === true, find(s, 137));
  check("740 once the session it sent you to starts, it doesn't need you", find(s, 740)?.status === "done" && find(s, 740)?.needsYou === false, find(s, 740));
  check("742 the same, with the ID known from the start", find(s, 742)?.status === "done" && find(s, 742)?.needsYou === false, find(s, 742));
  check("746 closed, once the session it sent you to starts: it doesn't need you", find(s, 746)?.needsYou === false, find(s, 746));
  check("744 its session hasn't started: it still asks", find(s, 744)?.status === "asks" && find(s, 744)?.needsYou === true, find(s, 744));
  check("131 its prompt ends the question and the answer", find(s, 131)?.status === "working" && !find(s, 131)?.answers && !find(s, 131)?.reply, find(s, 131));
  check("77 the notice that its command ended brings it back to done", find(s, 77)?.status === "done" && find(s, 77)?.commandCount === 0, find(s, 77));
  // Checked after the long wait: the server also reads the usage every 5 s, in case a file event is missed.
  const kept = readFileSync(join(dir, "usage-history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  check("usage: a new share is kept as one more reading", snap.usage?.week?.samples?.at(-1)?.[1] === 45 && kept.at(-1).pct === 45 && kept.filter((r) => r.pct === 42.6).length === 1, kept);
  // A session that starts again hands over the last share it saw, hours old: lower than this week's.
  writeFileSync(join(dir, "usage.json"), JSON.stringify({ at: Date.now() / 1000, week: { used_percentage: 12, resets_at: weekResets / 1000 }, five_hour: null }));
  check("15 a request with no question mark asks you", find(s, 15)?.status === "asks" && /me falta saber/.test(find(s, 15)?.ask ?? ""), find(s, 15));
  check("52 a quiet turn whose transcript ended is done", find(s, 52)?.status === "done", find(s, 52));
  check("53 a question quoted in the closing message doesn't ask you", find(s, 53)?.status === "done", find(s, 53));
  check("54 when the app's note sends you to another session, this one doesn't need you", find(s, 54)?.status === "done" && find(s, 54)?.needsYou === false, find(s, 54));
  check("55 when the app's note names a related session in words, this one doesn't need you", find(s, 43)?.status === "done" && find(s, 43)?.needsYou === false, find(s, 43));
  check("56 an app note that only invites the next text is an open offer: done", find(s, 56)?.status === "done", find(s, 56));
  check("57 a question relayed from a linked session that got a message since is answered", find(s, 57)?.status === "done", find(s, 57));
  {
    const quiet = (n: number) => find(s, n)?.status === "done" && find(s, n)?.needsYou === false && !snap.attention?.some((a: any) => a.sid === id(n));
    check("720 a step handed to Shed, which works on it: not here", quiet(720), find(s, 720));
    check("720 its card shows the link's words", find(s, 720)?.ask === "Approve it in Shed once it shows the totals.", find(s, 720)?.ask);
    check("722 handed to Kiln by the app's note, and Kiln stopped without asking: back here", find(s, 722)?.status === "asks" && find(s, 722)?.needsYou === true, find(s, 722));
    check("724 handed to Loom, which asked you: done here", quiet(724) && find(s, 725)?.status === "asks", [find(s, 724), find(s, 725)]);
    check("726 names Tide but sent it nothing: it asks, with the link's words", find(s, 726)?.status === "asks" && find(s, 726)?.ask === "Check the tide chart in Tide and tell me if we sail.", find(s, 726));
    check("728 sent a message but asks its own question: it asks", find(s, 728)?.status === "asks", find(s, 728));
    check("729 handed to Wharf, which hasn't got the message yet: not here for now", quiet(729), find(s, 729));
    check("731 names a session only the Claude app knows: it asks, and reading its turn throws nothing",
      find(s, 731)?.status === "asks" && !/checkTurns failed/.test(serverOutput), find(s, 731));
    check("733 names Wharf, but its message went to Reef: it asks", find(s, 733)?.status === "asks" && find(s, 733)?.needsYou === true, find(s, 733));
    check("735 handed to Mast, which stopped without asking, then you wrote to it: done here", quiet(735), find(s, 735));
    const row = async (q: string, n: number) => (await history(q)).sessions.find((x: any) => x.sid === id(n));
    check("720 and 724 History's rows don't need you either", (await row("Bake sale 720", 720))?.needsYou === false && (await row("Weaving 724", 724))?.needsYou === false,
      [await row("Bake sale 720", 720), await row("Weaving 724", 724)]);
  }
  check("139 questions a side session it started will ask are that one's: done here", find(s, 139)?.status === "done", find(s, 139));
  check("141 the same words with no side session started yet still ask", find(s, 141)?.status === "asks", find(s, 141));
  check("145 a question its side session asks you itself shows only there", find(s, 145)?.status === "done" && find(s, 145)?.needsYou === false && find(s, 146)?.status === "asks", [find(s, 145), find(s, 146)]);
  check("142 a next-step box with no question is done, whatever the app's note asks", find(s, 142)?.status === "done", find(s, 142));
  check("59 one whose linked session got nothing since still asks", find(s, 59)?.status === "asks", find(s, 59));
  check("87 a question it passes on, which the other session shows itself, shows only there", find(s, 87)?.status === "done" && find(s, 87)?.needsYou === false && find(s, 88)?.status === "asks", [find(s, 87), find(s, 88)]);
  check("120 a passed-on pick that was answered in its session is done", find(s, 120)?.status === "done" && find(s, 120)?.needsYou === false, find(s, 120));
  check("89 the app's note on a closing that passes on another session's pick shows only there", find(s, 89)?.status === "done" && find(s, 89)?.needsYou === false, find(s, 89));
  check("61 an app note that says to answer in another session, named in words, is that session's", find(s, 61)?.status === "done", find(s, 61));
  check("62 an app note that asks for the OK, or for more changes, still asks", find(s, 62)?.status === "asks", find(s, 62));
  check("63 an app note that asks which option, or another, still asks", find(s, 63)?.status === "asks", find(s, 63));
  check("640 an app note that leaves the next step to whenever you like is an open offer: done", find(s, 640)?.status === "done", find(s, 640));
  check("641 the same in English: done", find(s, 641)?.status === "done", find(s, 641));
  check("642 an app note that leaves you a choice for whenever you like still asks", find(s, 642)?.status === "asks", find(s, 642));
  check("643 the same in English: still asks", find(s, 643)?.status === "asks", find(s, 643));
  check("644, 645 and 651 a reminder of what you put off is done, whatever the app's note says", [644, 645, 651].every((n) => find(s, n)?.status === "done" && find(s, n)?.needsYou === false),
    [644, 645, 651].map((n) => [find(s, n)?.status, find(s, n)?.ask]));
  check("646 to 650 an ok that says yes, a turn that did something, a question or a longer prompt still ask",
    [646, 647, 648, 649, 650].every((n) => find(s, n)?.status === "asks" && find(s, n)?.needsYou === true), [646, 647, 648, 649, 650].map((n) => [find(s, n)?.status, find(s, n)?.ask]));
  check("64 an app note that starts like a side session's title still asks here", find(s, 64)?.status === "asks", find(s, 64));
  check("66 its own question, beside a link to a session you answered, still asks", find(s, 66)?.status === "asks", find(s, 66));
  check("68 questions listed under a lead-in that relays them are answered there", find(s, 68)?.status === "done", find(s, 68));
  check("70 its own question after a relayed one still asks", find(s, 70)?.status === "asks", find(s, 70));
  check("16 a courtesy closing is done", find(s, 16)?.status === "done", find(s, 16));
  check("23 an open offer for more is done", find(s, 23)?.status === "done", find(s, 23));
  check("39 when the Claude app says the turn needs you, it asks you, in the app's words",
    find(s, 39)?.status === "asks" && find(s, 39)?.ask === "In Settings, turn on the shared folder for the two tasks" && find(s, 39)?.needsYou === true, find(s, 39));
  check("40 a summary of an earlier turn doesn't count", find(s, 40)?.status === "done", find(s, 40));
  check("41 a completed turn stays done", find(s, 41)?.status === "done", find(s, 41));
  check("42 a request without a question mark the app read as done is done", find(s, 42)?.status === "done", find(s, 42));
  check("611 before the app's note, its request reads as asking you", find(s, 611)?.status === "asks", find(s, 611));
  check("600 a request without a question mark in a turn the app read as ready for review is done", find(s, 600)?.status === "done" && !find(s, 600)?.needsYou, find(s, 600));
  check("601 a real question in a turn the app read as ready for review still asks", find(s, 601)?.status === "asks" && find(s, 601)?.needsYou === true, find(s, 601));
  check("602 a question the app still marks needs you past a day", find(s, 602)?.status === "asks" && find(s, 602)?.needsYou === true && find(s, 602)?.ask === "Pick the paint for the garden fence" && !find(s, 602)?.paused, find(s, 602));
  check("603 one you opened in the app since stops needing you after a day", find(s, 603)?.status === "asks" && find(s, 603)?.needsYou === false, find(s, 603));
  check("604 a closed session's question the app still marks asks you, with no answering from the card",
    find(s, 604)?.status === "asks" && find(s, 604)?.needsYou === true && find(s, 604)?.ask === "Choose the tagline for the banner" && !find(s, 604)?.canSay && !find(s, 604)?.canAnswer && find(s, 604)?.paused === true, find(s, 604));
  check("605 a closed session the app read as complete stays closed", find(s, 605)?.status === "ended" && !find(s, 605)?.needsYou, find(s, 605));
  check("606 a terminal session closed after its question stays closed", find(s, 606)?.status === "ended" && !find(s, 606)?.needsYou, find(s, 606));
  check("607 an archived one doesn't need you", !find(s, 607)?.needsYou, find(s, 607));
  check("608 a closed session passing on 609's question shows it once, in 609",
    find(s, 608)?.status === "ended" && !find(s, 608)?.needsYou && find(s, 609)?.status === "asks" && find(s, 609)?.needsYou === true, [find(s, 608), find(s, 609)]);
  const h604 = (await history("Shelf 604")).sessions?.find((x: any) => x.sid === id(604));
  check("604 needs you in the menu bar's list and in All Sessions too",
    snap.attention.some((a: any) => a.sid === id(604)) && h604?.status === "asks" && h604?.needsYou === true, [h604?.status, h604?.needsYou]);
  check("44 a side session names the session it came from", find(s, 44)?.from?.sid === id(43) && find(s, 44)?.from?.title === "Pricing page 43", find(s, 44)?.from);
  check("43 the session it came from lists its side session", find(s, 43)?.sides?.length === 1 && find(s, 43)?.sides?.[0]?.sid === id(44), find(s, 43)?.sides);
  check("45 a side session of a session the app no longer has shows no link", !find(s, 45)?.from && !find(s, 45)?.sides, find(s, 45));
  const h44 = (await history("Pricing page 44")).sessions?.find((x: any) => x.sid === id(44));
  check("44 All Sessions knows where it came from too", h44?.from?.sid === id(43), h44);
  check("24 a short \"anything else?\" is done", find(s, 24)?.status === "done", find(s, 24));
  check("25 an offer of one thing asks you", find(s, 25)?.status === "asks" && /lo suba/.test(find(s, 25)?.ask ?? ""), find(s, 25));
  check("26 an open offer in English is done", find(s, 26)?.status === "done", find(s, 26));
  check("28 a wakeup shows when it picks up again", find(s, 28)?.status === "done" && find(s, 28)?.reminder?.at === later && !find(s, 28)?.reminder?.every, find(s, 28)?.reminder);
  const r29 = find(s, 29)?.reminder;
  check("29 a repeating reminder says how often, its next run and when it stops",
    r29?.every === "Every 5 minutes" && r29?.at > Date.now() && r29?.at <= Date.now() + 5 * 60_000 + 1000 && Math.abs(r29?.until - (Date.now() + 7 * 24 * HOUR)) < 5 * 60_000, r29);
  check("30 a deleted reminder is gone", find(s, 30)?.reminder === null, find(s, 30)?.reminder);
  check("31 a fired reminder and a stopped wakeup are gone", find(s, 31)?.reminder === null, find(s, 31)?.reminder);
  check("32 closing the session ends its reminders", find(s, 32)?.status === "ended" && find(s, 32)?.reminder === null, find(s, 32));
  const made33 = find(s, 33)?.made ?? [];
  check("33 the tasks it set up, by the app's IDs, and not one that was never made",
    made33.length === 2 && made33[0]?.name === "Weekday digest" && made33[1]?.id === "noon-check-2" && made33[1]?.next != null, made33);
  check("72 a question in a point of the closing list asks you, with the point's lead", find(s, 72)?.status === "asks" && find(s, 72)?.ask === "La segunda parte, el menú. ¿La arranco?", find(s, 72));
  check("73 a point that needs your approval, in a list with blank lines, asks you", find(s, 73)?.status === "asks" && /need your approval/.test(find(s, 73)?.ask ?? ""), find(s, 73));
  check("74 a point that waits for your OK asks you", find(s, 74)?.status === "asks" && /visto bueno/.test(find(s, 74)?.ask ?? ""), find(s, 74));
  check("75 a point that only adds an option is done", find(s, 75)?.status === "done", find(s, 75));
  check("76 a question a point answers itself is done", find(s, 76)?.status === "done", find(s, 76));
  check("81 waiting for you to choose, without a question mark, asks you", find(s, 81)?.status === "asks" && /elijas/.test(find(s, 81)?.ask ?? ""), find(s, 81));
  check("82 waiting for you to pick, in English, asks you", find(s, 82)?.status === "asks", find(s, 82));
  check("83 nothing waits on you: done", find(s, 83)?.status === "done", find(s, 83));
  check("84 only if something waits: done", find(s, 84)?.status === "done", find(s, 84));
  check("27 an offer of one thing in English asks you", find(s, 27)?.status === "asks" && /push it/.test(find(s, 27)?.ask ?? ""), find(s, 27));

  // Last 7 Days and All Sessions
  check("17 a session from 8 days ago is not in Last 7 Days", !find(s, 17), find(s, 17));
  let h = await history();
  check("17 but it is in All Sessions", h.sessions.some((x: any) => x.sid === id(17)), h.total);
  h = await history("billing");
  check("All Sessions search finds it by its prompt", h.total === 1 && h.sessions[0]?.sid === id(17), h);
  h = await history("nothing like this");
  check("All Sessions search with no match is empty", h.total === 0, h.total);
  // All Sessions marks the rows that need you by the same rule.
  h = await history();
  const row = (n: number) => h.sessions.find((x: any) => x.sid === id(n));
  check("11 a question from today needs you in All Sessions", row(11)?.status === "asks" && row(11)?.needsYou === true, row(11));
  check("18 a question over a day old doesn't", row(18)?.status === "asks" && row(18)?.needsYou === false, row(18));
  check("86 an archived one doesn't either", row(86)?.archived === true && row(86)?.needsYou === false, row(86));

  // Allowing or denying a permission from the card. The tests play the plugin's hook: it sends
  // the ask and holds, asks again on each 204, and stops on anything else.
  const SECRET_WHAT = "rsync --delete ./garden-notes/ backup-box:/srv/plots-ZQX41";
  {
    const at = (n: number, e: Record<string, unknown>) => ev(id(n), { ...e, t: Date.now() });
    // The plugin's calls (hold) carry its key and a nonce, the window's (decide) the page key.
    const papi = (path: string, body?: unknown, o: { header?: boolean; who?: Who; method?: string; signal?: AbortSignal } = {}) =>
      call("permission", path, {
        method: o.method ?? "POST",
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body), signal: o.signal,
      }, o.who ?? (o.header === false ? "none" : "auto"));
    const decide = (n: number, pid: string, allow: boolean) => papi(`${id(n)}/decide`, { id: pid, allow });
    type Held = { rounds: number; status: number; decision?: string; endedAt: number; done: Promise<unknown> };
    const quit = new AbortController(); // ends the mods still asking at the end
    const holdPermit = (n: number, ask: Record<string, unknown>): Held => {
      const h: Held = { rounds: 0, status: 0, endedAt: 0, done: Promise.resolve() };
      h.done = (async () => {
        try {
          for (;;) {
            h.rounds++;
            const r = await papi(id(n), ask, { signal: quit.signal });
            if (r.status === 204) continue;
            h.status = r.status;
            h.endedAt = Date.now();
            if (r.status === 200) h.decision = (await r.json()).decision;
            return;
          }
        } catch {
          h.status = -1;
        }
      })();
      return h;
    };
    const until = async (ok: (s: any[]) => boolean, ms = 6000) => {
      const end = Date.now() + ms;
      let list = await state();
      while (!ok(list) && Date.now() < end) {
        await Bun.sleep(100);
        list = await state();
      }
      return list;
    };
    const waitOn = (n: number, tool: string, x: Record<string, unknown> = {}) => {
      at(n, { ev: "UserPromptSubmit", prompt: `Task ${n}` });
      at(n, { ev: "PreToolUse", tool, d: `Step ${n}` });
      at(n, { ev: "PermissionRequest", tool, ...x });
    };
    const settled = (h: Held, ms = 6000) => Promise.race([h.done, Bun.sleep(ms)]);

    // 170 allowed after a few rounds; 171 denied; 172 answered in the dialog; 173 a long command
    // on several lines; 174 waits with no mod; 175's mod stops asking; 176's mod is between
    // rounds at the click and never comes back; 177's decision is handed over but its session
    // still waits; 178's ask comes before its session is known; 179's session is
    // closed, so it can't show the wait; 180 has two asks at once (parallel subagents); 181's ask is asked twice.
    for (const n of [170, 171, 172, 173, 174, 175, 176, 177, 180, 181]) waitOn(n, n === 180 ? "Write" : "Bash");
    at(179, { ev: "UserPromptSubmit", prompt: "Task 179" });
    at(179, { ev: "PreToolUse", tool: "Read", d: "Step 179" });
    at(179, { ev: "SessionEnd" });
    let list = await until((l) => [170, 171, 172, 173, 174, 175, 176, 177, 180, 181].every((n) => find(l, n)?.status === "waiting"));
    check("permit: with no mod asking, a permission wait has no permit and needs you", !find(list, 174)?.permit && find(list, 174)?.needsYou === true && !find(list, 4)?.permit, find(list, 174));

    const h170 = holdPermit(170, { id: "p170", tool: "Bash", what: SECRET_WHAT });
    const h171 = holdPermit(171, { id: "p171", tool: "Bash", what: "make lint", agent: "agent-171" });
    const h172 = holdPermit(172, { id: "p172", tool: "Bash", what: "make test" });
    const long = "printf 'first line'\n\n   && echo \tsecond " + "x".repeat(600);
    const h173 = holdPermit(173, { id: "p173", tool: "Bash", what: long });
    const h177 = holdPermit(177, { id: "p177", tool: "Bash", what: "make deploy-preview" });
    const h179 = holdPermit(179, { id: "p179", tool: "Read", what: "/work/plots/beds.md" });
    const h180a = holdPermit(180, { id: "p180a", tool: "Write", what: "/work/plots/a.md", agent: "agent-a" });
    const h180b = holdPermit(180, { id: "p180b", tool: "Write", what: "/work/plots/b.md", agent: "agent-b" });
    // 175 and 176: one request each, which goes away at once.
    for (const n of [175, 176]) {
      const gone = new AbortController();
      papi(id(n), { id: `p${n}`, tool: "Bash", what: `make step-${n}` }, { signal: gone.signal }).catch(() => {});
      setTimeout(() => gone.abort(), 200);
    }
    // 181: a newer request for the same ask ends the older one with 204.
    const first181 = papi(id(181), { id: "p181", tool: "Bash", what: "make tidy" });
    await Bun.sleep(150);
    const second181 = papi(id(181), { id: "p181", tool: "Bash", what: "make tidy" }, { signal: AbortSignal.timeout(500) }).catch(() => null);
    check("permit: a newer request for the same ask ends the older one with 204", (await first181).status === 204);
    await second181;

    list = await until((l) => !!find(l, 170)?.permit && !!find(l, 173)?.permit && !!find(l, 176)?.permit);
    const p170 = find(list, 170)?.permit;
    check("permit: a mod holding the ask gives the card what it asks, held", p170?.id === "p170" && p170?.tool === "Bash" && p170?.what === SECRET_WHAT &&
      p170?.state === "held" && p170?.allow === undefined && find(list, 170)?.needsYou === true, find(list, 170));
    // 182: another tool of the batch finishes while the ask is held: the card keeps its Allow and
    // Deny, and the session still needs you (it took them away before).
    waitOn(182, "WebFetch");
    await until((l) => find(l, 182)?.status === "waiting");
    const h182 = holdPermit(182, { id: "p182", tool: "WebFetch", what: "https://example.invalid/notes" });
    await until((l) => !!find(l, 182)?.permit);
    at(182, { ev: "PostToolUse", tool: "Read" });
    await Bun.sleep(1200);
    const l182 = await state();
    check("permit: another tool's result beside the held ask leaves the card its Allow and Deny", find(l182, 182)?.status === "waiting" && find(l182, 182)?.permit?.id === "p182" && find(l182, 182)?.needsYou === true, find(l182, 182));
    at(182, { ev: "PostToolUse", tool: "WebFetch" });
    await settled(h182);
    const w173 = find(list, 173)?.permit?.what ?? "";
    check("permit: a long ask on several lines is one line, cut to 300", w173.length === 300 && w173.startsWith("printf 'first line' && echo second xxx") && !/\s\s|\n|\t/.test(w173), w173);
    check("permit: two asks in one session, the card shows the oldest", find(list, 180)?.permit?.id === "p180a", find(list, 180)?.permit);

    // The routes' checks.
    check("permit: without the header, refused", (await papi(id(170), { id: "p170", tool: "Bash", what: "x" }, { header: false })).status === 403 &&
      (await papi(`${id(170)}/decide`, { id: "p170", allow: true }, { header: false })).status === 403);
    check("permit: a session ID that isn't one, 404", (await papi("not-a-session", { id: "x", tool: "Bash", what: "x" })).status === 404 &&
      (await papi("not-a-session/decide", { id: "x", allow: true })).status === 404);
    check("permit: only POST", (await papi(id(170), undefined, { method: "GET" })).status === 405);
    check("permit: a body it doesn't take, 400", (await papi(id(170), "not json")).status === 400 &&
      (await papi(id(170), { id: "", tool: "Bash", what: "x" })).status === 400 && (await papi(id(170), { id: "p", tool: "Bash" })).status === 400 &&
      (await papi(id(170), { id: "p", tool: "x".repeat(101), what: "x" })).status === 400 && (await papi(`${id(170)}/decide`, { id: "p170", allow: "yes" })).status === 400);
    check("permit: a decision for an ask it doesn't have, 404", (await decide(170, "p999", true)).status === 404);
    check("permit: a decision for a session that isn't waiting, 409", (await decide(179, "p179", true)).status === 409);

    // 176: decided while its mod is between rounds: on its way, so it doesn't need you; no mod comes back for it.
    check("permit: 176 decided between rounds is taken", (await decide(176, "p176", true)).status === 204);
    list = await state();
    check("permit: 176 decided and on its way: it doesn't need you", find(list, 176)?.permit?.state === "sending" && find(list, 176)?.permit?.allow === true &&
      find(list, 176)?.needsYou === false && !snap.attention.some((a: any) => a.id === id(176)), find(list, 176));

    // 170 allowed after a few rounds; 171 denied; 177 allowed, then its session keeps waiting.
    while (h170.rounds < 3) await Bun.sleep(100);
    list = await state();
    check("permit: 204 rounds keep the ask", find(list, 170)?.permit?.id === "p170" && find(list, 170)?.permit?.state === "held" && h170.status === 0, [h170, find(list, 170)?.permit]);
    check("permit: 170 allowed", (await decide(170, "p170", true)).status === 204);
    check("permit: 171 denied", (await decide(171, "p171", false)).status === 204);
    check("permit: 177 allowed", (await decide(177, "p177", true)).status === 204);
    await Promise.all([settled(h170), settled(h171), settled(h177)]);
    check("permit: the held request gets the allow", h170.status === 200 && h170.decision === "allow", h170);
    check("permit: the held request gets the deny", h171.status === 200 && h171.decision === "deny", h171);
    list = await state();
    check("permit: allowed and handed over, it doesn't need you", find(list, 170)?.permit?.state === "sent" && find(list, 170)?.permit?.allow === true && find(list, 170)?.needsYou === false, find(list, 170));
    check("permit: denied and handed over, the card knows it was a deny", find(list, 171)?.permit?.state === "sent" && find(list, 171)?.permit?.allow === false, find(list, 171)?.permit);
    check("permit: a second decision for the same ask, 409", (await decide(170, "p170", false)).status === 409);
    at(170, { ev: "PostToolUse", tool: "Bash" }); // the tool ran
    at(171, { ev: "PostToolUseFailure", tool: "Bash" }); // refused
    // 172 answered in the app's dialog: its held request ends with 410 as soon as the line is read.
    const wrote172 = Date.now();
    at(172, { ev: "PostToolUse", tool: "Bash" });
    // 178's hook line comes after its ask, which comes before its session is known.
    const h178 = holdPermit(178, { id: "p178", tool: "Bash", what: "make docs" });
    await Bun.sleep(300);
    at(178, { ev: "UserPromptSubmit", prompt: "Task 178" });
    at(178, { ev: "PermissionRequest", tool: "Bash" });
    await settled(h172, 3000);
    check("permit: answered in the dialog, the held request ends with 410 at once", h172.status === 410 && h172.endedAt - wrote172 < 1500, [h172, h172.endedAt - wrote172]);
    list = await until((l) => !!find(l, 178)?.permit && !find(l, 170)?.permit);
    check("permit: once the session moves on, the permit goes", find(list, 170)?.status === "working" && !find(list, 170)?.permit && !find(list, 171)?.permit && !find(list, 172)?.permit, [find(list, 170), find(list, 171)?.permit]);
    check("permit: a settled ask can't be decided, 409", (await decide(170, "p170", true)).status === 409);
    check("permit: an ask that came before its hook line shows once the session waits", find(list, 178)?.permit?.id === "p178" && find(list, 178)?.permit?.state === "held", find(list, 178));
    check("permit: 178 allowed", (await decide(178, "p178", true)).status === 204);
    await settled(h178);
    check("permit: 178's held request gets the allow", h178.decision === "allow", h178);

    // 180: one agent's wait clears, and the other ask falls back to its dialog.
    at(180, { ev: "PostToolUse", tool: "Write" });
    await Promise.all([settled(h180a, 3000), settled(h180b, 3000)]);
    check("permit: when the session moves on, every ask it held ends with 410", h180a.status === 410 && h180b.status === 410, [h180a, h180b]);

    // After the timers: 175's mod stopped asking; 176's decision was never picked up; 177's
    // session keeps waiting after its allow (and stays sent); 179's session was closed.
    await settled(h179, 5000);
    list = await until((l) => !find(l, 175)?.permit && find(l, 176)?.permit?.state === "failed", 6000);
    check("permit: a mod that stops asking takes the permit with it", find(list, 175)?.status === "waiting" && !find(list, 175)?.permit && find(list, 175)?.needsYou === true, find(list, 175));
    check("permit: a decision no mod picked up fails, and it needs you again", find(list, 176)?.permit?.state === "failed" && find(list, 176)?.needsYou === true &&
      snap.attention.find((a: any) => a.id === id(176))?.words === "Couldn't send your answer", [find(list, 176), snap.attention.find((a: any) => a.id === id(176))]);
    await Bun.sleep(4000); // well past the old 3 s window
    list = await state();
    check("permit: handed over while the session keeps waiting, it stays sent and doesn't need you", find(list, 177)?.permit?.state === "sent" && find(list, 177)?.needsYou === false, find(list, 177));
    check("permit: an ask whose session is closed ends with 410", h179.status === 410, h179);
    check("permit: a dropped ask asked again gets 410", (await papi(id(179), { id: "p179", tool: "Read", what: "/work/plots/beds.md" })).status === 410);
    at(176, { ev: "PostToolUse", tool: "Bash" });
    list = await until((l) => !find(l, 176)?.permit);
    check("permit: a failed one goes once the session moves on", find(list, 176)?.status === "working" && !find(list, 176)?.permit, find(list, 176));
    at(177, { ev: "PostToolUse", tool: "Bash" });
    list = await until((l) => !find(l, 177)?.permit);
    check("permit: a sent one goes once the session moves on", find(list, 177)?.status === "working" && !find(list, 177)?.permit, find(list, 177));

    // Claude Code runs the plugin's hook before the others, so a permission's own hook line comes
    // only once the plugin lets go of the ask. 183: no line at all, allowed from the card. 184: a
    // tool the Claude app allowed by itself in no time. 185: answered in the dialog, its turn
    // over. 186: denied in the dialog, Claude moved on. 187: a real one, after an earlier call of
    // its tool. 188: a subagent's.
    const begin = (n: number, tool: string, x: Record<string, unknown> = {}) => {
      at(n, { ev: "UserPromptSubmit", prompt: `Task ${n}` });
      at(n, { ev: "PreToolUse", tool, d: `Step ${n}`, ...x });
    };
    for (const n of [183, 185, 186]) begin(n, "Bash");
    begin(184, "Read");
    begin(187, "Bash");
    at(187, { ev: "PostToolUse", tool: "Bash" });
    at(187, { ev: "PreToolUse", tool: "Bash", d: "Step 187, again" });
    begin(188, "WebFetch", { agent: "agent-188" });
    const h183 = holdPermit(183, { id: "p183", tool: "Bash", what: "make seeds" });
    const h184 = holdPermit(184, { id: "p184", tool: "Read", what: "/work/plots/rows.md" });
    const h185 = holdPermit(185, { id: "p185", tool: "Bash", what: "make water" });
    const h186 = holdPermit(186, { id: "p186", tool: "Bash", what: "make weeds" });
    const h187 = holdPermit(187, { id: "p187", tool: "Bash", what: "make compost" });
    const h188 = holdPermit(188, { id: "p188", tool: "WebFetch", what: "https://example.invalid/bulbs", agent: "agent-188" });
    await Bun.sleep(150);
    at(184, { ev: "PostToolUse", tool: "Read" });
    let flashed = false;
    list = await until((l) => {
      if (find(l, 184)?.status === "waiting") flashed = true;
      return [183, 185, 186, 187, 188].every((n) => !!find(l, n)?.permit);
    }, 2500); // sooner than an ask is dropped
    check("permit: 183 the ask alone puts the session in the wait, with Allow and Deny", find(list, 183)?.status === "waiting" && find(list, 183)?.needsYou === true &&
      find(list, 183)?.wait === "Wants permission to use Bash" && find(list, 183)?.permit?.what === "make seeds" && find(list, 183)?.permit?.state === "held", find(list, 183));
    check("permit: 187 the same after an earlier call of its tool; 188 for a subagent's", [187, 188].every((n) => find(list, n)?.status === "waiting" && !!find(list, n)?.permit), [find(list, 187), find(list, 188)]);
    await Bun.sleep(3500); // past the time an ask with no wait is dropped
    list = await state();
    check("permit: 183 keeps Allow and Deny while it waits", find(list, 183)?.permit?.id === "p183" && h183.status === 0, [find(list, 183)?.permit, h183]);
    check("permit: 183 allowed", (await decide(183, "p183", true)).status === 204);
    await settled(h183);
    at(183, { ev: "PostToolUse", tool: "Bash" });
    at(185, { ev: "PostToolUse", tool: "Bash" });
    at(185, { ev: "Stop" });
    at(186, { ev: "PreToolUse", tool: "Grep", d: "Look at the beds" });
    at(188, { ev: "PostToolUse", tool: "WebFetch", agent: "agent-188" });
    await Promise.all([h184, h185, h186, h188].map((h) => settled(h, 3000)));
    check("permit: 183's held request gets the allow", h183.decision === "allow", h183);
    check("permit: 184 allowed by the app itself never needs you, and its ask ends with 410", !flashed && h184.status === 410, [flashed, h184]);
    check("permit: 185, 186 and 188 settled in the dialog end with 410", [h185, h186, h188].every((h) => h.status === 410), [h185, h186, h188]);
    // Now that the plugin let go, their hook lines come, late.
    at(184, { ev: "PermissionRequest", tool: "Read" });
    at(185, { ev: "PermissionRequest", tool: "Bash" });
    at(186, { ev: "PermissionRequest", tool: "Bash" });
    at(188, { ev: "PermissionRequest", tool: "WebFetch", agent: "agent-188" });
    await Bun.sleep(1200);
    list = await state();
    check("permit: a hook line that comes after its permission was settled changes nothing", find(list, 183)?.status === "working" && find(list, 184)?.status === "working" &&
      find(list, 185)?.status === "done" && find(list, 186)?.status === "working" && find(list, 188)?.status === "working", [183, 184, 185, 186, 188].map((n) => find(list, n)?.status));
    // 187's plugin gives up: its line is on time, and the session still waits.
    at(187, { ev: "PermissionRequest", tool: "Bash" });
    await Bun.sleep(800);
    list = await state();
    // 1750: allowed from the card, and the session asks all the same in its own dialog, as its
    // hook line then says: it needs you again. 1751: the same, denied. 1752: allowed, with no
    // such line: nothing more to do. 1753: denied, and the ask of the next tool comes before
    // the line that ends the first wait: it shows with its own buttons.
    for (const [n, tool] of [[1750, "SaveSeeds"], [1751, "SaveSeeds"], [1752, "Bash"], [1753, "Edit"]] as const) begin(n, tool);
    const h1750 = holdPermit(1750, { id: "p1750", tool: "SaveSeeds", what: "tomato list" });
    const h1751 = holdPermit(1751, { id: "p1751", tool: "SaveSeeds", what: "pepper list" });
    const h1752 = holdPermit(1752, { id: "p1752", tool: "Bash", what: "make rows" });
    const h1753 = holdPermit(1753, { id: "p1753", tool: "Edit", what: "/work/plots/beds.md" });
    list = await until((l) => [1750, 1751, 1752, 1753].every((n) => !!find(l, n)?.permit), 2500);
    const clicks = [await decide(1750, "p1750", true), await decide(1751, "p1751", false), await decide(1752, "p1752", true), await decide(1753, "p1753", false)].map((r) => r.status);
    await Promise.all([h1750, h1751, h1752, h1753].map((h) => settled(h)));
    list = await state();
    check("permit: 1750 to 1753 answered from the card, and none needs you", clicks.every((c) => c === 204) &&
      [1750, 1751, 1752, 1753].every((n) => find(list, n)?.permit?.state === "sent" && find(list, n)?.needsYou === false), [clicks, [1750, 1751, 1752, 1753].map((n) => find(list, n)?.permit)]);
    for (const n of [1750, 1751]) at(n, { ev: "PermissionRequest", tool: "SaveSeeds" });
    const next1753 = holdPermit(1753, { id: "q1753", tool: "Write", what: "/work/plots/paths.md" });
    await Bun.sleep(200);
    at(1753, { ev: "PreToolUse", tool: "Write", d: "Write the paths" });
    list = await until((l) => [1750, 1751].every((n) => find(l, n)?.needsYou) && find(l, 1753)?.permit?.id === "q1753", 4000);
    check("permit: 1750 and 1751 still asking after your answer need you again, with no buttons", [1750, 1751].every((n) => find(list, n)?.status === "waiting" &&
      find(list, n)?.needsYou === true && find(list, n)?.wait === "Still wants permission to use SaveSeeds" && !find(list, n)?.permit), [find(list, 1750), find(list, 1751)]);
    check("permit: 1752 allowed, with no line after it, stays as sent", find(list, 1752)?.permit?.state === "sent" && find(list, 1752)?.needsYou === false, find(list, 1752));
    check("permit: 1753 the next tool's ask shows with its own buttons", find(list, 1753)?.permit?.what === "/work/plots/paths.md" && find(list, 1753)?.permit?.state === "held" &&
      find(list, 1753)?.wait === "Wants permission to use Write" && find(list, 1753)?.needsYou === true && next1753.status === 0, [find(list, 1753), next1753]);
    // 1754: two tools of one batch ask. You allow the first, which runs on: the card says so for
    // a moment, then shows the second, which still needs you.
    begin(1754, "Bash");
    at(1754, { ev: "PreToolUse", tool: "Edit", d: "Edit the beds" });
    holdPermit(1754, { id: "p1754", tool: "Bash", what: "make mulch" });
    await Bun.sleep(50);
    const second = holdPermit(1754, { id: "q1754", tool: "Edit", what: "/work/plots/mulch.md" });
    list = await until((l) => !!find(l, 1754)?.permit, 2500);
    const first1754 = find(list, 1754)?.permit?.id;
    await decide(1754, "p1754", true);
    list = await state();
    check("permit: 1754 the first of two, allowed, shows what you decided first", first1754 === "p1754" && find(list, 1754)?.permit?.id === "p1754" &&
      find(list, 1754)?.permit?.state === "sent" && find(list, 1754)?.needsYou === false, find(list, 1754));
    list = await until((l) => find(l, 1754)?.permit?.id === "q1754", 4000);
    check("permit: 1754 then the second, with its own words and buttons, needs you", find(list, 1754)?.permit?.what === "/work/plots/mulch.md" && find(list, 1754)?.permit?.state === "held" &&
      find(list, 1754)?.needsYou === true && find(list, 1754)?.wait === "Wants permission to use Edit" && second.status === 0, find(list, 1754));
    list = await state();
    check("permit: a hook line of one still open keeps the wait", find(list, 187)?.status === "waiting" && find(list, 187)?.needsYou === true, find(list, 187));
    quit.abort();
  }

  // 190–202. The advisor, from the transcript (scanned at startup, then the 3 s tick reads it).
  {
    const adv = async (ok: (l: any[]) => boolean, ms = 8000) => {
      const end = Date.now() + ms;
      let list = await state();
      while (!ok(list) && Date.now() < end) {
        await Bun.sleep(150);
        list = await state();
      }
      return list;
    };
    const a = (l: any[], n: number) => find(l, n)?.advisor;
    let list = await adv((l) => [191, 192, 193, 194, 196, 197, 199, 200, 201, 202].every((n) => a(l, n)?.model));
    check("190 advisorModel on every row, a subagent's call or declaration, a quoted call or a request's tools: no advisor", find(list, 190) && !a(list, 190), find(list, 190));
    check("197 turned on and never asked: the chip, with the declared model", a(list, 197)?.model === "claude-fable-5-2", a(list, 197));
    check("198 turned on, then off: no chip", find(list, 198) && !a(list, 198), find(list, 198));
    check("199 Opus turned on, then a Fable advisor answered: Fable", a(list, 199)?.model === "claude-fable-5-2", a(list, 199));
    check("200 turned on more than 8 MB before the end, a 5 MB line between: found", a(list, 200)?.model === "claude-fable-5-2" && statSync(tp200).size > (13 << 20), a(list, 200));
    check("191 after a call: the model from the call's row, and nothing else in the chip", a(list, 191)?.model === "claude-opus-5-5" && JSON.stringify(a(list, 191)) === '{"model":"claude-opus-5-5"}', a(list, 191));
    check("192, 193, 194 and 196 after a call: the chip, with no asking", [192, 193, 194, 196].every((n) => a(list, n)?.model === "claude-fable-5-2" && !("asking" in a(list, n))), [192, 193, 194, 196].map((n) => a(list, n)));
    check("195 asked earlier: the advisor", a(list, 195)?.model === "claude-fable-5-2", a(list, 195));
    appendFileSync(join(dir, "t191.jsonl"), JSON.stringify(advAnswer("srvtoolu_191", "claude-fable-5-2")) + "\n");
    // Its call scrolls out of the tail: more than 256 KB after it.
    appendFileSync(tp195, Array.from({ length: 300 }, (_, i) => JSON.stringify(advised(`Row ${i} ${"x".repeat(1000)}`))).join("\n") + "\n");
    list = await adv((l) => a(l, 191)?.model === "claude-fable-5-2");
    check("191 the answer came: the model from its usage wins over the configured one", a(list, 191)?.model === "claude-fable-5-2", find(list, 191));
    await Bun.sleep(3500); // the tail read has had its ticks
    list = await state();
    check("195 its call scrolled out of the tail: the advisor stays", a(list, 195)?.model === "claude-fable-5-2", a(list, 195));
    // 201's transcript written anew, shorter than what was read of it, turning Opus on: read from scratch.
    writeFileSync(join(dir, "t201.jsonl"), [advised("Starting over."), declare("claude-opus-5-5")].map((r) => JSON.stringify(r)).join("\n") + "\n");
    // 202 turned off while the server runs (its chip is in sessions.db by now).
    appendFileSync(join(dir, "t202.jsonl"), JSON.stringify(declare("claude-fable-5-2", false)) + "\n");
    list = await adv((l) => a(l, 201)?.model === "claude-opus-5-5" && !a(l, 202));
    check("201 its transcript written anew and shorter: read again from the start", a(list, 201)?.model === "claude-opus-5-5", a(list, 201));
    check("202 turned off while running: the chip goes", find(list, 202) && !a(list, 202), find(list, 202));
    check("advisor: /api/state carries only the model", [191, 197, 199, 200, 201].every((n) => Object.keys(a(list, n) ?? {}).join() === "model"), [191, 197, 199, 200, 201].map((n) => a(list, n)));
    const shown = JSON.stringify(snap);
    check("advisor: what the session asks and the answer reach neither the page nor the log", !shown.includes(SECRET_ADVICE) && !serverOutput.includes(SECRET_ADVICE));
  }

  // Pins: set and taken off from a card (POST /api/pin/:sid), kept in sessions.db, shown on the
  // session and its History row, and the Pinned filter on History. 991 is a session History
  // alone knows, a month old.
  {
    const pinApi = (n: number | string, body: unknown, header = true) => fetch(`http://127.0.0.1:${PORT}/api/pin/${typeof n === "number" ? id(n) : n}`,
      { method: "POST", headers: { ...(header ? { "x-csm": "1" } : {}), "content-type": "application/json" }, body: JSON.stringify(body) });
    {
      const db = new Database(join(dir, "sessions.db"));
      db.exec("PRAGMA busy_timeout = 5000");
      db.query("INSERT INTO sessions (sid, title, first_at, last_at, status, archived) VALUES (?, 'An old notebook', ?, ?, 'done', 0)")
        .run(id(991), Date.now() - 31 * 86_400_000, Date.now() - 30 * 86_400_000);
      db.close();
    }
    const r5 = await pinApi(5, { pinned: true });
    check("pin: a session of the week is pinned (200, {ok: true})", r5.status === 200 && (await r5.json()).ok === true);
    check("pin: an old session only History knows is pinned too", (await pinApi(991, { pinned: true })).status === 200);
    check("pin: pinning twice is fine", (await pinApi(5, { pinned: true })).status === 200);
    check("pin: an unknown session is 404, a bad ID too", (await pinApi(999, { pinned: true })).status === 404 && (await pinApi("task:x", { pinned: true })).status === 404);
    check("pin: without the header, refused", (await pinApi(13, { pinned: true }, false)).status === 403);
    check("pin: a body that isn't {pinned: true|false} is refused", (await pinApi(13, { pinned: "yes" })).status === 400 && (await pinApi(13, null)).status === 400);
    check("pin: only a POST", (await fetch(`http://127.0.0.1:${PORT}/api/pin/${id(13)}`, { headers: { "x-csm": "1" } })).status === 405);
    await pinApi(13, { pinned: true });
    await pinApi(13, { pinned: false });
    s = await state();
    check("pin: the session carries pinned, the others don't", find(s, 5)?.pinned === true && !("pinned" in (find(s, 13) ?? {})) && find(s, 1) && !("pinned" in find(s, 1)), [find(s, 5)?.pinned, find(s, 13)?.pinned]);
    check("pin: the state lists every pinned ID, old ones too", JSON.stringify([...(snap.pins ?? [])].sort()) === JSON.stringify([id(5), id(991)]), snap.pins);
    // Later activity doesn't take the pin off.
    ev(id(5), { ev: "UserPromptSubmit", prompt: "One more thing", t: Date.now() });
    ev(id(5), { ev: "Stop", t: Date.now() + 1 });
    await Bun.sleep(2600); // past the 2 s write
    s = await state();
    check("pin: new activity keeps the pin", find(s, 5)?.pinned === true, find(s, 5));
    const h = await history();
    // 991 is the oldest, on the second page of 200.
    h.sessions.push(...(await (await fetch(`http://127.0.0.1:${PORT}/api/history?limit=200&offset=200`)).json()).sessions);
    check("pin: History's rows carry it", h.sessions.find((x: any) => x.sid === id(5))?.pinned === true && h.sessions.find((x: any) => x.sid === id(991))?.pinned === true
      && !("pinned" in (h.sessions.find((x: any) => x.sid === id(13)) ?? {})), h.sessions.filter((x: any) => x.pinned).map((x: any) => x.sid));
    const only = await (await fetch(`http://127.0.0.1:${PORT}/api/history?limit=200&pinned=1`)).json();
    check("pin: History's Pinned filter has only the pinned ones, newest first", only.total === 2 && only.sessions.map((x: any) => x.sid).join() === [id(5), id(991)].join(), only);
    const found = await (await fetch(`http://127.0.0.1:${PORT}/api/history?limit=200&pinned=1&q=notebook`)).json();
    check("pin: the filter and a search together", found.total === 1 && found.sessions[0]?.sid === id(991), found);
    const pdb = new Database(join(dir, "sessions.db"), { readonly: true });
    const kept = pdb.query("SELECT sid, pinned_at FROM sessions WHERE pinned_at IS NOT NULL ORDER BY sid").all() as { sid: string; pinned_at: number }[];
    pdb.close();
    check("pin: sessions.db keeps when, for the pinned ones only", kept.map((k) => k.sid).join() === [id(5), id(991)].join() && kept.every((k) => k.pinned_at > Date.now() - 600_000), kept);
  }

  // Time working (the Most active filter): a session's own turn counts while it works, not
  // while it waits on a permission or a question, nor for subagents after its turn ended; per
  // day in sessions.db; a turn working now grows. 301-305 are new; their times are fixed.
  const H = 3_600_000, M = 60_000, T = Date.now();
  {
    // 301: 4 h working, with an hour waiting on a permission in between.
    ev(id(301), { ev: "UserPromptSubmit", prompt: "Count the long turn", t: T - 6 * H });
    ev(id(301), { ev: "PreToolUse", tool: "Bash", d: "Build it", t: T - 6 * H + 1000 });
    ev(id(301), { ev: "Notification", nt: "permission_prompt", msg: "Claude needs your permission to use Bash", t: T - 4 * H });
    ev(id(301), { ev: "PreToolUse", tool: "Bash", d: "Build it", t: T - 3 * H });
    ev(id(301), { ev: "Stop", t: T - H });
    // 305: 2 h working, with an hour on a question in between.
    ev(id(305), { ev: "UserPromptSubmit", prompt: "Count the asking turn", t: T - 5 * H });
    ev(id(305), { ev: "PreToolUse", tool: "AskUserQuestion", t: T - 4 * H });
    ev(id(305), { ev: "PostToolUse", tool: "AskUserQuestion", t: T - 3 * H });
    ev(id(305), { ev: "Stop", t: T - 2 * H });
    // 303: 30 min working, then a subagent goes on for 20 min after its turn ended.
    ev(id(303), { ev: "UserPromptSubmit", prompt: "Count the turn with a helper", t: T - 60 * M });
    ev(id(303), { ev: "Stop", t: T - 30 * M });
    ev(id(303), { ev: "PreToolUse", tool: "Read", agent: "helper-1", t: T - 25 * M });
    ev(id(303), { ev: "PostToolUse", tool: "Read", agent: "helper-1", t: T - 5 * M });
    // 302: a turn nine days ago is past the last 7 days.
    ev(id(302), { ev: "UserPromptSubmit", prompt: "Count the old turn", t: T - 9 * 24 * H });
    ev(id(302), { ev: "Stop", t: T - 9 * 24 * H + 30 * M });
    // 304: working for 5 min, still now.
    ev(id(304), { ev: "UserPromptSubmit", prompt: "Count the turn still going", t: T - 5 * M });
  }
  await Bun.sleep(2600); // past the 2 s write
  s = await state();
  const exact = { 301: 4 * H, 305: 2 * H, 303: 30 * M };
  check("worked: a turn counts only while it works, not while it waits on a permission", find(s, 301)?.worked === exact[301], find(s, 301)?.worked);
  check("worked: nor while it waits on a question", find(s, 305)?.worked === exact[305], find(s, 305)?.worked);
  check("worked: subagents after the turn ended don't count", find(s, 303)?.worked === exact[303], find(s, 303)?.worked);
  const live1 = find(s, 304)?.worked ?? 0;
  check("worked: a turn working now counts up to now", live1 >= 5 * M && live1 < 7 * M, live1);
  await Bun.sleep(1100);
  ev(id(150), { ev: "SessionStart", t: Date.now() }); // anything, so the state is sent again
  await Bun.sleep(400);
  s = await state();
  check("worked: and grows while it works", (find(s, 304)?.worked ?? 0) > live1, [live1, find(s, 304)?.worked]);
  {
    const h = await history("Count the old turn");
    check("worked: a turn nine days ago is past the last 7 days", h.sessions[0]?.sid === id(302) && !("worked" in h.sessions[0]), h.sessions[0]);
    const top = await (await fetch(`http://127.0.0.1:${PORT}/api/history?limit=200&active=1`)).json();
    const ms = top.sessions.map((x: any) => x.worked);
    const at = (n: number) => top.sessions.findIndex((x: any) => x.sid === id(n));
    check("worked: History's Most active has at most 10, most first, each with its time", top.total === top.sessions.length && top.total <= 10 && top.total >= 4 &&
      ms.every((x: number, i: number) => x > 0 && (i === 0 || ms[i - 1] >= x)) && at(301) >= 0 && at(301) < at(305) && at(305) < at(303) && at(302) < 0, top.sessions.map((x: any) => [x.sid.slice(-3), x.worked]));
    const both = await (await fetch(`http://127.0.0.1:${PORT}/api/history?limit=200&active=1&q=asking`)).json();
    check("worked: Most active and a search together", both.total === 1 && both.sessions[0]?.sid === id(305), both);
    const db = new Database(join(dir, "sessions.db"), { readonly: true });
    const kept = (db.query("SELECT worked FROM sessions WHERE sid = ?").get(id(301)) as { worked: string } | null)?.worked;
    db.close();
    const w = kept ? JSON.parse(kept) : null;
    check("worked: sessions.db keeps times only, per day", !!w && Object.keys(w).every((k) => k === "to" || k === "d") &&
      Object.entries(w.d).every(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && typeof v === "number") && Object.values(w.d as Record<string, number>).reduce((a, b) => a + b, 0) === exact[301], w);
  }

  // 407. A screen ask, live: still working a moment in, needs you past it, working once answered.
  ev(id(407), { ev: "UserPromptSubmit", prompt: "Look at the dialog", t: Date.now() });
  ev(id(407), { ev: "PreToolUse", tool: "mcp__computer-use__request_teach_access", t: Date.now() });
  await Bun.sleep(300);
  s = await state();
  check("407 a screen ask a moment in is still working (one already granted answers at once)", find(s, 407)?.status === "working", find(s, 407));
  await Bun.sleep(4500);
  s = await state();
  check("407 unanswered past that, it needs you", find(s, 407)?.status === "waiting" && find(s, 407)?.needsYou === true && find(s, 407)?.wait === "Wants to guide you on your screen", find(s, 407));
  check("405 asking to take over the screen, unanswered, needs you, in the attention list", find(s, 405)?.status === "waiting" && find(s, 405)?.wait === "Wants to take over your screen" &&
    snap.attention?.some((a: any) => a.sid === id(405)), [find(s, 405), snap.attention?.map((a: any) => a.sid)]);
  check("406 an access granted at once never asked you", find(s, 406)?.status === "working", find(s, 406));
  check("408 a new session offered to you, unchosen, needs you", find(s, 408)?.status === "waiting" && find(s, 408)?.wait === "Asks whether to start a new session" && find(s, 408)?.needsYou === true, find(s, 408));
  check("409 a session it starts on its own doesn't wait on you", find(s, 409)?.status === "working", find(s, 409));
  check("410 a setting to change, unapproved, needs you", find(s, 410)?.status === "waiting" && find(s, 410)?.wait === "Wants to change a setting", find(s, 410));
  ev(id(407), { ev: "PostToolUse", tool: "mcp__computer-use__request_teach_access", t: Date.now() });
  await Bun.sleep(1500);
  s = await state();
  check("407 answered, it works again", find(s, 407)?.status === "working", find(s, 407));

  // The page can't be framed by another page (one click there would land on Allow here).
  {
    const r = await fetch(`http://127.0.0.1:${PORT}/`);
    check("page: no other page may frame it", r.headers.get("content-security-policy") === "frame-ancestors 'none'" && r.headers.get("x-frame-options") === "DENY",
      [r.headers.get("content-security-policy"), r.headers.get("x-frame-options")]);
  }
  // One check at the door: odd fields go, the events still count, and the window keeps working.
  check("412 a field of the wrong type goes, the session still shows", find(s, 412)?.status === "working" && typeof find(s, 412)?.cwd !== "object", find(s, 412));
  check("413 a time hours ahead is brought back to now", find(s, 413) && find(s, 413).last <= Date.now() + 5 * 60_000, find(s, 413)?.last);
  check("414 a time that isn't a number counts as now", !!find(s, 414) && Math.abs(find(s, 414).first - Date.now()) < 120_000, find(s, 414));
  // History: accents and capitals don't matter, and odd numbers don't break it.
  for (const q of ["exito", "ÉXITO", "ñandu", "Nandú"]) check(`history: "${q}" finds "Éxito del plan de Ñandú"`, (await history(q)).sessions.some((x: any) => x.sid === id(411)), q);
  check("415 and 416 are saved, though 416's closing came in odd shapes", (await history("saved beside")).sessions.some((x: any) => x.sid === id(415)) &&
    (await history("odd closing")).sessions.some((x: any) => x.sid === id(416)), [(await history("saved beside")).total, (await history("odd closing")).total]);
  check("417 a session only the app knows is found without accents", (await history("revision del ano")).sessions.some((x: any) => x.sid === id(417)), (await history("revision del ano")).total);
  {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/history?limit=1e999&offset=1e999`);
    check("history: odd limit and offset still answer", r.status === 200 && Array.isArray((await r.json()).sessions), r.status);
  }

  // Insights on the main server: turns stopped with Esc and ended on an API error (no Stop, no time
  // working after the prompt) count, a rate limit as a limit, and answers and permissions from cards.
  {
    const r: any = await (await fetch(`http://127.0.0.1:${PORT}/api/insights?range=day`)).json();
    check("insights: a stopped turn, an API error and a limit count, and acts from the card", r.turns.stopped >= 1 && r.turns.error >= 2 && r.turns.apiLimit >= 1 &&
      r.turns.fromCard >= 1 && r.figures.needs >= 1, r.turns);
  }

  // A restart loses nothing: the week comes back from the database.
  const keyBefore = await readPluginKey(dir);
  server.kill();
  await server.exited;
  // The Claude app starts 745 while the server is down: the next one finds 744 done at its start.
  heldFile(LOCAL745, "Cuaderno 745", id(745));
  ev(id(745), { ev: "UserPromptSubmit", prompt: "Aprobado", t: Date.now() });
  // The app writes 611's note while the server is down: the next one reads it at its start, with
  // the session's time at its last line, 20 s after its turn.
  writeFileSync(join(appDir, `local_${id(611)}.json`), JSON.stringify({
    sessionId: `local_${id(611)}`, cliSessionId: id(611), title: "Shelf 611", originCwd: "/tmp/demo", createdAt: stop611 - 60_000,
    lastActivityAt: stop611, lastTurnEdgeAt: stop611, lastAssistantUuid: "u-last",
    postTurnSummary: { status_category: "review_ready", status_detail: "Some detail", needs_action: "", summarizes_uuid: "u-last" },
  }));
  {
    // What a permission asks lives in memory only: in no file of the server's folder, and in nothing it printed.
    const files = readdirSync(dir).filter((f) => f.startsWith("sessions.db") || f.endsWith(".log") || f.endsWith(".jsonl"));
    const holding = files.filter((f) => readFileSync(join(dir, f), "latin1").includes(SECRET_WHAT));
    check("permit: what it asks reaches neither sessions.db nor the log", files.some((f) => f === "sessions.db") && holding.length === 0 && !serverOutput.includes(SECRET_WHAT), holding);
    const advice = files.filter((f) => !/^t\d+\.jsonl$/.test(f) && readFileSync(join(dir, f), "latin1").includes(SECRET_ADVICE));
    check("advisor: what the session asks and the answer reach no file of the server's", advice.length === 0 && files.includes("sessions.db"), advice);
    // How far each transcript was read is kept with the model.
    const db = new Database(join(dir, "sessions.db"), { readonly: true });
    const row = (n: number) => db.query("SELECT advisor, advisor_read FROM sessions WHERE sid = ?").get(id(n)) as { advisor: string | null; advisor_read: number | null } | null;
    const kept = { 200: row(200), 198: row(198), 202: row(202), 197: row(197) };
    db.close();
    check("200 sessions.db keeps the model and how far its transcript was read: all of it", kept[200]?.advisor === "claude-fable-5-2" && kept[200]?.advisor_read === statSync(tp200).size, kept[200]);
    check("198 and 202 turned off: sessions.db keeps no model, with how far it read", kept[198]?.advisor === null && kept[198]?.advisor_read === statSync(join(dir, "t198.jsonl")).size &&
      kept[202]?.advisor === null && kept[202]?.advisor_read === statSync(join(dir, "t202.jsonl")).size, [kept[198], kept[202]]);
    check("advisor: sessions.db keeps only a model name and a number", Object.values(kept).every((r) => r && (r.advisor === null || /^claude-[a-z0-9.-]+$/.test(r.advisor)) && Number.isInteger(r.advisor_read)), kept);
  }
  // 200's row turning the advisor on becomes a line of the same length that says nothing: a
  // restart that read the transcript from the start again would lose the chip.
  {
    const text = readFileSync(tp200, "latin1");
    const at = text.indexOf(declared200);
    const blank = JSON.stringify({ type: "x", pad: "" });
    const same = blank.slice(0, -2) + "z".repeat(declared200.length - blank.length) + '"}';
    check("200 the row turning it on is overwritten in place", at > 0 && same.length === declared200.length);
    const fd = openSync(tp200, "r+");
    writeSync(fd, Buffer.from(same), 0, same.length, at);
    closeSync(fd);
  }
  {
    // 644 as a version from before the reminder rule left it: asking what the app's note says.
    const db = new Database(join(dir, "sessions.db"));
    db.query("UPDATE sessions SET outcome = 'asks', ask = 'Say which color the pots get' WHERE sid = ?").run(id(644));
    db.close();
  }
  rmSync(tp195); // so after the restart, 195's advisor can only come from sessions.db
  server = start();
  s = await state();
  {
    let k = await readPluginKey(dir);
    for (let i = 0; i < 50 && k === keyBefore; i++) { await Bun.sleep(100); k = await readPluginKey(dir); }
    check("keys: a restart writes a new plugin key, in the same mode", k !== keyBefore && /^[0-9a-f]{64}$/.test(k) && (statSync(join(dir, "plugin.key")).mode & 0o777) === 0o600, [k.length]);
    const asKey = (key: string) => { const n = makeNonce(); return fetch(`http://127.0.0.1:${PORT}/api/answer/not-a-session/next`, { headers: { "x-csm": "1", "x-csm-nonce": n, "x-csm-plugin": pluginProofOf(key, n) } }); };
    check("keys: a proof made with the old plugin key no longer works, one with the new key does", (await asKey(keyBefore)).status === 403 && (await asKey(k)).status === 404);
  }
  // The Claude app writes 147's file again after the restart (its last activity moves on):
  // the note is read again, and must not undo the box's question.
  {
    const f = join(appDir, `local_${id(147)}.json`);
    const j = JSON.parse(readFileSync(f, "utf8"));
    writeFileSync(f, JSON.stringify({ ...j, lastActivityAt: j.lastActivityAt + 1000, lastTurnEdgeAt: j.lastTurnEdgeAt + 1000 }));
    await Bun.sleep(4000);
    s = await state();
  }
  check("pin: after a restart, the pins are still there", find(s, 5)?.pinned === true && !find(s, 13)?.pinned && JSON.stringify([...(snap.pins ?? [])].sort()) === JSON.stringify([id(5), id(991)]), snap.pins);
  check("15 after a restart, the permission mode is still there", find(s, 15)?.pm === "plan", find(s, 15)?.pm);
  check("744 after a restart, the session it sent you to started meanwhile: done", find(s, 744)?.status === "done" && find(s, 744)?.needsYou === false, find(s, 744));
  check("740 and 742 after a restart, still done", [740, 742].every((n) => find(s, n)?.status === "done" && find(s, n)?.needsYou === false),
    [740, 742].map((n) => [n, find(s, n)?.status]));
  check("644 a card an older version left asking is done after a restart, and 645 still is; 646 still asks",
    [644, 645].every((n) => find(s, n)?.status === "done" && find(s, n)?.needsYou === false) && find(s, 646)?.status === "asks", [644, 645, 646].map((n) => [find(s, n)?.status, find(s, n)?.ask]));
  check("724 after a restart, the step handed to Loom stays done", find(s, 724)?.status === "done" && find(s, 724)?.needsYou === false, find(s, 724));
  {
    const db = new Database(join(dir, "sessions.db"), { readonly: true });
    const relayOf = (n: number) => (db.query("SELECT relay FROM sessions WHERE sid = ?").get(id(n)) as { relay: string | null } | null)?.relay;
    const relay = relayOf(720), relay722 = relayOf(722);
    const openWaits = db.query("SELECT sid, at FROM waits WHERE sid = ? AND ms IS NULL").all(id(724));
    db.close();
    const h = relay ? JSON.parse(relay).h : null, h722 = relay722 ? JSON.parse(relay722).h : null;
    check("720 sessions.db keeps the hand-off: whose it is now, the turn's start and when the message got there", Array.isArray(h) && h[0] === id(721) && typeof h[1] === "number" && typeof h[2] === "number", relay);
    check("722 the app's note handed the step to Kiln, which got the message: back here only because Kiln stopped", Array.isArray(h722) && h722[0] === id(723) && typeof h722[2] === "number", relay722);
    // (720's step came back once a restart found Shed working with no process: idle, it stopped without asking.)
    check("724 done for good leaves no needs-you time open in Insights", openWaits.length === 0, openWaits);
  }
  check("after a restart, the question is still there", find(s, 15)?.status === "asks" && /me falta saber/.test(find(s, 15)?.ask ?? ""), find(s, 15));
  check("611 a note that comes after a restart applies, though a line after the turn moved the session's time on",
    find(s, 611)?.status === "done" && !find(s, 611)?.needsYou, find(s, 611));
  check("after a restart, the questions the app still marks are still there, and 600 is still done",
    [602, 604, 610].every((n) => find(s, n)?.status === "asks" && find(s, n)?.needsYou === true) && find(s, 600)?.status === "done" && find(s, 603)?.needsYou === false,
    [602, 604, 610, 600, 603].map((n) => [n, find(s, n)?.status, find(s, n)?.needsYou]));
  check("19 after a restart, the run still knows its task", (await history("Weekday digest")).sessions.find((x: any) => x.sid === id(19))?.task === "t-digest");
  check("28 after a restart, the wakeup is still there", find(s, 28)?.reminder?.at === later, find(s, 28)?.reminder);
  check("33 after a restart, All Sessions still knows the tasks it set up",
    (await history("noon check")).sessions.find((x: any) => x.sid === id(33))?.made?.length === 2);
  check("usage: an older, lower share for the same week doesn't take the week back", snap.usage?.week?.pct === 45 && !snap.usage.week.samples.some((x: number[]) => x[1] === 12), snap.usage?.week);
  // Past the week's reset, the week starts again at 0%, with its next reset a week on, until the
  // next reading: the tile stays and goes to the new week.
  {
    const past = Date.now() - 60_000;
    writeFileSync(join(dir, "usage.json"), JSON.stringify({ at: Date.now() / 1000, week: { used_percentage: 91, resets_at: past / 1000 }, five_hour: null })); // the held reading's reset has gone by
    let w: any;
    for (let i = 0; i < 40; i++) {
      await state();
      w = snap.usage?.week;
      if (w?.rolled) break;
      await Bun.sleep(200);
    }
    check("usage: past the week's reset, it starts again at 0% with the next reset a week on, until the next reading",
      w?.rolled === true && w.pct === 0 && Math.abs(w.resets - (past + 7 * 86400_000)) < 2000 && w.samples?.length === 0 && w.refills?.length === 0, w);
  }
  // A limit reset: the share drops far under the week's top while the week keeps its reset time.
  // The drop alone isn't shown; a second reading confirms it, and the history keeps both.
  {
    const resetsAt = Math.floor(Date.now() / 1000) + 2 * 86400;
    const t = Date.now();
    const put = (at: number, pct: number) =>
      writeFileSync(join(dir, "usage.json"), JSON.stringify({ at: at / 1000, week: { used_percentage: pct, resets_at: resetsAt }, five_hour: null }));
    const until = async (ok: (w: any) => boolean) => {
      for (let i = 0; i < 40; i++) {
        await state();
        if (ok(snap.usage?.week)) break;
        await Bun.sleep(200);
      }
      return snap.usage?.week;
    };
    put(t, 70);
    await until((w) => w?.pct === 70 && !w.rolled);
    put(t + 1000, 4);
    await Bun.sleep(6500); // read by now: the server reads the usage every 6 s too, in case a file event is missed
    await state();
    const held = snap.usage?.week;
    put(t + 2 * 60_000, 7);
    const w = await until((w) => w?.pct === 7);
    const lines = readFileSync(join(dir, "usage-history.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.resets === resetsAt * 1000);
    check("usage: a limit reset waits for a second reading, then the week has a refill and the new allowance's share",
      held?.pct === 70 && held.refills?.length === 0 && w?.pct === 7 && w.refills?.length === 1 && w.refills[0].before === 70 &&
      Math.abs(w.refills[0].at - (t + 1000)) < 2 && JSON.stringify(lines.map((r) => r.pct)) === "[70,4,7]",
      { held, w, lines });
  }
  check("145 after a restart, its side session's question still shows only there", find(s, 145)?.status === "done" && find(s, 145)?.needsYou === false && find(s, 146)?.status === "asks", [find(s, 145), find(s, 146)]);
  check("87 after a restart, a question it passes on still shows only in its session", find(s, 87)?.status === "done" && find(s, 88)?.status === "asks", [find(s, 87), find(s, 88)]);
  check("120 after a restart, the answered pick stays answered", find(s, 120)?.status === "done" && find(s, 120)?.needsYou === false, find(s, 120));
  check("147 after a restart, a next-step box that asks still asks, whatever the app's note says", find(s, 147)?.status === "asks" && find(s, 147)?.needsYou === true, find(s, 147));
  check("785 after a restart, the held buttons come back from the transcript, and 786 and 787 still have none",
    JSON.stringify(find(s, 785)?.answers) === JSON.stringify([{ label: "Order them" }, { label: "Wait" }]) && !find(s, 786)?.answers && !find(s, 787)?.answers,
    [find(s, 785)?.answers, find(s, 786)?.answers, find(s, 787)?.answers]);
  check("135 after a restart, the buttons come back from the transcript", JSON.stringify(find(s, 135)?.answers) === JSON.stringify([{ label: "Yes, post it" }, { label: "Verify", app: "verify" }]) &&
    find(s, 135)?.canAnswer === false && find(s, 135)?.status === "asks", find(s, 135));
  check("195 after a restart, the advisor comes back from sessions.db", find(s, 195)?.advisor?.model === "claude-fable-5-2", find(s, 195));
  {
    await Bun.sleep(1500); // the first passes have had their time
    const again = await state();
    check("200 after a restart, its transcript isn't read from the start again: the chip stays", find(again, 200)?.advisor?.model === "claude-fable-5-2", find(again, 200));
    check("197 and 201 after a restart, the chips stay", find(again, 197)?.advisor?.model === "claude-fable-5-2" && find(again, 201)?.advisor?.model === "claude-opus-5-5", [find(again, 197), find(again, 201)]);
    check("198 and 202 after a restart, turned off stays off", find(again, 198) && !find(again, 198)?.advisor && find(again, 202) && !find(again, 202)?.advisor, [find(again, 198), find(again, 202)]);
  }
  check("after a restart, the recap is still there", find(s, 5)?.title !== undefined && find(s, 13)?.status === "error", [find(s, 5), find(s, 13)]);
  check("worked: after a restart, the same time, not counted twice", find(s, 301)?.worked === exact[301] && find(s, 305)?.worked === exact[305] && find(s, 303)?.worked === exact[303],
    [find(s, 301)?.worked, find(s, 305)?.worked, find(s, 303)?.worked]);
  // 304 has no process to check, so a restart takes it as no longer working (as for its status):
  // its time stops at its last event, the prompt, and nothing more is added while it sits.
  check("worked: after a restart, a turn no process carries on stops at its last event", find(s, 304)?.status !== "working" && !find(s, 304)?.worked, find(s, 304));
  {
    await Bun.sleep(2600); // past the 2 s write
    const db = new Database(join(dir, "sessions.db"), { readonly: true });
    const kept = (db.query("SELECT worked FROM sessions WHERE sid = ?").get(id(304)) as { worked: string } | null)?.worked;
    db.close();
    check("worked: and its row no longer holds the turn's start, so a later restart adds nothing", !!kept && !("from" in JSON.parse(kept)), kept);
  }
  // Where reading stopped is lost: the log's tail is read again over sessions.db, and nothing counts twice.
  server.kill();
  await server.exited;
  forgetPosition(dir);
  const tailFrom = serverOutput.length;
  server = start();
  s = await state();
  check("worked: with where it stopped forgotten, the log's tail is read again", readTail(tailFrom), serverOutput.slice(tailFrom, tailFrom + 300));
  check("worked: the whole log read again over sessions.db counts nothing twice", find(s, 301)?.worked === exact[301] && find(s, 305)?.worked === exact[305] && find(s, 303)?.worked === exact[303] &&
    (find(s, 304)?.worked ?? 0) >= 5 * M && (find(s, 304)?.worked ?? 0) < 9 * M, [find(s, 301)?.worked, find(s, 305)?.worked, find(s, 303)?.worked, find(s, 304)?.worked]);
  ev(id(304), { ev: "Stop", t: Date.now() });
  await Bun.sleep(2600);
  s = await state();
  const ended = find(s, 304)?.worked ?? 0;
  await Bun.sleep(1000);
  ev(id(150), { ev: "SessionStart", t: Date.now() });
  await Bun.sleep(400);
  s = await state();
  check("worked: once its turn ends, it stops growing", ended >= 5 * M && find(s, 304)?.worked === ended, [ended, find(s, 304)?.worked]);

  // A sessions.db that isn't a database is moved aside as sessions.db.bad, and the server starts fresh.
  server.kill();
  await server.exited;
  writeFileSync(join(bad, "sessions.db"), "not a database, ".repeat(400));
  writeFileSync(join(bad, "events.jsonl"), JSON.stringify({ t: Date.now(), sid: id(147), cwd: "/tmp/demo", ev: "UserPromptSubmit", prompt: "Fresh start" }) + "\n");
  server = start(bad);
  const up = await state().catch(() => null);
  check("a garbage sessions.db: the server starts fresh and keeps it aside", find(up ?? [], 147)?.status === "working" &&
    existsSync(join(bad, "sessions.db.bad")) && (await history()).sessions?.some((x: any) => x.sid === id(147)), up && find(up, 147));

  // 760–764. sessions.db busy, then the server killed: where reading the log stopped is written
  // with the rows it covers, so nothing read while sessions.db refused writes is lost. Meanwhile
  // the page stays quick (a write waits a moment only, then is tried again) and History and
  // Insights answer. A stop folds the write-ahead log into sessions.db.
  server.kill();
  await server.exited;
  {
    const ldir = mkdtempSync(join(tmpdir(), "csm-test-lock-"));
    const L = join(ldir, "events.jsonl");
    const add = (n: number, e: object) => appendFileSync(L, JSON.stringify({ sid: id(n), cwd: "/tmp/demo", t: Date.now(), ...e }) + "\n");
    add(760, { ev: "UserPromptSubmit", prompt: "Sort the seed packets" });
    server = start(ldir);
    await state();
    await Bun.sleep(2600); // 760 is written, with where reading stopped
    const lock = new Database(join(ldir, "sessions.db"));
    lock.exec("PRAGMA busy_timeout = 5000");
    lock.exec("BEGIN IMMEDIATE"); // holds the write lock until the rollback below
    for (const n of [761, 762, 763]) add(n, { ev: "UserPromptSubmit", prompt: `Label the jars, shelf ${n - 760}` });
    let worst = 0;
    let seen = false;
    for (const until = Date.now() + 9000; Date.now() < until; ) { // past several writes and retries
      const t0 = performance.now();
      const st = await state();
      worst = Math.max(worst, performance.now() - t0);
      seen ||= [761, 762, 763].every((n) => find(st, n));
      await Bun.sleep(200);
    }
    check("761 sessions.db busy: the new sessions show anyway", seen);
    check("762 sessions.db busy: the page answers quickly", worst < 1500, Math.round(worst));
    const hist = await fetch(`http://127.0.0.1:${PORT}/api/history?limit=50`);
    check("763 sessions.db busy: History answers", hist.status === 200 && (await hist.json()).sessions?.some((x: any) => x.sid === id(760)), hist.status);
    const insi = await fetch(`http://127.0.0.1:${PORT}/api/insights?range=day`);
    check("763 sessions.db busy: Insights answers", insi.status === 200, insi.status);
    server.kill(9); // a crash, with nothing written since the lock
    await server.exited;
    lock.exec("ROLLBACK");
    lock.close();
    const crashFrom = serverOutput.length;
    server = start(ldir);
    const back = await state();
    check("760 after a crash while sessions.db was busy, nothing read meanwhile is lost", [760, 761, 762, 763].every((n) => find(back, n)), back.map((x: any) => x.sid.slice(-3)));
    check("760 and the start reads on from where sessions.db says it stopped, with no file of its own", serverOutput.slice(crashFrom).includes("the log read from where it stopped") && !existsSync(join(ldir, "events.pos.json")),
      serverOutput.slice(crashFrom, crashFrom + 200));
    await Bun.sleep(2600);
    server.kill(); // SIGTERM, as the app stops it
    await server.exited;
    const copy = mkdtempSync(join(tmpdir(), "csm-test-copy-"));
    writeFileSync(join(copy, "sessions.db"), readFileSync(join(ldir, "sessions.db")));
    const alone = new Database(join(copy, "sessions.db"));
    const kept = (alone.query(`SELECT count(*) AS n FROM sessions WHERE sid IN (${[760, 761, 762, 763].map((x) => `'${id(x)}'`).join(", ")})`).get() as any).n;
    alone.close();
    const wal = existsSync(join(ldir, "sessions.db-wal")) ? statSync(join(ldir, "sessions.db-wal")).size : 0;
    check("764 a stop folds the write-ahead log in: sessions.db alone holds every row", kept === 4 && wal === 0, [kept, wal]);
    // 768. An update from a version that kept where it stopped in events.pos.json: the first start
    // reads on from there, then sessions.db keeps it and the old file goes.
    const pd = new Database(join(ldir, "sessions.db"));
    const pos = (pd.query("SELECT value FROM meta WHERE key = 'log_pos'").get() as any)?.value;
    pd.query("DELETE FROM meta WHERE key = 'log_pos'").run();
    pd.close();
    writeFileSync(join(ldir, "events.pos.json"), String(pos));
    add(768, { ev: "UserPromptSubmit", prompt: "Oil the gate hinges" });
    const upFrom = serverOutput.length;
    server = start(ldir);
    const up = await state();
    await Bun.sleep(500);
    const pd2 = new Database(join(ldir, "sessions.db"), { readonly: true });
    const kept2 = (pd2.query("SELECT value FROM meta WHERE key = 'log_pos'").get() as any)?.value;
    pd2.close();
    check("768 after an update, the log is read on from the old file's position; then sessions.db keeps it and the file goes",
      typeof pos === "string" && serverOutput.slice(upFrom).includes("the log read from where it stopped") && !!find(up, 768) && !existsSync(join(ldir, "events.pos.json")) && typeof kept2 === "string",
      [typeof pos, serverOutput.slice(upFrom, upFrom + 200), existsSync(join(ldir, "events.pos.json")), typeof kept2]);
    server.kill();
    await server.exited;
  }

  // 765–767. sessions.db can't be used (a folder in its place): the server runs on with History in
  // memory and the page says why; once it can be used, the server stops so the app starts it again.
  {
    const mdir = mkdtempSync(join(tmpdir(), "csm-test-mem-"));
    mkdirSync(join(mdir, "sessions.db"));
    const mlog = join(mdir, "events.jsonl");
    writeFileSync(mlog, JSON.stringify({ sid: id(765), cwd: "/tmp/demo", t: Date.now(), ev: "UserPromptSubmit", prompt: "Water the ferns" }) + "\n");
    // An older version's position file, at the log's end: with nothing loaded from sessions.db,
    // the start reads the log's tail anyway, so 765 still shows.
    const mb = readFileSync(mlog);
    writeFileSync(join(mdir, "events.pos.json"), JSON.stringify({ ino: statSync(mlog).ino, offset: mb.length, tail: mb.subarray(Math.max(0, mb.length - 64)).toString("base64") }));
    server = start(mdir, { CSM_DB_RETRY_MS: "1000", CSM_PARENT_PID: String(process.pid) });
    const st = await state();
    check("765 sessions.db can't be used: the server starts with its sessions and says History isn't saved", !!find(st, 765) && String(snap?.storage).startsWith("sessions.db can't be used: "), snap?.storage);
    const mh = await fetch(`http://127.0.0.1:${PORT}/api/history?limit=50`);
    check("766 sessions.db can't be used: History answers from memory", mh.status === 200 && (await mh.json()).sessions?.some((x: any) => x.sid === id(765)), mh.status);
    rmSync(join(mdir, "sessions.db"), { recursive: true });
    const code = await Promise.race([server.exited, Bun.sleep(8000).then(() => "still running")]);
    check("767 once sessions.db can be used, the server stops for the app to start it again", code === 4, code);
    server = start(mdir);
    const again = await state();
    check("767 started again, it saves History and says nothing", !!find(again, 765) && !snap?.storage && statSync(join(mdir, "sessions.db")).isFile(), snap?.storage);
  }

  // Working times filled in once from the log, for the turns read before counting began. 401 had
  // a turn counted live (30 min) and an older one only the log has (1 h, in events.1.jsonl); 402
  // has a row and a turn only in events.1.jsonl (1 h); 403 is only in the log, with no row.
  server.kill();
  await server.exited;
  {
    const H = 3_600_000, M = 60_000, T = Date.now();
    const line = (sid: string, e: object) => JSON.stringify({ sid, cwd: "/tmp/demo", ...e }) + "\n";
    // First run: counting is on from the start; only 401's recent turn and 402's start are in the log.
    writeFileSync(join(fill, "events.jsonl"), line(id(402), { ev: "SessionStart", t: T - 6 * H }) + line(id(404), { ev: "SessionStart", t: T - 4 * H }) +
      line(id(401), { ev: "UserPromptSubmit", prompt: "Fill the counts", t: T - 3 * H }) + line(id(401), { ev: "Stop", t: T - 3 * H + 30 * M }));
    server = start(fill);
    await state();
    await Bun.sleep(3000); // the fill runs a second after the start, then the 2 s write
    let f = await state();
    check("fill: counted live, 401 has its 30 min", find(f, 401)?.worked === 30 * M && !find(f, 402)?.worked, [find(f, 401)?.worked, find(f, 402)?.worked]);
    server.kill();
    await server.exited;
    // As on a Mac where counting came later: the fill hasn't run, and older lines are in events.1.jsonl,
    // with a broken one. Where reading stopped stays put, so the start reads nothing new.
    {
      const db = new Database(join(fill, "sessions.db"));
      db.exec("PRAGMA busy_timeout = 5000");
      check("fill: the first run marked it done", !!db.query("SELECT 1 FROM meta WHERE key = 'worked_backfill'").get());
      db.exec("DELETE FROM meta");
      db.close();
    }
    writeFileSync(join(fill, "events.1.jsonl"),
      line(id(401), { ev: "UserPromptSubmit", prompt: "Fill the counts", t: T - 30 * H }) + "{not json\n" +
      line(id(401), { ev: "PreToolUse", tool: "Bash", d: "Build", t: T - 30 * H + 1000 }) +
      line(id(401), { ev: "Notification", nt: "permission_prompt", msg: "Claude needs your permission to use Bash", t: T - 29.5 * H }) +
      line(id(401), { ev: "PreToolUse", tool: "Bash", d: "Build", t: T - 29 * H }) + // 30 min, a wait of 30 min, then 30 min
      line(id(401), { ev: "Stop", t: T - 28.5 * H }) +
      line(id(402), { ev: "UserPromptSubmit", prompt: "Fill the other", t: T - 20 * H }) +
      line(id(402), { ev: "PreToolUse", tool: "Read", agent: "helper-9", t: T - 19.8 * H }) +
      line(id(402), { ev: "Stop", t: T - 19 * H }) +
      line(id(402), { ev: "PostToolUse", tool: "Read", agent: "helper-9", t: T - 18 * H }) + // a subagent after the turn: nothing
      line(id(403), { ev: "UserPromptSubmit", prompt: "No row for me", t: T - 10 * H }) + line(id(403), { ev: "Stop", t: T - 9 * H }) +
      // 404: stopped with Esc while a tool ran (no PostToolUse), the session closed 10 h later.
      line(id(404), { ev: "UserPromptSubmit", prompt: "Stopped mid-tool", t: T - 15 * H }) + line(id(404), { ev: "PreToolUse", tool: "Bash", d: "Build", t: T - 15 * H + 1000 }) +
      line(id(404), { ev: "SessionEnd", t: T - 5 * H }));
    server = start(fill);
    await state();
    await Bun.sleep(3000);
    f = await state();
    check("fill: the log's older turns fill the counts once, events.1.jsonl included", find(f, 402)?.worked === H, find(f, 402)?.worked);
    check("fill: a session counted live keeps its live part, and the total is the fill plus it, no overlap", find(f, 401)?.worked === H + 30 * M, find(f, 401)?.worked);
    check("fill: a turn stopped mid-tool ends at its last event when the session closes, not hours later", (find(f, 404)?.worked ?? 0) <= 1000, find(f, 404)?.worked);
    {
      const db = new Database(join(fill, "sessions.db"), { readonly: true });
      const none = db.query("SELECT sid FROM sessions WHERE sid = ?").get(id(403));
      const row = (db.query("SELECT worked FROM sessions WHERE sid = ?").get(id(402)) as { worked: string } | null)?.worked;
      db.close();
      check("fill: a session with no row gets nothing, and the totals are in sessions.db", !none && !!row && Object.values(JSON.parse(row).d as Record<string, number>).reduce((a, b) => a + b, 0) === H, [none, row]);
    }
    // Live counting goes on after it: 401 works 10 min more (one clock reading for both ends, or a
    // millisecond between two readings makes it 10 min and 1 ms).
    const t401 = Date.now();
    appendFileSync(join(fill, "events.jsonl"), line(id(401), { ev: "UserPromptSubmit", prompt: "One more", t: t401 - 10 * M }) + line(id(401), { ev: "Stop", t: t401 }));
    await Bun.sleep(2600);
    f = await state();
    check("fill: live counting adds on top of it", find(f, 401)?.worked === H + 40 * M, find(f, 401)?.worked);
    server.kill();
    await server.exited;
    forgetPosition(fill); // and the whole log is read again too
    const fillFrom = serverOutput.length;
    server = start(fill);
    await state();
    check("fill: with where it stopped forgotten, the log's tail is read again", readTail(fillFrom), serverOutput.slice(fillFrom, fillFrom + 300));
    await Bun.sleep(3000);
    f = await state();
    check("fill: a restart doesn't add it again", find(f, 401)?.worked === H + 40 * M && find(f, 402)?.worked === H, [find(f, 401)?.worked, find(f, 402)?.worked]);
  }

  // 520–529. Insights on a server of its own: working time, turns and needs-you times from the
  // hook's lines, tokens from made-up transcripts with Count tokens on, read again after a restart
  // with the whole log, and nothing read with the setting off.
  {
    server.kill();
    await server.exited;
    const idir = mkdtempSync(join(tmpdir(), "csm-test-insights-"));
    const ilog = join(idir, "events.jsonl");
    writeFileSync(ilog, "");
    const H = 3_600_000, M = 60_000, T = Date.now();
    const proj = join(idir, "no-projects", "-made-up-orchard"); // start() points CSM_PROJECTS here
    mkdirSync(join(proj, id(520), "subagents", "workflows", "wf_520"), { recursive: true });
    const usage = (o: number, i = 0, w = 0, r = 0) => ({ output_tokens: o, input_tokens: i, cache_creation_input_tokens: w, cache_read_input_tokens: r });
    const row = (mid: string, sid: string, t: number, u: object, model = "claude-opus-5-5") =>
      ({ type: "assistant", sessionId: sid, timestamp: new Date(t).toISOString(), message: { id: mid, model, usage: u, content: [{ type: "text", text: "Made-up reply." }] } });
    const jsonl = (rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
    // 520: a reply over two rows, and one with an advisor's part; its subagent and a workflow agent.
    writeFileSync(join(proj, `${id(520)}.jsonl`), jsonl([
      { type: "user", message: { content: "Plan the orchard rows" } },
      row("msg_i1", id(520), T - 3 * H, usage(100, 10, 1000, 5000)), row("msg_i1", id(520), T - 3 * H, usage(100, 10, 1000, 5000)),
      row("msg_i2", id(520), T - 2 * H, { ...usage(47, 3, 0, 900), iterations: [{ type: "message", ...usage(40, 2, 0, 800) }, { type: "advisor_message", model: "claude-fable-5-2", ...usage(7, 1, 0, 100) }] }),
    ]));
    writeFileSync(join(proj, id(520), "subagents", "agent-i3.jsonl"), jsonl([row("msg_i3", id(520), T - 2 * H, usage(30, 1, 0, 0), "claude-sonnet-5-5")]));
    writeFileSync(join(proj, id(520), "subagents", "workflows", "wf_520", "agent-i4.jsonl"), jsonl([row("msg_i4", id(520), T - H, usage(20, 1, 0, 0), "claude-sonnet-5-5")]));
    // 521: a session resumed from 520, whose file starts with 520's rows copied, then its own reply.
    const tp521 = join(proj, `${id(521)}.jsonl`);
    writeFileSync(tp521, jsonl([row("msg_i1", id(520), T - 3 * H, usage(100, 10, 1000, 5000)), row("msg_i5", id(521), T - 30 * M, usage(5, 1, 0, 0))]));
    const outAll = 100 + 40 + 7 + 30 + 20 + 5;
    const iev = (sid: string, e: object) => appendFileSync(ilog, JSON.stringify({ sid, cwd: "/tmp/orchard", ...e }) + "\n");
    // 522: a turn of exactly an hour, across an hour's start. 523: a question 10 minutes ago.
    iev(id(522), { ev: "UserPromptSubmit", prompt: "Prune the rows", t: T - 90 * M });
    iev(id(522), { ev: "Stop", t: T - 30 * M });
    iev(id(523), { ev: "UserPromptSubmit", prompt: "Pick the apple variety", t: T - 15 * M, cwd: "/tmp/cider" });
    iev(id(523), { ev: "PreToolUse", tool: "mcp__ccd_turn__wrap_up", x: { recap: "Two varieties fit.", ask: "Which one should I order?" }, t: T - 10 * M - 1, cwd: "/tmp/cider" });
    iev(id(523), { ev: "Stop", t: T - 10 * M, cwd: "/tmp/cider" });
    server = start(idir, { CSM_TOKENS: "1" });
    await state();
    const ins = async (range = "day") => (await fetch(`http://127.0.0.1:${PORT}/api/insights?range=${range}`)).json() as Promise<any>;
    let r: any = null;
    for (let i = 0; i < 40; i++) { r = await ins(); if (r.figures.out === outAll && !r.tokens.filling && r.figures.needs === 1) break; await Bun.sleep(250); }
    check("520 tokens: each reply once (over rows, across files), the advisor's part under its model, subagents and workflow agents read",
      r.figures.out === outAll && r.figures.inp === 10 + 2 + 1 + 1 + 1 + 1 && r.figures.cacheWrite === 1000 && r.figures.cacheRead === 5000 + 800 + 100 &&
      r.models.find((m: any) => m.model === "claude-fable-5-2")?.tok[0] === 7 && r.models.find((m: any) => m.model === "claude-sonnet-5-5")?.tok[0] === 50, r.figures);
    check("521 a resumed session's copied rows count once, for the session they came from",
      r.top[0]?.sid === id(520) && r.top.find((x: any) => x.sid === id(521))?.tokens === 6 && r.tokens.on === true && r.tokens.since > 0 && r.tokens.filling === false, r.top);
    check("520 the fill says when it starts and ends", serverOutput.includes("count tokens on") && /tokens: read \d+ transcripts on disk, \d+ replies/.test(serverOutput), serverOutput.split("\n").filter((l) => l.includes("tokens")));
    check("522 a turn of an hour across an hour's start: an hour working, by its project; 523's five minutes beside it", r.figures.workMs === H + 5 * M &&
      JSON.stringify(r.projects) === JSON.stringify([{ name: "orchard", workMs: H }, { name: "cider", workMs: 5 * M }]) && r.turns.done === 1 && r.turns.asks === 1 &&
      r.effort.none === H + 5 * M && r.heat.flat().filter((x: number) => x > 0).length >= 2, [r.figures.workMs, r.projects, r.turns]);
    // 523 is answered with a prompt 4 minutes ago: its wait is 6 minutes.
    iev(id(523), { ev: "UserPromptSubmit", prompt: "The crisp one", t: T - 4 * M });
    for (let i = 0; i < 30; i++) { r = await ins(); if (r.figures.waitMs === 6 * M) break; await Bun.sleep(200); }
    check("523 a question's wait ends at your prompt, in the prompt's own time", r.figures.needs === 1 && r.figures.waitMs === 6 * M && r.figures.longestWaitMs === 6 * M, r.figures);
    // A live reply: 521's file grows while the server runs.
    appendFileSync(tp521, jsonl([row("msg_i6", id(521), Date.now(), usage(11, 0, 0, 0))]));
    iev(id(521), { ev: "UserPromptSubmit", prompt: "One more row", t: Date.now() - 1000, tp: tp521 });
    for (let i = 0; i < 30; i++) { r = await ins(); if (r.figures.out === outAll + 11) break; await Bun.sleep(250); }
    check("521 a live session's new reply is read as its file grows", r.figures.out === outAll + 11, r.figures.out);
    // Their turns end, so the numbers below stand still.
    iev(id(523), { ev: "Stop", t: T - 2 * M, cwd: "/tmp/cider" });
    iev(id(521), { ev: "Stop", t: Date.now() });
    for (let i = 0; i < 20; i++) { r = await ins(); if (r.turns.done === 3) break; await Bun.sleep(200); }
    for (const range of ["day", "week", "month"]) {
      const x = await ins(range);
      const n = range === "day" ? 8 : range === "week" ? 7 : 30;
      check(`529 the ${range}'s reply: the contract's shape, and its last block is the figures`,
        x.range === range && x.to === x.now && x.now - x.from === { day: 1, week: 7, month: 30 }[range]! * 24 * H && x.blocks.starts.length === 8 && x.blocks.starts[7] === x.from &&
        x.blocks.workMs[7] === x.figures.workMs && x.blocks.needs[7] === x.figures.needs && x.blocks.waitMs[7] === x.figures.waitMs && x.blocks.out[7] === x.figures.out &&
        x.time.length === n && x.time.reduce((a: number, b: any) => a + b.needs, 0) === x.figures.needs &&
        x.heat.length === 7 && x.heat.every((h: number[]) => h.length === 24) && x.heat.flat().reduce((a: number, b: number) => a + b, 0) === x.figures.workMs &&
        x.conc.length === 24 && Array.isArray(x.models) && Array.isArray(x.projects) && Array.isArray(x.top) && Array.isArray(x.tasks) &&
        ["low", "medium", "high", "xhigh", "max", "none"].every((k) => typeof x.effort[k] === "number") && typeof x.settings.fastMs === "number" &&
        Array.isArray(x.plan.weeks) && Array.isArray(x.plan.samples) && typeof x.since === "number", { range, blocks: x.blocks, figures: x.figures });
    }
    check("529 an unknown range is refused", (await fetch(`http://127.0.0.1:${PORT}/api/insights?range=year`)).status === 400 &&
      (await fetch(`http://127.0.0.1:${PORT}/api/insights?range=toString`)).status === 400);
    const before = await ins();
    // The whole log read again over sessions.db, and every file looked at again: nothing counts twice.
    server.kill();
    await server.exited;
    forgetPosition(idir);
    serverOutput = "";
    server = start(idir, { CSM_TOKENS: "1" });
    await state();
    check("524 with where it stopped forgotten, the log's tail is read again", readTail(0), serverOutput.slice(0, 300));
    for (let i = 0; i < 30; i++) { r = await ins(); if (/tokens: read/.test(serverOutput)) break; await Bun.sleep(250); }
    await Bun.sleep(500);
    r = await ins();
    const same = (k: string) => r.figures[k] === before.figures[k];
    check("524 after a restart that reads the whole log and every file again, the same numbers",
      ["workMs", "needs", "waitMs", "out", "inp", "cacheWrite", "cacheRead"].every(same) && r.turns.done === before.turns.done && r.turns.asks === before.turns.asks,
      [r.figures, before.figures, r.turns, before.turns]);
    // Count tokens off: no token numbers, and the transcripts aren't read (a new reply stays unread).
    server.kill();
    await server.exited;
    appendFileSync(tp521, jsonl([row("msg_i7", id(521), Date.now(), usage(13, 0, 0, 0))]));
    const offBefore = (() => { const d = new Database(join(idir, "sessions.db"), { readonly: true }); try { return d.query("SELECT path, off FROM tfiles ORDER BY path").all(); } finally { d.close(); } })();
    serverOutput = "";
    server = start(idir);
    await state();
    await Bun.sleep(3500);
    r = await ins();
    const offAfter = (() => { const d = new Database(join(idir, "sessions.db"), { readonly: true }); try { return d.query("SELECT path, off FROM tfiles ORDER BY path").all(); } finally { d.close(); } })();
    check("525 with Count tokens off, no tokens and nothing read", r.tokens.on === false && r.tokens.since === 0 && r.figures.out === 0 && r.figures.cacheRead === 0 &&
      r.top.length === 0 && r.models.every((m: any) => m.tok.every((n: number) => n === 0)) && r.time.every((x: any) => Object.keys(x.tok).length === 0) &&
      JSON.stringify(offAfter) === JSON.stringify(offBefore) && !serverOutput.includes("tokens"), [r.tokens, r.figures.out, offBefore.length]);
    check("525 and the rest still counts", r.figures.workMs === before.figures.workMs && r.figures.needs === before.figures.needs, r.figures);
    rmSync(idir, { recursive: true, force: true });
  }

  // 501–507. Cloud sessions on, on a server of its own, with the made-up cache, looked at every 300 ms.
  {
    server.kill();
    await server.exited;
    const cdir = mkdtempSync(join(tmpdir(), "csm-test-cloud-"));
    writeFileSync(join(cdir, "events.jsonl"), "");
    server = start(cdir, { CSM_CLOUD: "1", CSM_CLOUD_EVERY_MS: "300" });
    const M = 60_000;
    const clouds = async () => (await state()).filter((x: any) => x.kind === "cloud");
    const until = async (ok: (c: any[]) => boolean) => {
      let c: any[] = [];
      for (let i = 0; i < 30; i++) { c = await clouds(); if (ok(c)) break; await Bun.sleep(200); }
      return c;
    };
    let c = await until((x) => x.length > 0);
    const expected = [
      { sid: "cloud:session_01TriageFlakyTests0000", kind: "cloud", title: "Triage the flaky integration tests", status: "asks", since: webNow - 6 * M, last: webNow - 6 * M,
        first: webNow - 20 * M, model: "claude-sonnet-5-5", effort: "medium",
        cloud: { draftPr: false, origin: "ios", mode: "default", asOf: webNow - 3 * M, words: "Answer in the Claude app" }, needsYou: true },
      { sid: "cloud:session_01UpgradeImagePipeline00", kind: "cloud", title: "Upgrade the image pipeline to the new encoder", status: "working", since: webNow - 2 * M, last: webNow - 2 * M,
        first: webNow - 9 * M, model: "claude-opus-5-5", effort: "high",
        cloud: { repo: "image-service", repoFull: "acme/image-service", branch: "c/encoder-upgrade", draftPr: true, origin: "desktop_app", mode: "auto", asOf: webNow - M, words: "Will open a draft PR" }, needsYou: false },
      { sid: "cloud:session_01ReleaseNotesThreeOne0", kind: "cloud", title: "Write the release notes for 3.1", status: "done", since: webNow - 25 * M, last: webNow - 25 * M,
        first: webNow - 40 * M, model: "claude-haiku-4-5", effort: "low",
        cloud: { repo: "docs-site", repoFull: "acme/docs-site", branch: "c/release-notes-3-1", draftPr: true, origin: "desktop_app", mode: "default", asOf: webNow - 3 * M, words: "Ready for review" }, needsYou: false },
    ];
    const three = c.filter((x) => !x.sid.includes("Stale"));
    check("501 cloud sessions on: the three made-up sessions as cards, as the contract says, most urgent first, with no time working",
      three.length === 3 && expected.every((e, i) => Bun.deepEquals(three[i], e)), c);
    const stale = c.find((x) => x.sid.includes("Stale"));
    check("508 a cloud session blocked since two days ago still shows but no longer needs you, by the local rule",
      stale?.status === "asks" && stale.needsYou === false && !snap.attention.some((a: any) => a.id === stale.sid) && c.indexOf(stale) === 1, stale);
    check("502 a bridge row (a local session) is ignored, and a session in two lists is one card, from the fresher list",
      !c.some((x) => x.sid.includes("Bridge")) && c.filter((x) => x.sid.includes("Upgrade")).length === 1 && c.find((x) => x.sid.includes("Upgrade"))?.cloud.asOf === webNow - M, c.map((x) => x.sid));
    check("503 an archived cloud session isn't sent", !c.some((x) => x.sid.includes("Archived")), c.map((x) => x.sid));
    const att = snap.attention.find((a: any) => a.id === "cloud:session_01TriageFlakyTests0000");
    check("504 one that waits on you is in attention, with its words, and counts", att?.kind === "session" && att.words === "Answer in the Claude app" &&
      att.sid === att.id && snap.attention.length === 1 && snap.needs === 1, snap.attention);
    const sid = encodeURIComponent("cloud:session_01TriageFlakyTests0000");
    const post = (path: string, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${PORT}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ pinned: true, text: "Yes" }) });
    const statuses = [
      (await post(`/api/pin/${sid}`, { "x-csm": "1" })).status,
      (await post(`/api/answer/${sid}`, pageHeaders())).status,
      (await post(`/api/open/${encodeURIComponent("cloud:session_01NotInTheList00000")}`, { "x-csm": "1" })).status,
      (await post(`/api/open/${sid}`)).status, // no header: refused, nothing opened
    ];
    await Bun.sleep(2300); // past the 2 s write
    const db = new Database(join(cdir, "sessions.db"), { readonly: true });
    const rows = db.query("SELECT COUNT(*) AS n FROM sessions WHERE sid LIKE 'cloud:%'").get() as { n: number };
    db.close();
    check("505 never in History or sessions.db, and the local routes refuse them; open refuses one it doesn't list, or without its header",
      !(await history()).sessions?.some((x: any) => String(x.sid).startsWith("cloud:")) && rows.n === 0 && statuses[0] === 404 && statuses[1] === 404 && statuses[2] === 404 && statuses[3] !== 204, [rows.n, statuses]);
    // 506. A file rewritten with the same time and size isn't read again; once its time changes, it is.
    // A whole second, so the time put back is exactly the one read (a Date would drop its fraction).
    const second = Math.floor(Date.now() / 1000) - 5;
    utimesSync(cacheFile, second, second);
    await Bun.sleep(1000);
    const renamed = madeUpCache(webNow, cloudExtra);
    (renamed.clientState.queries[2] as any).state.data.pages[0].data[0].title = "Triage the flaky integration TESTS";
    writeFileSync(cacheFile, cacheBytes(renamed));
    utimesSync(cacheFile, second, second);
    await Bun.sleep(1200);
    const same = (await clouds()).find((x) => x.sid.includes("Triage"))?.title;
    utimesSync(cacheFile, new Date(), new Date());
    c = await until((x) => x.some((y) => y.title.endsWith("TESTS")));
    check("506 the cache is read again only when its file changes", same === "Triage the flaky integration tests" && c.some((x) => x.title === "Triage the flaky integration TESTS"), [same, c.map((x) => x.title)]);
    // 507. A damaged cache: cut short, then not a cache at all. No cloud cards, one line in the log, the server goes on.
    const good = cacheBytes(madeUpCache(webNow, cloudExtra));
    writeFileSync(cacheFile, good.subarray(0, good.length - 200));
    const cut = await until((x) => x.length === 0);
    const logged = serverOutput.includes("cloud sessions: couldn't decode");
    writeFileSync(cacheFile, good);
    const back = await until((x) => x.length === 4);
    writeFileSync(cacheFile, "not a cache, ".repeat(50));
    const junk = await until((x) => x.length === 0);
    check("507 a damaged cache shows no cloud cards and says so in the log, and the server goes on",
      cut.length === 0 && logged && back.length === 4 && junk.length === 0 && snap.needs === 0 && (await fetch(`http://127.0.0.1:${PORT}/api/state`)).ok, [cut.length, logged, back.length, junk.length]);
    rmSync(cdir, { recursive: true, force: true });
  }
} finally {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
  rmSync(bad, { recursive: true, force: true });
  rmSync(fill, { recursive: true, force: true });
  rmSync(web, { recursive: true, force: true });
}

// The schedule reader on its own, from a fixed Thursday noon.
const thursday = new Date(2026, 9, 22, 12).getTime();
check("cron in words", describeCron("*/15 * * * *") === "Every 15 minutes" && describeCron("0 9,17 * * *") === "Every day at 9:00 AM and 5:00 PM"
  && describeCron("0 9 1 * *") === "Monthly on the 1st at 9:00 AM" && describeCron("30 * * * 1-5") === "Every hour at :30 on weekdays",
  ["*/15 * * * *", "0 9,17 * * *", "0 9 1 * *", "30 * * * 1-5"].map(describeCron));
check("cron too unusual for words gives null", describeCron("0 */3 1-7 * *") === null && describeCron("0 * 1 * *") === null,
  [describeCron("0 */3 1-7 * *"), describeCron("0 * 1 * *")]);
// Vixie cron: a day field starting with * makes both day fields required (Dec 21 is the first Monday on 1, 11, 21 or 31).
check("cron: */n in the day of the month still needs the weekday too", (() => { const d = new Date(nextRun(parseCron("0 0 */10 * 1")!, thursday)!); return d.getMonth() === 11 && d.getDate() === 21; })());
check("cron: day of month or day of week, either one", new Date(nextRun(parseCron("0 0 13 * 5")!, thursday)!).getDate() === 23);
check("cron: 7 is Sunday", new Date(nextRun(parseCron("0 9 * * 7")!, thursday)!).getDay() === 0);
check("cron: the run before", prevRun(parseCron("0 9 * * 1-5")!, thursday) === new Date(2026, 9, 22, 9).getTime());
check("cron: a bad expression is null", parseCron("61 * * * *") === null && parseCron("bad") === null && parseCron("* * * *") === null);

// The hook keeps when a reminder fires and its ID, never what it will do. Needs jq.
{
  const hdir = mkdtempSync(join(tmpdir(), "csm-hook-"));
  const hook = (payload: object) => Bun.spawnSync(["sh", join(import.meta.dir, "..", "hooks", "session-hook.sh")],
    { stdin: new TextEncoder().encode(JSON.stringify(payload)), env: { ...process.env, CSM_DIR: hdir } });
  const secret = "SECRET-PROMPT";
  hook({ hook_event_name: "PostToolUse", session_id: "h", tool_name: "ScheduleWakeup",
    tool_input: { delaySeconds: 1800, prompt: secret, reason: secret }, tool_response: { scheduledFor: 1_800_000_000_000 } });
  hook({ hook_event_name: "PostToolUse", session_id: "h", tool_name: "CronCreate",
    tool_input: { cron: "17 8 23 10 *", recurring: false, prompt: secret }, tool_response: { id: "1386eca0", nextFireAt: 1_800_000_000_000 } });
  hook({ hook_event_name: "PostToolUse", session_id: "h", tool_name: "CronCreate",
    tool_input: { cron: "*/5 * * * *", prompt: secret }, tool_response: "Scheduled recurring task ab12cd34 (*/5 * * * *)." });
  hook({ hook_event_name: "PostToolUse", session_id: "h", tool_name: "CronDelete", tool_input: { id: "1386eca0" }, tool_response: [{ type: "text", text: "ok" }] });
  hook({ hook_event_name: "PreToolUse", session_id: "h", tool_name: "mcp__scheduled-tasks__create_scheduled_task",
    tool_input: { taskId: "noon-check", title: "Noon check", description: secret, prompt: secret } });
  hook({ hook_event_name: "PostToolUse", session_id: "h", tool_name: "mcp__scheduled-tasks__create_scheduled_task",
    tool_input: { taskId: "noon-check", description: secret, prompt: secret }, tool_response: [{ type: "text", text: "Created" }] });
  hook({ hook_event_name: "PostToolUse", session_id: "h", tool_name: "Read", tool_input: { file_path: "/x" }, tool_response: "a string" });
  hook({ hook_event_name: "PostToolUse", session_id: "h", tool_name: "CronCreate",
    tool_input: { cron: "0 9 * * *", prompt: secret }, tool_response: [{ type: "text", text: "Scheduled recurring task abcdef12 (0 9 * * *)." }] });
  hook({ hook_event_name: "PreToolUse", session_id: "h", tool_name: 7, tool_input: "a string" });
  hook({ hook_event_name: "PreToolUse", session_id: "h", tool_name: "mcp__ccd_turn__wrap_up",
    tool_input: { recap: "Done.", ask: "Post it?", blocked: true, actions: [{ label: `Yes,\n post it ${"x".repeat(60)}`, extra: secret }, { action: "create_pr", label: "Open" }, { label: "Third" }] } });
  hook({ hook_event_name: "PreToolUse", session_id: "h", tool_name: "mcp__ccd_turn__wrap_up", tool_input: { recap: "Done.", actions: "not a list" } });
  const text = await Bun.file(join(hdir, "events.jsonl")).text().catch(() => "");
  const lines = text.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  check("hook: one line per event, whatever shape the tool's input or reply has", lines.length === 11, lines.length);
  check("hook: never a reminder's prompt or a task's description", !text.includes(secret));
  check("hook: a wakeup's time", lines[0]?.x?.at === 1_800_000_000_000, lines[0]);
  check("hook: a cron job's ID, time and that it runs once", lines[1]?.x?.id === "1386eca0" && lines[1]?.x?.at === 1_800_000_000_000 && lines[1]?.x?.rec === false, lines[1]);
  check("hook: the ID from a text reply, and repeating by default", lines[2]?.x?.id === "ab12cd34" && lines[2]?.x?.rec === true, lines[2]);
  check("hook: a deleted cron job's ID", lines[3]?.x?.id === "1386eca0", lines[3]);
  check("hook: a scheduled task by its title and ID", lines[4]?.d === "Noon check" && lines[5]?.x?.task === "noon-check", [lines[4], lines[5]]);
  check("hook: a cron job's ID from a reply in text blocks", lines[7]?.x?.id === "abcdef12", lines[7]);
  check("hook: the first two answer buttons, cut to 40 characters, and an app action's name",
    JSON.stringify(lines[9]?.x?.acts) === JSON.stringify([{ l: `Yes, post it ${"x".repeat(27)}` }, { l: "Open", a: "create_pr" }]), lines[9]?.x);
  check("hook: buttons that aren't a list are left out", lines[10]?.x?.acts === null, lines[10]?.x);
  // A line never passes 3,500 bytes, so lines from parallel sessions never mix (past about 4 KB
  // they did, and both events were lost): a 20-step plan in three-byte characters is cut harder,
  // every field is cut to its type, and the event is never dropped.
  hook({ hook_event_name: "PreToolUse", session_id: "h", tool_name: "mcp__ccd_turn__update_plan",
    tool_input: { items: [...Array.from({ length: 20 }, (_, i) => ({ content: `${"確認".repeat(45)} ${i}`, status: i ? "pending" : "in_progress" })), "not a step"], advance: true, done: [1, "x"], start: 2 } });
  hook({ hook_event_name: "PreToolUse", session_id: "s".repeat(5000), agent_id: "a".repeat(5000), tool_name: "Bash", tool_input: { command: "𝒜".repeat(5000) } });
  hook({ hook_event_name: "PreToolUse", session_id: "h", tool_name: "AskUserQuestion", tool_input: { questions: "not a list" } });
  const more = (await Bun.file(join(hdir, "events.jsonl")).text()).trim().split("\n").slice(lines.length);
  const big = more.map((l) => { try { return JSON.parse(l); } catch { return null; } });
  check("hook: every line stays under 3,500 bytes and is whole", more.length === 3 && more.every((l) => Buffer.byteLength(l) <= 3500) && big.every(Boolean), more.map((l) => Buffer.byteLength(l)));
  check("hook: the long plan keeps its 20 steps, with words, its step numbers and its current step",
    big[0]?.x?.items?.length === 20 && big[0].x.items.every((i: any) => i.c.length > 0) && big[0].x.items[0].s === "in_progress" &&
    JSON.stringify(big[0].x.done) === "[1]" && big[0].x.start === 2 && big[0].x.advance === true, big[0]?.x);
  check("hook: IDs and names are cut too", big[1]?.sid?.length <= 80 && big[1]?.agent?.length <= 80 && big[1]?.tool === "Bash", { sid: big[1]?.sid?.length, agent: big[1]?.agent?.length });
  check("hook: a question in an unexpected shape still writes its event", big[2]?.tool === "AskUserQuestion", big[2]);
  rmSync(hdir, { recursive: true, force: true });
}

// The status line keeps two percentages and their resets, nothing else, and prints them.
{
  const udir = mkdtempSync(join(tmpdir(), "csm-usage-"));
  const run = (payload: object) => Bun.spawnSync(["sh", join(import.meta.dir, "..", "hooks", "statusline.sh")],
    { stdin: new TextEncoder().encode(JSON.stringify(payload)), env: { ...process.env, CSM_DIR: udir } });
  const out = run({ session_id: "SECRET", cwd: "/secret", model: { id: "m" },
    rate_limits: { five_hour: { used_percentage: 18.4, resets_at: 1_800_000_000 }, seven_day: { used_percentage: 42.7, resets_at: 1_800_100_000 } } });
  const saved = readFileSync(join(udir, "usage.json"), "utf8");
  check("status line: prints the week and 5 hours", out.stdout.toString().trim() === "Week 42% · 5h 18%", out.stdout.toString());
  check("status line: saves only the percentages and resets", JSON.parse(saved).week?.used_percentage === 42.7 && !saved.includes("SECRET") && !saved.includes("/secret"), saved);
  run({ session_id: "x" });
  check("status line: a reply without limits keeps the last numbers", readFileSync(join(udir, "usage.json"), "utf8") === saved);
  rmSync(udir, { recursive: true, force: true });
}

// The design system's files are as they were vendored: shared pieces change in mac-app-design.
{
  const pub = join(import.meta.dir, "..", "public");
  const manifest = JSON.parse(readFileSync(join(pub, "design.json"), "utf8"));
  const edited = Object.entries(manifest.files as Record<string, string>)
    .filter(([file, hash]) => new Bun.CryptoHasher("sha256").update(readFileSync(join(pub, file), "utf8")).digest("hex") !== hash).map(([f]) => f);
  check("design system: the vendored files weren't edited", edited.length === 0, edited);
  const kit = JSON.parse(readFileSync(join(import.meta.dir, "..", "kit.json"), "utf8"));
  const kitEdited = Object.entries(kit.files as Record<string, string>)
    .filter(([file, hash]) => new Bun.CryptoHasher("sha256").update(readFileSync(join(import.meta.dir, "..", file), "utf8")).digest("hex") !== hash).map(([f]) => f);
  check("app kit: the vendored server kit wasn't edited", kitEdited.length === 0, kitEdited);
}

console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
