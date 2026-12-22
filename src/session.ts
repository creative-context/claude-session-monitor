// The state machine: what each hook event does to its session.

import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { nextRun, parseCron } from "../cron.ts";
import { type Status, type Step, type Ev, type Session, sessions, bump, appAsk, BESIDE_MS } from "./state.ts";
import { hasAppFile, readAppFileSoon, readDesktopSoon } from "./desktop.ts";
import { timeOf } from "./tasks.ts";
import { answersOf, clearReply, forgetAnswer, notYours, sameQuestion } from "./answers.ts";
import { noteStatus } from "./worked.ts";

// Taking over the screen, a new session offered to you, a setting to change (appAsk in
// state.ts): the Claude app asks in its own dialog or card, not as a Claude Code permission,
// so no permission event comes, and the tool waits until you answer. One that needs nothing
// from you (an access already granted) answers at once, so it counts as waiting only past
// APP_ASK_MS (checkAppAsks).
export const APP_ASK_MS = 1500;

// A repeating reminder stops after 7 days, as Claude Code does.
const REMINDER_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// end: where its time working stops counting, when it left "working" (src/worked.ts): the
// change's own time, or the last sign of life for a turn found over later.
export function setStatus(s: Session, status: Status, t: number, end = t) {
  noteStatus(s, s.status, status, t, end);
  // A finished turn that starts working again, by any path (a prompt, or a background task
  // waking it with none), no longer asks: its answer buttons and a reply on its way go.
  if (s.status === "done" && status === "working") forgetAnswer(s);
  // A finished turn's session that closes keeps how the turn ended: the Claude app closes a
  // quiet session's process, and the question it ended with still waits there (src/snapshot.ts).
  const keep = status === "ended" && (s.status === "done" || s.status === "ended");
  if (status === "working" && s.status !== "working") s.workFrom = t;
  if (s.status !== status) {
    s.status = status;
    s.since = t;
  }
  if (status !== "done" && !keep) {
    s.classified = false;
    s.outcome = s.askText = s.errorText = s.handoff = undefined;
  }
  if (status !== "waiting") {
    s.wait = undefined;
    s.waitKind = undefined;
    s.waitAgent = undefined;
    s.waitPrev = undefined;
    s.waitTool = undefined;
    s.waitAt = undefined;
  }
}

export function setWaiting(s: Session, kind: Session["waitKind"], text: string, t: number, agent?: string, tool?: string) {
  if (s.status !== "waiting") s.waitPrev = s.status;
  setStatus(s, "waiting", t);
  s.waitKind = kind;
  s.wait = text;
  s.waitAgent = agent;
  if (tool !== s.waitTool || s.waitAt === undefined) s.waitAt = t; // the notification after the request keeps its time
  s.waitTool = tool;
}

// A permission the main agent waits on, for a tool we know (PermissionRequest names it): tools
// run side by side (two reads, a read and a fetch), so another one can finish while the dialog is
// open, and only this tool's result ends the wait. A tool that starts with it (within BESIDE_MS of
// the request, the same batch) doesn't end it either; one that starts later does: Claude moved
// on, and a permission you deny sends nothing for its tool. With no tool known (a wait known only
// from the notification, or one read back after a restart), any tool's start or result ends it.
export const waitsOnTool = (s: Session) =>
  s.status === "waiting" && s.waitKind === "permission" && !s.waitAgent && !!s.waitTool;

// A subagent's permission request blocks the session until that agent moves on: its
// tool runs (or fails), or it starts another. The main agent may stay silent the whole
// time (a workflow runs without it), so only the agent itself can end the wait. The
// session then goes back to what it was doing.
export function resumeAfterAgent(s: Session, e: Ev) {
  if (s.status !== "waiting" || !s.waitAgent || s.waitAgent !== e.agent) return;
  const moved = e.ev === "PostToolUse" || e.ev === "PostToolUseFailure" || (e.ev === "PreToolUse" && e.t > s.since);
  if (!moved) return;
  const prev = s.waitPrev && s.waitPrev !== "waiting" ? s.waitPrev : "working";
  setStatus(s, prev, e.t);
  if (prev === "done") s.classified = false; // read again how its turn ended
}

// The calls of each tool running now, from their starts and results. A permission the plugin
// holds for the card gets its hook line only once the plugin lets go of it, which can be after
// the tool ran or its turn ended: late, it would put a session that moved on back to waiting.
const callKey = (tool: string, agent?: string) => `${agent ?? ""} ${tool}`;
function trackTools(s: Session, e: Ev) {
  const calls = (s.calls ??= new Map());
  if (e.ev === "UserPromptSubmit" || e.ev === "Stop" || e.ev === "SessionEnd") {
    // The turn is over: none of the main agent's tools runs, even one stopped with no result.
    // A new prompt also forgets the subagents' that are over.
    for (const [k, c] of calls) {
      const main = k.startsWith(" ");
      if (e.ev === "SessionEnd" || (e.ev === "UserPromptSubmit" && !main && !c.n)) calls.delete(k);
      else if (main && c.n) Object.assign(c, { n: 0, end: e.t });
    }
    return;
  }
  if (!e.tool) return;
  const key = callKey(e.tool, e.agent);
  const c = calls.get(key);
  if (e.ev === "PreToolUse") calls.set(key, { n: (c?.n ?? 0) + 1, end: c?.end ?? 0 });
  else if ((e.ev === "PostToolUse" || e.ev === "PostToolUseFailure") && c) Object.assign(c, { n: Math.max(0, c.n - 1), end: e.t });
}
// Whether the tool a permission is for was over since then: its last call ended, and none runs.
// Not known (no call of it was seen) is no.
export function toolOver(s: Session, tool: string, agent: string | undefined, since: number): boolean {
  const c = s.calls?.get(callKey(tool, agent));
  return !!c && c.n === 0 && c.end >= since;
}
const LATE_MS = 5000; // how long after the plugin let go of a settled permission its line may still come
const lateRequest = (s: Session, e: Ev) =>
  !!e.tool && (toolOver(s, e.tool, e.agent, 0) || (!e.agent && s.passed?.tool === e.tool && e.t - s.passed.at < LATE_MS));

// What the card says of a permission, from its hook line or from the plugin's ask (src/permissions.ts).
export const wantsPermission = (tool?: string) => (tool ? `Wants permission to use ${tool}` : "Wants permission");

export function applyPlan(plan: Step[] | undefined, x: any): Step[] | undefined {
  if (!x) return plan;
  if (Array.isArray(x.items)) {
    // Hook lines use {c, s}; the transcript keeps the original {content, status}.
    return x.items.filter((i: any) => i && typeof i === "object").slice(0, 20)
      .map((i: any) => ({ c: String(i.c ?? i.content ?? "").slice(0, 90), s: typeof (i.s ?? i.status) === "string" ? i.s ?? i.status : "pending" }));
  }
  if (!plan) return plan;
  const p = plan.map((st) => ({ ...st }));
  if (x.advance) {
    const cur = p.findIndex((st) => st.s === "in_progress");
    if (cur >= 0) p[cur].s = "completed";
    const next = p.findIndex((st) => st.s === "pending");
    if (next >= 0) p[next].s = "in_progress";
  }
  if (Array.isArray(x.done)) for (const n of x.done) if (p[n - 1]) p[n - 1].s = "completed";
  if (typeof x.start === "number" && p[x.start - 1]) p[x.start - 1].s = "in_progress";
  return p;
}

export const completeCurrent = (plan?: Step[]) =>
  plan?.map((st) => (st.s === "in_progress" ? { ...st, s: "completed" as const } : st));

// A session we first meet halfway (hooks installed later, or the server was off)
// gets its plan and last recap from the transcript, replayed with the same rules.
// The model a reply came from, when it's one of Claude's ("<synthetic>" marks an error line).
export const modelOf = (row: any): string | undefined => {
  const m = row?.message?.model;
  return typeof m === "string" && /^claude-[a-z0-9.-]{1,60}$/.test(m) ? m : undefined;
};
// Whether a reply ran in fast mode: the API says it in its usage ("fast" or "standard"). A
// reply without the field (an error line, an older Claude Code) says nothing either way.
export const fastOf = (row: any): boolean | undefined => {
  const v = row?.message?.usage?.speed;
  return v === "fast" ? true : v === "standard" ? false : undefined;
};

// The plan calls in a transcript's line, as replayed: an update_plan's input, or WRAP for a
// wrap-up (it completes the step under way). Only the session's own replies, never a subagent's
// or a copy of the conversation another kind of line carries.
const WRAP = Symbol("wrap");
type PlanOp = any;
function planOps(line: string): PlanOp[] {
  if (!line.includes("mcp__ccd_turn__")) return [];
  let row: any;
  try {
    row = JSON.parse(line);
  } catch {
    return [];
  }
  if (row.type !== "assistant" || row.isSidechain || row.isMeta || !Array.isArray(row.message?.content)) return [];
  const ops: PlanOp[] = [];
  for (const b of row.message.content) {
    if (b?.type !== "tool_use") continue;
    if (b.name === "mcp__ccd_turn__update_plan" && b.input) ops.push(b.input);
    if (b.name === "mcp__ccd_turn__wrap_up") ops.push(WRAP);
  }
  return ops;
}
const setsSteps = (op: PlanOp) => op !== WRAP && Array.isArray(op?.items);

// A long session's transcript grows by megabytes a turn, so the call that set its plan's steps
// can sit before the last 2 MB that hydrate reads, with only "next step" calls after it. Then
// this reads back from there, 4 MB at a time and 48 MB at most, parsing only the lines with
// the plan's calls, to the last one that set the steps; it returns that call and the ones
// after it, oldest first. `to` is the start of a line. Bytes, not text, until a line is whole,
// so a character cut between two reads stays whole.
const BACK_CHUNK = 4_000_000, BACK_MAX = 48_000_000;
export function planCallsBefore(file: string, to: number): PlanOp[] {
  const found: PlanOp[][] = []; // newest line first
  const fd = openSync(file, "r");
  try {
    let pos = to, carry = Buffer.alloc(0);
    while (pos > 0 && to - pos < BACK_MAX) {
      const from = Math.max(0, pos - BACK_CHUNK, to - BACK_MAX);
      const buf = Buffer.alloc(pos - from);
      readSync(fd, buf, 0, buf.length, from);
      const all = Buffer.concat([buf, carry]);
      // The first piece may be cut at `from`: it waits for the chunk before, unless this is the file's start.
      const cut = from > 0 ? all.indexOf(10) : -1;
      carry = cut >= 0 ? all.subarray(0, cut) : Buffer.alloc(0);
      const lines = all.subarray(cut + 1).toString("utf8").split("\n");
      for (let i = lines.length - 1; i >= 0; i--) {
        const ops = planOps(lines[i]);
        if (!ops.length) continue;
        found.push(ops);
        // The last call in the line that sets the steps starts the replay; later calls stay.
        const k = ops.findLastIndex(setsSteps);
        if (k >= 0) {
          found[found.length - 1] = ops.slice(k);
          return found.reverse().flat();
        }
      }
      if (cut < 0) break;
      pos = from;
    }
  } finally {
    closeSync(fd);
  }
  return []; // no call that set the steps in reach: no plan
}

export function hydrate(s: Session) {
  if (s.hydrated || !s.tp || !existsSync(s.tp)) return;
  s.hydrated = true;
  const size = statSync(s.tp).size;
  const from = Math.max(0, size - 2_000_000);
  const win = Buffer.alloc(size - from);
  const fd = openSync(s.tp, "r");
  try {
    readSync(fd, win, 0, win.length, from);
  } finally {
    closeSync(fd);
  }
  // Whole lines only: the first one may be cut at `from`.
  const nl = from > 0 ? win.indexOf(10) : -1;
  const start = from > 0 && nl < 0 ? size : from + nl + 1;
  const lines = win.subarray(start - from).toString("utf8").split("\n");
  const ops: PlanOp[] = []; // the plan's calls in these 2 MB, oldest first
  let plan: Step[] | undefined;
  let recap: string | undefined;
  let ask: string | undefined;
  let actions: unknown;
  let kept: { ask: string; actions: unknown } | undefined; // the buttons before a prompt you didn't write
  let model: string | undefined; // of its last reply
  let fast: boolean | undefined; // whether its last reply that says so ran in fast mode
  for (const line of lines) {
    let row: any;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row.isSidechain || row.isMeta) continue;
    const content = row.message?.content;
    if (row.type === "user") {
      const isPrompt = typeof content === "string" ||
        (Array.isArray(content) && content.some((b: any) => b?.type === "text") &&
          !content.some((b: any) => b?.type === "tool_result"));
      if (isPrompt) {
        // A prompt you didn't write holds the buttons before it, as the live events do (apply).
        const said = typeof content === "string" ? content : content.find((b: any) => b?.type === "text")?.text;
        kept = notYours(said) ? (typeof ask === "string" && ask.trim() && actions ? { ask, actions } : kept) : undefined;
        recap = ask = actions = undefined;
      }
      continue;
    }
    if (row.type !== "assistant" || !Array.isArray(content)) continue;
    model = modelOf(row) ?? model;
    fast = fastOf(row) ?? fast;
    for (const b of content) {
      if (b?.type !== "tool_use") continue;
      if (b.name === "mcp__ccd_turn__update_plan" && b.input) ops.push(b.input);
      if (b.name === "mcp__ccd_turn__wrap_up") {
        recap = b.input?.recap;
        ask = b.input?.ask;
        actions = b.input?.actions;
        ops.push(WRAP);
      }
    }
  }
  // Only "next step" calls here: the steps were set before these 2 MB.
  const replay = ops.length && !ops.some(setsSteps) && start > 0 ? [...planCallsBefore(s.tp, start), ...ops] : ops;
  for (const op of replay) plan = op === WRAP ? completeCurrent(plan) : applyPlan(plan, op);
  if (!s.plan) s.plan = plan;
  if (model && !hasAppFile(s.sid)) s.model = model; // a session in a terminal; the app's file says it otherwise
  if (fast !== undefined) s.fast = fast || undefined; // in the app or a terminal: only the transcript says it
  if (s.status === "done" && !s.recap && !s.ask) {
    s.recap = recap?.slice(0, 300);
    s.ask = ask?.slice(0, 140);
  }
  // After a restart sessions.db brings back the recap and the question, but not that the
  // question was the next-step box's own: the transcript says so, when its last box is the
  // one the recap came from. Without it the box would read as asking nothing.
  if (s.status === "done" && !s.ask && typeof ask === "string" && ask.trim() && s.recap === recap?.slice(0, 300)) {
    s.ask = ask.slice(0, 140);
    if (s.outcome === "done") s.outcome = "asks"; // a card a wrong reading turned to done before
  }
  // The answer buttons under the question it still asks (after a restart, only the
  // transcript has them).
  if (s.status === "done" && !s.answers && typeof ask === "string" && ask.trim()) {
    clearReply(s);
    s.answers = answersOf(actions);
  }
  // A turn you didn't start that asked the same question again: the buttons before it.
  if (s.status === "done" && !s.answers && !ask && kept && s.outcome === "asks" && sameQuestion(kept.ask, s.askText)) {
    clearReply(s);
    s.answers = answersOf(kept.actions);
  }
  bump(s);
}

// Workflow agents never send SubagentStart, so an agent is created by whatever we
// hear from it first: a hook event here, or its files in scanAgents().
export function touchAgent(s: Session, e: Ev) {
  const id = e.agent!;
  let a = s.agents.get(id);
  if (!a) {
    a = { id, startedAt: e.t, lastAt: e.t };
    s.agents.set(id, a);
  }
  a.lastAt = Math.max(a.lastAt, e.t);
  if (e.ev === "PreToolUse" && e.tool) {
    a.tool = e.tool;
    a.detail = e.d;
  }
  if (e.ev === "SubagentStop") {
    a.finished = true;
    a.stoppedAt = e.t;
  } else if (a.finished && a.stoppedAt != null && e.t > a.stoppedAt) {
    // A stopped agent the session sent another message to: it works again.
    a.finished = false;
    a.tailMtime = undefined;
  }
}

// A reminder the session set, changed or dropped, or a scheduled task it set up.
export function noteSchedule(s: Session, e: Ev) {
  const x = e.x;
  if (e.tool === "ScheduleWakeup") {
    // One wakeup at a time: each new one replaces the last, and stop ends the loop.
    const rest = (s.reminders ?? []).filter((r) => r.id !== "wake");
    const delay = Math.min(3600, Math.max(60, Number(x.delay) || 0)) * 1000;
    const given = timeOf(x.at);
    const at = given != null && given > e.t - 60_000 ? given : x.delay ? e.t + delay : undefined;
    s.reminders = x.stop || !at ? rest : [...rest, { id: "wake", at }];
  } else if (e.tool === "CronCreate" && typeof x.cron === "string") {
    const c = parseCron(x.cron);
    const given = timeOf(x.at);
    const at = given != null && given > e.t - 60_000 ? given : c ? nextRun(c, e.t) : null;
    if (at == null) return;
    const rec = x.rec !== false;
    const id = typeof x.id === "string" ? x.id : `cron ${x.cron}`;
    s.reminders = [...(s.reminders ?? []).filter((r) => r.id !== id),
      { id, at, cron: x.cron, rec, until: rec ? e.t + REMINDER_DAYS_MS : undefined }];
  } else if (e.tool === "CronDelete" && typeof x.id === "string") {
    s.reminders = s.reminders?.filter((r) => r.id !== x.id);
  } else if (e.tool === "mcp__scheduled-tasks__create_scheduled_task" && typeof x.task === "string") {
    s.made = [...(s.made ?? []).filter((m) => m.id !== x.task), { id: x.task, t: e.t }];
  } else return;
  bump(s);
}

// Who sent a message from another session, as the message's first words say: the Claude app's
// ID for the sender (from="local_…", or from-session="local_…" beside a socket), or the
// sender's process, from its socket's name (from="uds:/…/123.sock").
export function crossSender(prompt?: string): string | undefined {
  if (!prompt?.startsWith("<cross-session-message ")) return undefined;
  const head = prompt.slice(0, 200);
  const local = /\bfrom(?:-session)?="(local_[0-9a-f-]{8,40})"/.exec(head)?.[1];
  if (local) return local;
  const pid = /\bfrom="uds:[^"]*?\/(\d{1,9})\.sock"/.exec(head)?.[1];
  return pid ? `pid:${pid}` : undefined;
}

export function apply(e: Ev) {
  if (!e || typeof e.sid !== "string" || typeof e.ev !== "string" || typeof e.t !== "number") return;

  let s = sessions.get(e.sid);
  if (!s) {
    s = {
      sid: e.sid, status: "idle", since: e.t, first: e.t, last: e.t, lastMain: e.t, inFlight: 0,
      agents: new Map(), runs: new Map(),
    };
    sessions.set(e.sid, s);
    readDesktopSoon(); // a scheduled run shows on its task's card in seconds, not on the next pass
  }
  s.last = Math.max(s.last, e.t);
  if (e.cwd) s.cwd = e.cwd;
  if (e.tp) s.tp = e.tp;
  if (e.pm) s.pm = e.pm;
  if (e.pid && e.pid > 1 && e.pid !== s.pid) {
    s.pid = e.pid;
    s.pidChecked = undefined;
  }

  // Lesson from Vibe Notch (#36, #18): subagent events must not change the
  // session's own status or fire alerts. Only a permission prompt counts,
  // because it blocks the whole session.
  // Subagent events are still tracked, per agent, so the card can show them.
  const fromSubagent = Boolean(e.agent);
  if (fromSubagent) {
    touchAgent(s, e);
    resumeAfterAgent(s, e);
  } else s.lastMain = Math.max(s.lastMain, e.t);

  // Claude moved on from a permission with no result for its tool, as after one you denied.
  if (e.ev === "PreToolUse" && !fromSubagent && waitsOnTool(s) && e.t - (s.waitAt ?? 0) >= BESIDE_MS) {
    const c = s.calls?.get(callKey(s.waitTool!));
    if (c) Object.assign(c, { n: 0, end: e.t });
  }
  trackTools(s, e);

  switch (e.ev) {
    case "SessionStart":
      if (s.status === "ended") setStatus(s, "idle", e.t);
      break;

    case "SessionEnd":
      setStatus(s, "ended", e.t);
      s.inFlight = 0;
      s.reminders = undefined; // they lived in its process
      break;

    case "UserPromptSubmit": {
      // A prompt you didn't write doesn't answer the card's question: its buttons are held, to come
      // back if this turn asks the same again (readVerdict, or the next-step box below). Yours drops
      // them. Before setStatus, which clears them as the turn starts working.
      const asked = s.ask ?? s.askText;
      s.kept = notYours(e.prompt) ? (s.answers?.length && asked ? { answers: s.answers, ask: asked } : s.kept) : undefined;
      setStatus(s, "working", e.t);
      s.lastPrompt = e.t;
      // A message from another session starts with who sent it, in the prompt's first words the
      // hook already keeps: the Claude app's ID for the sender, or its process's socket.
      const from = crossSender(e.prompt);
      if (from) s.heard = [...(s.heard ?? []).filter((h) => e.t - h.t < 86_400_000), { from, t: e.t }].slice(-5);
      // Your latest prompt, which a card without a title shows: a note you didn't write doesn't replace it.
      s.prompt = notYours(e.prompt) && s.prompt ? s.prompt : e.prompt ?? s.prompt;
      // A plan with every step done belongs to the last request, not to this one.
      if (s.plan?.length && s.plan.every((st) => st.s === "completed")) s.plan = undefined;
      s.recap = s.ask = s.note = s.tool = s.detail = undefined;
      forgetAnswer(s); // your answer arrived, or you typed something else
      s.inFlight = 0;
      s.askSoon = undefined;
      break;
    }

    case "PreToolUse": {
      if (fromSubagent) break;
      if (e.tool === "SendMessage" || e.tool === "mcp__ccd_session_mgmt__send_message") s.sentAt = e.t; // to another session
      if (e.tool === "mcp__ccd_turn__update_plan") {
        s.plan = applyPlan(s.plan, e.x);
        break;
      }
      if (e.tool === "mcp__ccd_turn__wrap_up") {
        s.recap = e.x?.recap;
        s.ask = e.x?.ask;
        clearReply(s); // a new closing leaves no old reply behind
        s.answers = s.ask ? answersOf(e.x?.acts) : undefined;
        if (!s.answers && s.kept && sameQuestion(s.kept.ask, s.ask)) s.answers = s.kept.answers; // the same question, no new buttons
        s.plan = completeCurrent(s.plan);
        break;
      }
      s.inFlight++;
      s.note = undefined;
      if (e.tool === "AskUserQuestion") {
        setWaiting(s, "question", e.x?.q ?? "Asks you a question", e.t);
      } else if (e.tool === "ExitPlanMode") {
        setWaiting(s, "plan", "Waiting for you to approve the plan", e.t);
      } else if (waitsOnTool(s) && e.t - (s.waitAt ?? 0) < BESIDE_MS) {
        // Started with the tool that waits on your permission, in the same batch: the dialog is still open.
      } else {
        setStatus(s, "working", e.t);
        s.tool = e.tool;
        s.detail = e.d;
        const words = appAsk(e.tool, e.x);
        s.askSoon = words ? { tool: e.tool!, text: words, at: e.t } : undefined;
      }
      break;
    }

    case "PostToolUse":
    case "PostToolUseFailure":
      if (e.ev === "PostToolUse" && e.x) noteSchedule(s, e);
      if (fromSubagent) break;
      if (e.tool?.startsWith("mcp__ccd_turn__")) break;
      s.inFlight = Math.max(0, s.inFlight - 1);
      if (s.askSoon?.tool === e.tool) s.askSoon = undefined; // answered, or it gave up
      // Lesson from Vibe Notch (#98): a PostToolUse that arrives after Stop
      // (a backgrounded Bash, for example) must not flip a finished session
      // back to "working".
      if (s.status === "done" || s.status === "idle" || s.status === "ended") break;
      if (waitsOnTool(s) && e.tool !== s.waitTool) break; // another tool beside it finished
      if (s.status === "waiting") setStatus(s, "working", e.t); // answered or approved
      break;

    case "PermissionRequest":
      if (lateRequest(s, e)) break; // settled before its line came
      s.asked = { tool: e.tool, agent: e.agent, at: e.t };
      setWaiting(s, "permission", wantsPermission(e.tool), e.t, e.agent, e.agent ? undefined : e.tool);
      break;

    case "Notification":
      // Lesson from agents-observe: a notification puts the session in "waiting"
      // until the next real activity clears it.
      if (e.nt === "permission_prompt") {
        // The prompt a subagent's request raises: keep it tied to that agent.
        const same = s.status === "waiting" && s.waitAgent && e.t - s.since < 30_000 ? s.waitAgent : undefined;
        // The same wait the request began: it keeps the tool it named (the notification names none).
        const tool = s.status === "waiting" && s.waitKind === "permission" && !s.waitAgent ? s.waitTool : undefined;
        setWaiting(s, "permission", e.msg ?? "Wants permission", e.t, same, tool);
      }
      else if (e.nt === "elicitation_dialog") setWaiting(s, "input", e.msg ?? "Needs input from you", e.t);
      // idle_prompt only repeats that the turn ended; nothing to change.
      break;

    case "Stop":
      setStatus(s, "done", e.t);
      s.since = e.t;
      s.inFlight = 0;
      s.askSoon = undefined;
      s.tool = s.detail = undefined;
      s.classified = false; // checkTurns() reads how it ended
      // And the app's summary of the turn, for a desktop session; not for old lines read at startup.
      if (Date.now() - e.t < 30_000) readAppFileSoon(s.sid);
      s.outcome = s.askText = s.errorText = undefined;
      break;

    case "PreCompact":
      // The Claude app also compacts a session that sits idle after its turn ended, and
      // no Stop follows that. Only a compaction in the middle of a turn shows.
      if (s.status !== "working") break;
      s.tool = "Compact";
      s.detail = undefined;
      break;
  }
  bump(s);
}

// Something asked in the Claude app's own dialog, still unanswered past APP_ASK_MS, needs you,
// from when it asked. The tool's own result (PostToolUse) ends the wait, as for a question.
export function checkAppAsks(now = Date.now()) {
  for (const s of sessions.values()) {
    const a = s.askSoon;
    if (!a) continue;
    if (s.status !== "working" || s.inFlight === 0) { s.askSoon = undefined; continue; }
    if (now - a.at < APP_ASK_MS) continue;
    s.askSoon = undefined;
    setWaiting(s, "app", a.text, a.at);
    s.tool = s.detail = undefined;
    bump(s);
  }
}
