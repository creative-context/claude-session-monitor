// Subagents, workflows and background commands, from the files next to a session's transcript.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { FORGET_MS, AGENT_QUIET_MS, COMMAND_MAX_MS, RUN_DIR_MS } from "./config.ts";
import { type Agent, type Session, type Command, sessions, bump } from "./state.ts";
import { readRange } from "./log.ts";

// Claude Code keeps each session's subagents next to its transcript:
//   <session>/subagents/agent-<id>.jsonl + .meta.json            (Agent tool)
//   <session>/subagents/workflows/<run>/agent-<id>.jsonl + .meta.json + journal.jsonl
//   <session>/workflows/<run>.json                                (written when a run ends)
// None of this is documented, so every read is optional.

export const sessionDir = (s: Session) => (s.tp?.endsWith(".jsonl") ? s.tp.slice(0, -6) : undefined);

export function readJson(file: string): any {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

// Agent ids a workflow's journal already reports as finished.
// Read again only when the journal grows.
const journals = new Map<string, { size: number; done: Set<string> }>();
export function finishedInJournal(runDir: string): Set<string> {
  const done = new Set<string>();
  const file = join(runDir, "journal.jsonl");
  let size;
  try {
    size = statSync(file).size;
  } catch {
    return done;
  }
  const cached = journals.get(file);
  if (cached?.size === size) return cached.done;
  if (journals.size > 500) journals.clear(); // runs come and go; keep memory flat
  journals.set(file, { size, done });
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.includes('"result"') && !line.includes('"failed"')) continue;
    try {
      const j = JSON.parse(line);
      if ((j.type === "result" || j.type === "failed") && j.agentId) done.add(j.agentId);
    } catch {}
  }
  return done;
}

// A detail is cut as the hook cuts it: one line, 160 characters at most.
export const short = (v: unknown, n = 160) => (typeof v === "string" ? v.replace(/\s+/g, " ").slice(0, n) : undefined);

// Reads the end of an agent's transcript: the size of its context (what the app's
// panel calls tokens), its last tool when no hook told us, and whether its last
// message closed the turn.
export function readAgentTail(a: Agent, mtime: number) {
  if (!a.file || a.tailMtime === mtime) return;
  a.tailMtime = mtime;
  const size = statSync(a.file).size;
  // Tool results can be big (images), so read a generous tail.
  const from = Math.max(0, size - 262144);
  const lines = readRange(a.file, from, size).split("\n");
  let midTurn = false; // a tool result came after the last assistant message
  for (let i = lines.length - 1; i >= (from > 0 ? 1 : 0); i--) {
    let row: any;
    try {
      row = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (row.type === "user") {
      midTurn = true;
      continue;
    }
    if (row.type !== "assistant") continue;
    const u = row.message?.usage;
    if (u) {
      a.tokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) +
        (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0);
    }
    const blocks: any[] = Array.isArray(row.message?.content) ? row.message.content : [];
    const use = blocks.findLast((b) => b?.type === "tool_use");
    if (use && !a.tool) {
      a.tool = use.name;
      const i2 = use.input ?? {};
      a.detail = short(i2.description ?? i2.file_path ?? i2.command ?? i2.pattern ?? i2.url);
    }
    if (!midTurn && row.message?.stop_reason === "end_turn" && !use) a.finished = true;
    // Or it handed its report back with the tool for that, and the call went through: that
    // ends the agent, with no closing text after it.
    if (midTurn && use?.name === "SubagentHandback") a.finished = true;
    return;
  }
}

export function scanAgents(s: Session) {
  const dir = sessionDir(s);
  if (!dir) return;
  const sub = join(dir, "subagents");
  if (!existsSync(sub)) return;
  const now = Date.now();

  const consider = (file: string, run?: string) => {
    const m = basename(file).match(/^agent-([0-9a-z]+)\.jsonl$/);
    if (!m) return undefined;
    const id = m[1];
    const st = statSync(file);
    let a = s.agents.get(id);
    if (!a) {
      if (now - st.mtimeMs > AGENT_QUIET_MS) return undefined; // old, never seen live
      a = { id, startedAt: st.birthtimeMs || st.mtimeMs, lastAt: st.mtimeMs };
      s.agents.set(id, a);
    }
    a.file = file;
    a.run = run ?? a.run;
    a.lastAt = Math.max(a.lastAt, st.mtimeMs);
    if (!a.metaRead) {
      a.metaRead = true;
      const meta = readJson(join(dirname(file), `agent-${id}.meta.json`));
      if (meta) {
        a.label = short(meta.description);
        a.phase = meta.workflowPhase;
        a.model = meta.model;
        a.background = meta.requestShape === "background";
      }
    }
    if (!a.finished) readAgentTail(a, st.mtimeMs);
    if (a.finished) scanAgentCommands(a, st.size, s.tp);
    return a;
  };

  for (const f of readdirSync(sub)) if (f.startsWith("agent-") && f.endsWith(".jsonl")) consider(join(sub, f));

  const wfDir = join(sub, "workflows");
  if (!existsSync(wfDir)) return;
  for (const runId of readdirSync(wfDir)) {
    const runDir = join(wfDir, runId);
    let st;
    try {
      st = statSync(runDir);
    } catch {
      continue;
    }
    if (!st.isDirectory() || (now - st.mtimeMs > RUN_DIR_MS && !s.runs.has(runId))) continue;
    const finished = existsSync(join(dir, "workflows", `${runId}.json`));
    const run = s.runs.get(runId) ?? { id: runId, startedAt: st.birthtimeMs || st.mtimeMs, finished };
    run.finished = finished;
    s.runs.set(runId, run);
    const done = finished ? undefined : finishedInJournal(runDir);
    for (const f of readdirSync(runDir)) {
      const a = consider(join(runDir, f), runId);
      if (a && (finished || done?.has(a.id))) a.finished = true;
    }
  }
}

// The app's panel names a workflow after its script file (nightly-review.js → nightly-review).
// The run id shows up in the Workflow call's result in the transcript; its input has
// the script path, or the script itself with `meta.name`. Only the transcript is read:
// never the script file, which can be anywhere on disk.
const runNames = new Map<string, { name?: string; description?: string; tried: number }>();

export function runName(s: Session, runId: string): { name?: string; description?: string } {
  const key = `${s.sid}:${runId}`;
  const cached = runNames.get(key);
  if (cached && (cached.name || Date.now() - cached.tried < 30_000)) return cached;
  const entry = { name: undefined as string | undefined, description: undefined as string | undefined, tried: Date.now() };
  runNames.set(key, entry);
  if (!s.tp || !existsSync(s.tp)) return entry;
  const size = statSync(s.tp).size;
  const lines = readRange(s.tp, Math.max(0, size - 4_000_000), size).split("\n");
  let toolUseId: string | undefined;
  for (let i = lines.length - 1; i >= 0 && !toolUseId; i--) {
    if (!lines[i].includes(runId) || !lines[i].includes("tool_result")) continue;
    try {
      const row = JSON.parse(lines[i]);
      const hit = (row.message?.content ?? []).find((b: any) =>
        b?.type === "tool_result" && JSON.stringify(b.content ?? "").includes(runId));
      toolUseId = hit?.tool_use_id;
    } catch {}
  }
  if (!toolUseId) return entry;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes(toolUseId) || !lines[i].includes('"Workflow"')) continue;
    try {
      const row = JSON.parse(lines[i]);
      const use = (row.message?.content ?? []).find((b: any) => b?.type === "tool_use" && b.id === toolUseId);
      if (!use) continue;
      const input = use.input ?? {};
      const script = typeof input.script === "string" ? input.script.slice(0, 4000) : "";
      if (typeof input.scriptPath === "string") entry.name = basename(input.scriptPath).replace(/\.[cm]?js$/, "");
      if (!entry.name && typeof input.name === "string") entry.name = input.name;
      entry.name ??= script.match(/name:\s*['"`]([^'"`]+)['"`]/)?.[1];
      entry.name = short(entry.name, 80);
      entry.description = short(script.match(/description:\s*['"`]([^'"`]+)['"`]/)?.[1]);
    } catch {}
    break;
  }
  return entry;
}

// Agents the card should show right now.
export function activeAgents(s: Session): Agent[] {
  if (s.status === "ended") return [];
  const now = Date.now();
  return [...s.agents.values()]
    .filter((a) => (!a.finished && now - a.lastAt < AGENT_QUIET_MS) || waitsOnCommand(a, now))
    .filter((a) => !a.run || !s.runs.get(a.run)?.finished)
    .sort((a, b) => a.startedAt - b.startedAt);
}

// Background commands, from the end of a transcript. A Bash call that ran past its timeout,
// or was started in the background, returns a task ID; when the command ends, Claude Code
// queues a <task-notification> with that ID and a <status> to wake the session (or the agent)
// up. TaskStop ends one too. A Monitor is a watch with a task ID of its own: each event it
// sees comes as a notification with an <event> and no <status>, and it ends with one that has
// a <status>, or with an event saying it expired. The session's transcript keeps the ID in
// the result's data; an agent's keeps it only in the result's text, which starts like one of these.
const MOVED = /^Command [^\n]{0,120}?(?:running in background with ID|moved to the background \(ID): ([A-Za-z0-9_-]+)/;
const WATCHING = /^Monitor started \(task ([A-Za-z0-9_-]+)/;
const textOf = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => (typeof x?.text === "string" ? x.text : "")).join("") : "";
// The tasks a line's notifications say ended: not a Monitor's events, which say it's still watching.
function endedIn(line: string, ended: Set<string>) {
  for (const m of line.matchAll(/<task-id>([^<]+)<\/task-id>([\s\S]*?)(?:<\/task-notification>|$)/g)) {
    const rest = m[2];
    if (!rest.includes("<event>") || rest.includes("<status>") || rest.includes("Monitor expired")) ended.add(m[1]);
  }
}

const COMMANDS_TAIL = 262144;
export function openCommands(file: string, agent = false): Command[] {
  const size = statSync(file).size;
  const { started, ended } = commandsIn(file, Math.max(0, size - COMMANDS_TAIL), size, agent);
  return [...started.values()].filter((c) => !ended.has(c.id));
}
// The background commands started in [from, size) and the ones said to have ended there.
function commandsIn(file: string, from: number, size: number, agent: boolean) {
  const lines = readRange(file, from, size).split("\n");
  const described = new Map<string, { tool: string; detail?: string }>(); // Bash and Monitor calls, by tool-use ID
  const started = new Map<string, Command>();
  const ended = new Set<string>();
  // The first line is only cut short when we started reading mid-file.
  for (let i = from > 0 ? 1 : 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes("tool_use") && !line.includes("task-notification")) continue;
    let row: any;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row.type === "queue-operation" || row.type === "attachment") {
      endedIn(line, ended);
      continue;
    }
    if (Boolean(row.isSidechain) !== agent) continue; // the session's own rows, or the agent's
    const content = Array.isArray(row.message?.content) ? row.message.content : [];
    for (const b of content) {
      if (b?.type === "tool_use" && (b.name === "Bash" || b.name === "Monitor")) described.set(b.id, { tool: b.name, detail: b.input?.description });
      if (b?.type === "tool_use" && (b.name === "TaskStop" || b.name === "KillShell")) ended.add(b.input?.task_id ?? b.input?.shell_id);
      if (b?.type !== "tool_result") continue;
      const call = described.get(b.tool_use_id);
      if (!call) continue;
      const data = row.toolUseResult ?? {}, text = textOf(b.content);
      const task = call.tool === "Monitor" ? (data.taskId ?? text.match(WATCHING)?.[1]) : (data.backgroundTaskId ?? text.match(MOVED)?.[1]);
      if (typeof task !== "string") continue;
      const parsed = Date.parse(row.timestamp), at = Number.isFinite(parsed) ? parsed : Date.now();
      const watch = call.tool === "Monitor" && !data.persistent ? Number(data.timeoutMs) || Number(text.match(/expires in (\d+)m/)?.[1]) * 60_000 : 0;
      started.set(task, { id: task, at, detail: call.detail, ...(call.tool === "Monitor" ? { monitor: true } : {}), ...(watch > 0 ? { until: at + watch } : {}) });
    }
  }
  return { started, ended };
}
// The tasks the end of a transcript says ended, read again only when it grows. An agent's own
// commands can end in its session's queue rather than in its transcript.
const endedCache = new Map<string, { size: number; ended: Set<string> }>();
export function endedTasks(file: string): Set<string> {
  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    return new Set();
  }
  const cached = endedCache.get(file);
  if (cached?.size === size) return cached.ended;
  const ended = new Set<string>();
  for (const line of readRange(file, Math.max(0, size - 262144), size).split("\n")) {
    if (line.includes("task-notification") && (line.includes('"queue-operation"') || line.includes('"attachment"'))) endedIn(line, ended);
  }
  if (endedCache.size > 200) endedCache.clear();
  endedCache.set(file, { size, ended });
  return ended;
}
const runs = (c: Command, now: number) => now - c.at < COMMAND_MAX_MS && (c.until == null || now < c.until);

// A session's own commands. The first time, the transcript's last 256 KB; then it reads on from
// where it stopped (with 256 KB before that, for a line cut there or a call whose result came
// after it) and keeps the commands it knew that haven't ended, so a command started further back
// than the last 256 KB, in a turn that then wrote a lot, still counts. Past COMMANDS_MORE of new
// lines at once, or a transcript written anew, it starts over from the tail.
const COMMANDS_MORE = 4 << 20;
export function scanCommands(s: Session) {
  if (!s.tp || !existsSync(s.tp)) return;
  const size = statSync(s.tp).size;
  const was = s.commandsRead;
  if (was === size) return;
  const on = was != null && was < size && size - was <= COMMANDS_MORE;
  const from = Math.max(0, (on ? was : size) - COMMANDS_TAIL);
  const { started, ended } = commandsIn(s.tp, from, size, false);
  const now = Date.now();
  const kept = on && from > 0 ? (s.commands ?? []).filter((c) => !started.has(c.id) && !ended.has(c.id) && runs(c, now)) : [];
  s.commands = [...kept, ...[...started.values()].filter((c) => !ended.has(c.id))];
  s.commandsRead = size;
}

// An agent that ended its turn with a command of its own still running isn't done: Claude Code
// wakes it when the command ends. Read again only when its transcript grows.
function scanAgentCommands(a: Agent, size: number, session?: string) {
  if (!a.file) return;
  if (a.commandsRead !== size) {
    a.commandsRead = size;
    a.commands = openCommands(a.file, true);
  }
  if (!a.commands?.length) return;
  if (session) {
    const ended = endedTasks(session);
    a.commands = a.commands.filter((c) => !ended.has(c.id));
  }
  const last = a.commands.at(-1);
  if (last) {
    a.tool = last.monitor ? "Monitor" : "Bash";
    a.detail = last.detail ?? a.detail;
  }
}
const waitsOnCommand = (a: Agent, now: number) => Boolean(a.commands?.some((c) => runs(c, now)));

// Background commands the card should show right now.
export function activeCommands(s: Session): Command[] {
  if (s.status === "ended") return [];
  const now = Date.now();
  return (s.commands ?? []).filter((c) => runs(c, now));
}

// A folder's time changes when a file is added to it, not when one grows. So a session with
// no agent at work and no workflow run still open needs a walk only when its subagents
// folder or its workflows folder changed: a new agent or a new run.
const folderSig = new Map<string, string>();
export function folderSignature(s: Session): string {
  const dir = sessionDir(s);
  if (!dir) return "";
  const mtime = (p: string) => {
    try {
      return statSync(p).mtimeMs;
    } catch {
      return -1;
    }
  };
  const sub = join(dir, "subagents");
  return `${dir}|${mtime(sub)}|${mtime(join(sub, "workflows"))}|${mtime(join(dir, "workflows"))}`;
}
export function needsWalk(s: Session, now = Date.now()): boolean {
  if (activeAgents(s).length) return true; // its transcript grows without the folder changing
  for (const r of s.runs.values()) if (!r.finished && now - r.startedAt < RUN_DIR_MS) return true;
  for (const a of s.agents.values()) if (!a.finished && !a.file) return true; // heard from, file not found yet
  const sig = folderSignature(s);
  if (folderSig.get(s.sid) === sig) return false;
  folderSig.set(s.sid, sig);
  return true;
}
export let walks = 0; // sessions walked since the start, for tests

const agentSig = new Map<string, string>();
export function scanAllAgents() {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (s.status === "ended" || now - s.last > FORGET_MS) {
      folderSig.delete(s.sid);
      continue;
    }
    try {
      if (needsWalk(s, now)) {
        walks++;
        scanAgents(s);
      }
    } catch {
      folderSig.delete(s.sid); // try again next pass
    }
    // A finished turn may have left a command running; one still at work shows anyway.
    if ((s.status === "done" || s.status === "idle") && now - s.last < COMMAND_MAX_MS) {
      try {
        scanCommands(s);
      } catch {}
    }
    // Keep memory flat: finished agents and runs go after a while.
    for (const [id, a] of s.agents) if ((a.finished || now - a.lastAt > AGENT_QUIET_MS) && now - a.lastAt > 600_000 && !waitsOnCommand(a, now)) s.agents.delete(id);
    for (const [id, r] of s.runs) if (r.finished && now - r.startedAt > RUN_DIR_MS) s.runs.delete(id);
  }
  // Each session whose agents or commands changed, on its own.
  for (const s of sessions.values()) {
    const sig = JSON.stringify([activeAgents(s).map((a) => [a.id, a.tool, a.detail, a.tokens, a.phase]), activeCommands(s).map((c) => c.id)]);
    if (agentSig.get(s.sid) === sig) continue;
    agentSig.set(s.sid, sig);
    bump(s);
  }
  for (const sid of agentSig.keys()) if (!sessions.has(sid)) agentSig.delete(sid);
}
