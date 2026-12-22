// Checks that run on a timer: whether a session's process is still there, and how a turn ended.

import { existsSync, statSync } from "node:fs";
import { basename } from "node:path";
import { acknowledges, classifyClosing, namesIn, type Other } from "../closing.ts";
import { type Session, sessions, bump, localToCli, appTitles } from "./state.ts";
import { fastOf, modelOf, setStatus } from "./session.ts";
import { readRange } from "./log.ts";
import { HANDOFF_PENDING_MS } from "./config.ts";
import { APP_SUMMARY_WAIT_MS, appWaits, applyAppAsk, hasAppFile, noteRelays, relativesOf } from "./desktop.ts";
import { sameQuestion } from "./answers.ts";
import { activeAgents, scanCommands } from "./agents.ts";
import { pendingReminders } from "./tasks.ts";
import { moveTurn, noteTurn } from "./stats.ts";

export function isClaudeProcess(pid: number): boolean {
  const r = Bun.spawnSync(["ps", "-o", "comm=", "-p", String(pid)]);
  return /claude/i.test(r.stdout.toString());
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === "EPERM";
  }
}

const CLOSED_MID = "Closed in the middle of a turn"; // the note on a session closed while it worked

// Lessons from claude-glance and Vibe Notch: the hook's parent pid tells us whether
// the session's process still exists, and we confirm once that it is Claude so a
// recycled pid does not keep a dead session on the strip.
export function checkProcesses() {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (s.status === "ended" || !s.pid) continue;
    let alive = isAlive(s.pid);
    if (alive && s.pidChecked !== s.pid) {
      alive = isClaudeProcess(s.pid);
      if (alive) s.pidChecked = s.pid;
    }
    if (!alive) {
      if (s.status === "working" || s.status === "waiting") s.note = CLOSED_MID;
      setStatus(s, "ended", now, s.last); // its time working ends at its last sign of life
      s.reminders = undefined; // they lived in its process
      bump(s);
    }
  }
  // Drop reminders that have fired or run out, so the cards update on their own.
  for (const s of sessions.values()) {
    if (!s.reminders?.length) continue;
    const keep = new Set(pendingReminders(s, now).map((r) => r.id));
    if (keep.size !== s.reminders.length) {
      s.reminders = s.reminders.filter((r) => keep.has(r.id));
      bump(s);
    }
  }
}

// How the newest turn in a transcript ended, from its last user or assistant line:
//   interrupted  you stopped it (Claude Code writes a marker line)
//   error        an API error ended it (isApiErrorMessage, e.g. server_error, rate_limit)
//   text         a closing message; its text says whether it asks you something
//   none         still mid-turn (a tool call or a tool result is the last thing)
// ended: Claude Code wrote that the turn's Stop hooks ran after its last reply.
// model: the model of that last reply, for a session in a terminal (the app's file says it otherwise).
// fast: whether that reply ran in fast mode, when it says.
// code: an API error's own name (such as rate_limit or overloaded_error), for Insights.
// reminder: a closing that asks nothing new, only reminds you of what's still open (remindsOnly).
export type LastTurn = { reminder?: boolean; kind: "interrupted" | "error" | "text" | "none"; text?: string; ended?: boolean; model?: string; fast?: boolean; code?: string };

export const textOf = (row: any): string => {
  const c = row.message?.content;
  return typeof c === "string" ? c
    : Array.isArray(c) ? c.filter((b: any) => b?.type === "text").map((b: any) => b.text ?? "").join("\n") : "";
};

// Whether the reply at line i only reminds you of what you left for later: you wrote just an
// "ok" or a "not yet", it answered without using a tool, and it has no question. What it then
// says waits for you ("the pots stay unpainted until you pick a color") you already know. Your
// "ok" isn't one when it answers a question, as a yes: what the session needs next is new.
function remindsOnly(lines: string[], i: number, first: number): boolean {
  let prompt: string | undefined;
  for (; i >= first; i--) {
    let row: any;
    try {
      row = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (row.isSidechain || row.isMeta || (row.type !== "user" && row.type !== "assistant")) continue;
    const blocks: any[] = Array.isArray(row.message?.content) ? row.message.content : [];
    const text = textOf(row).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
    if (prompt === undefined) {
      if (blocks.some((b) => b?.type === "tool_use" || b?.type === "tool_result")) return false;
      if (row.type === "assistant") {
        if (text.includes("?")) return false;
        continue;
      }
      const kind = acknowledges(text);
      if (kind !== "ok") return kind === "later";
      prompt = text;
    } else {
      // The turn before: its closing message, and its next-step box, which comes before it.
      if (row.type === "user" && text && !blocks.some((b) => b?.type === "tool_result")) return true;
      if (row.type !== "assistant") continue;
      if (text.includes("?") || blocks.some((b) => b?.type === "tool_use" && b.input?.ask)) return false;
    }
  }
  return false; // its start isn't in what was read: not known
}

export function readLastTurn(tp: string): LastTurn {
  const size = statSync(tp).size;
  const from = Math.max(0, size - 262144);
  const lines = readRange(tp, from, size).split("\n");
  let ended = false;
  // The first line is only cut short when we started reading mid-file.
  for (let i = lines.length - 1; i >= (from > 0 ? 1 : 0); i--) {
    let row: any;
    try {
      row = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (row.isSidechain || row.isMeta) continue;
    if (row.type === "system" && row.subtype === "stop_hook_summary") {
      ended = true;
      continue;
    }
    if (row.type === "user") {
      return textOf(row).includes("[Request interrupted by user") ? { kind: "interrupted" } : { kind: "none" };
    }
    if (row.type !== "assistant") continue;
    const text = textOf(row).trim();
    if (row.isApiErrorMessage) return { kind: "error", text: text || row.error || "API error", code: typeof row.error === "string" ? row.error.slice(0, 40) : undefined };
    const model = modelOf(row);
    const fast = fastOf(row);
    return text ? { kind: "text", text, ended, model, fast, reminder: remindsOnly(lines, i, from > 0 ? 1 : 0) } : { kind: "none", ended, model, fast };
  }
  return { kind: "none" };
}

// What the closing rules read a message against: every other session, with the app's ID
// for it and its names (titles and folder), and this session's own names.
export function closingContext(s: Session): [Other[], string[]] {
  const namesOf = (sid: string) => {
    const x = sessions.get(sid);
    return [x?.title, appTitles.get(sid), x?.cwd ? basename(x.cwd) : undefined].filter((n): n is string => Boolean(n));
  };
  const localOf = new Map([...localToCli].map(([local, sid]) => [sid, local]));
  const sids = new Set([...sessions.keys(), ...localToCli.values()]);
  sids.delete(s.sid);
  return [[...sids].map((sid) => ({ sid, local: localOf.get(sid), names: namesOf(sid) })), namesOf(s.sid)];
}

// The Claude Code ID of a session the Claude app names by its own ID, whole or its first
// characters: none until the app's file for it says one.
export function cliOf(key: string): string | undefined {
  const exact = localToCli.get(key);
  if (exact) return exact;
  const hits = [...localToCli].filter(([local]) => local.startsWith(key));
  return hits.length === 1 ? hits[0][1] : undefined;
}
const linksOf = (c: ReturnType<typeof classifyClosing> | undefined): Session["relayLinks"] =>
  c?.links.length ? c.links.map((l) => ({ ...l, known: Boolean(cliOf(l.key)) })) : undefined;

// A closing that linked a session the app hadn't started yet ("[Draft review](#local_…) is
// paused before its first step. Open that session and approve its plan."): once the app gives
// it a Claude Code ID, the closing is read again knowing it, and a request it passes on is
// that session's from then on, as if it had been known at the turn's end.
function relinkLate(s: Session) {
  const late = s.relayLinks?.filter((l) => !l.known && cliOf(l.key));
  if (!late?.length) return;
  for (const l of late) l.known = true;
  const last: LastTurn = s.tp && existsSync(s.tp) ? readLastTurn(s.tp) : { kind: "none" };
  if (last.kind !== "text" || last.reminder) return;
  const c = classifyClosing(last.text!, ...closingContext(s));
  s.relays = c.relays;
  if (s.ask || s.relayed?.length) return; // the next-step box's question is its own
  if (s.appAsk?.text && s.askText === s.appAsk.text) s.relayed = noteRelays(s, s.appAsk.text);
  else if (c.ask && c.relayed.length) s.relayed = c.relayed;
  if (s.relayed?.length) bump(s);
}

// A turn that asks you something on behalf of a session it links to is answered once that
// session gets a message after the turn ended: you went there and answered. Or once that
// session has moved on since and asks you nothing now: after a restart its messages from
// before aren't read again, and the Claude app's note on this turn still asks.
const askingNow = (x: Session) => x.status === "waiting" || (x.status === "done" && x.outcome === "asks");
export function checkRelayed() {
  for (const s of sessions.values()) {
    // Closed too, while the app still marks its question: it needs you there (src/snapshot.ts).
    if (s.outcome !== "asks" || !(s.status === "done" || (s.status === "ended" && appWaits(s)))) continue;
    relinkLate(s);
    // Its closing said a session it starts will ask you: the side sessions started from it
    // since that turn began are where the questions are.
    if (!s.relayed?.length && s.relaysAhead) {
      const sides = (relativesOf(s.sid).sides ?? []).map((x) => x.sid)
        .filter((sid) => (sessions.get(sid)?.first ?? 0) >= (s.lastPrompt ?? s.since));
      if (sides.length) s.relayed = sides;
    }
    if (!s.relayed?.length) continue;
    if (s.relayed.some((sid) => {
      const x = sessions.get(sid);
      return !!x && ((x.lastPrompt ?? 0) > s.since || (x.since > s.since && !askingNow(x)));
    })) {
      s.outcome = "done";
      s.askText = undefined;
      s.relayed = undefined;
      bump(s);
    }
  }
}

// The session a message from another one came from: the Claude app's ID for it, or its process.
function senderOf(from: string): string | undefined {
  if (from.startsWith("local_")) return localToCli.get(from);
  const pid = Number(from.slice(4));
  for (const x of sessions.values()) if (x.pid === pid) return x.sid;
  return undefined;
}
// When session x got a message from session sid, at `since` or after. An app-only session
// (no events yet) got nothing we know of.
const heardFrom = (x: Session | undefined, sid: string, since: number) => x?.heard?.find((h) => h.t >= since && senderOf(h.from) === sid)?.t;
// Whether a session other than `except` got a message from sid since then.
const heardElsewhere = (sid: string, since: number, except: string) =>
  [...sessions.values()].some((x) => x.sid !== except && heardFrom(x, sid, since) != null);

// A turn that hands your next step to another session: what it asks of you (`text`) names
// that session, and the turn sent it a message, so the step is there now ("The order is with
// Shed now. Approve it in Shed once it shows the totals."). Two signals, so a word that is
// also a session's name ("the tide chart") hands nothing: the named session got a message
// from this one since the turn started, or the turn sent a message, names just one session
// and no other session got it.
export function handoffFor(s: Session, text: string | undefined): Session["handoff"] {
  if (!text) return undefined;
  const at = s.lastPrompt ?? s.since;
  const named = namesIn(text, ...closingContext(s));
  if (!named.length) return undefined;
  const got = named.map((sid) => ({ sid, t: heardFrom(sessions.get(sid), s.sid, at) })).filter((x) => x.t != null);
  if (got.length === 1) return { to: got[0].sid, at, got: got[0].t };
  if (got.length || named.length !== 1 || (s.sentAt ?? 0) < at || heardElsewhere(s.sid, at, named[0])) return undefined;
  return { to: named[0], at };
}

// A step handed to another session is that session's once, after getting the message, it asks
// you something or you write to it yourself: this turn is done for good, as when you answer a
// relayed question there. Until then the card waits on what the other session does
// (src/snapshot.ts). A message that went to another session instead, or that hasn't arrived
// in half an hour, hands nothing: the step is back here.
export function checkHandoffs() {
  const now = Date.now();
  for (const s of sessions.values()) {
    const h = s.handoff;
    if (!h) continue;
    if (s.outcome !== "asks" || (s.status !== "done" && s.status !== "ended")) continue;
    const x = sessions.get(h.to);
    if (h.got == null) {
      const t = heardFrom(x, s.sid, h.at);
      if (t == null) {
        if (heardElsewhere(s.sid, h.at, h.to) || now - s.since >= HANDOFF_PENDING_MS) {
          s.handoff = undefined;
          bump(s);
        }
        continue;
      }
      h.got = t;
      bump(s);
    }
    if (!x) continue;
    const yours = x.lastPrompt != null && x.lastPrompt > h.got! && !x.heard?.some((m) => m.t === x.lastPrompt);
    if (yours || (x.since >= h.got! && (askingNow(x) || (x.status === "ended" && x.outcome === "asks" && appWaits(x))))) {
      s.outcome = "done";
      s.askText = undefined;
      s.handoff = undefined;
      bump(s);
    }
  }
}

// A card that asked you is done after all: nothing in its turn waits on you.
export function settle(s: Session) {
  s.outcome = "done";
  moveTurn(s, "asks", "done");
  s.askText = undefined;
  s.relayed = undefined;
  s.handoff = undefined;
  bump(s);
}

// After a restart the log resumes where it stopped, so a turn read before isn't read again,
// and which sessions it passes on isn't saved. For each session still asking you, read its
// closing once more for that: the one place the same question shows is the session it's from.
// Its words are read again too, so a newer version of the rules fixes a card saved before it.
export function relinkRelays() {
  for (const s of sessions.values()) {
    if (s.status !== "done" || s.outcome !== "asks" || s.relays || !s.tp || !existsSync(s.tp)) continue;
    const last = readLastTurn(s.tp);
    if (last.kind !== "text") continue;
    s.reminds = Boolean(last.reminder);
    if (last.reminder && !s.ask) {
      settle(s);
      continue;
    }
    const c = classifyClosing(last.text!, ...closingContext(s));
    s.relays = c.relays;
    s.relayLinks = linksOf(c);
    // What was saved with it wins where the closing alone can't tell (its next-step box isn't
    // read again, and the side sessions it relays to were found from its turn's start).
    s.relaysAhead = s.relaysAhead || (!s.ask && !c.ask && c.ahead) || undefined;
    // Its own question passes on what it names; with none, the ask came from the app's
    // note, which then is the other session's (as applyAppAsk reads it).
    const named = c.ask ? c.relayed : c.relays.length ? c.relays : undefined;
    s.relayed = named?.length ? named : s.relayed;
    const reworded = Boolean(c.askText && !s.ask && s.askText && c.askText !== s.askText);
    if (reworded) s.askText = c.askText;
    if (s.relayed?.length || reworded) bump(s);
  }
}

// Once a turn has ended, tell apart "done", "asks you" and "error". Waits a moment
// after Stop so the closing message is in the transcript.
export function classifyTurn(s: Session) {
  const last: LastTurn = s.tp && existsSync(s.tp) ? readLastTurn(s.tp) : { kind: "none" };
  const closing = last.kind === "text" ? classifyClosing(last.text!, ...closingContext(s)) : undefined;
  // A request without a question mark is a guess, and the Claude app's summary of the turn
  // can say it's done. For a session the app knows, wait a few seconds for that summary
  // (desktop.ts watches its file), so a wrong guess never sounds or badges first.
  const guess = !s.ask && !last.reminder && closing?.ask && !(closing.askText ?? "").includes("?");
  const summaryIn = s.appAsk && s.appAsk.edge >= s.since - 10_000;
  if (guess && !summaryIn && hasAppFile(s.sid) && Date.now() - s.since < 800 + APP_SUMMARY_WAIT_MS) return;
  s.classified = true;
  if (last.model && !hasAppFile(s.sid)) s.model = last.model; // a terminal's: the app's file says it otherwise
  if (last.fast !== undefined) s.fast = last.fast || undefined; // fast mode, from the reply itself, in the app or a terminal
  try {
    scanCommands(s); // now, so a command that ended during the turn doesn't show for a moment
  } catch {}
  readVerdict(s, last, closing);
  // Once per turn, for Insights: how it ended (stopped: the transcript says you stopped it).
  noteTurn(s, last.kind === "interrupted" ? "stopped" : s.outcome!, s.since, `${last.code ?? ""} ${s.errorText ?? ""}`);
  bump(s);
  applyAppAsk(s); // the app's summary may already be in
}

// How the turn ended, from its closing and its next-step box.
function readVerdict(s: Session, last: LastTurn, closing: ReturnType<typeof classifyClosing> | undefined) {
  s.reminds = Boolean(last.reminder);
  s.relays = closing?.relays;
  s.relayLinks = linksOf(closing);
  // Only when the turn asks nothing of its own: the question then came from the app's note.
  s.relaysAhead = (!s.ask && !closing?.ask && closing?.ahead) || undefined;
  s.relayed = undefined;
  s.handoff = undefined;
  if (last.kind === "error") {
    s.outcome = "error";
    s.errorText = last.text?.slice(0, 160);
  } else if (s.ask) {
    s.outcome = "asks"; // the question in the app's next-step box
    s.handoff = handoffFor(s, s.ask);
  } else if (closing?.ask && !last.reminder) {
    s.outcome = "asks";
    s.askText = closing.askText;
    s.relayed = closing.relayed;
    s.handoff = handoffFor(s, closing.askText);
  } else {
    s.outcome = "done";
  }
  // Buttons held over a turn you didn't start (src/session.ts): back when it asks the same again.
  const kept = s.kept;
  s.kept = undefined;
  if (kept && s.outcome === "asks" && !s.answers?.length && sameQuestion(kept.ask, s.ask ?? s.askText)) s.answers = kept.answers;
}

// A closed session whose turn was never read (it closed within a second of the turn's end,
// or before closed sessions kept how their turn ended) while the Claude app's note says that
// turn needs you: read it now as at the turn's end, so the note can tell the question from a
// relay or the next-step box's word. Its turn was counted then, so it isn't counted again.
export function classifyEnded(s: Session) {
  const last: LastTurn = s.tp && existsSync(s.tp) ? readLastTurn(s.tp) : { kind: "none" };
  readVerdict(s, last, last.kind === "text" ? classifyClosing(last.text!, ...closingContext(s)) : undefined);
  s.classified = true;
  bump(s);
  applyAppAsk(s);
}

export function checkTurns() {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (s.status === "done" && !s.classified && now - s.since >= 800) classifyTurn(s);
    else if (s.status === "ended" && !s.classified && appWaits(s) && s.note !== CLOSED_MID && !s.archived) classifyEnded(s);
  }
}

// Lesson from Vibe Notch: pressing Stop (Esc) ends a turn without a Stop hook, and so
// does an API error. If a session looks busy but went quiet with no tool running,
// look at how its transcript ends.
export function checkQuietTurns() {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (s.status !== "working" || s.inFlight > 0 || !s.tp) continue;
    if (now - s.lastMain < 8000 || !existsSync(s.tp)) continue;
    const last = readLastTurn(s.tp);
    // A turn that ended without its Stop reaching us (a session saved as working
    // before the app's idle compaction stopped counting as work): it's over.
    if (last.ended && now - s.lastMain >= 60_000 && activeAgents(s).length === 0) {
      setStatus(s, "done", s.lastMain || now);
      s.tool = s.detail = undefined;
      s.classified = false; // checkTurns() reads how it ended
      bump(s);
      continue;
    }
    if (last.kind !== "interrupted" && last.kind !== "error") continue;
    setStatus(s, "done", now, s.last);
    s.tool = s.detail = undefined;
    s.classified = true;
    if (last.kind === "interrupted") {
      s.note = "You stopped it";
      s.outcome = "done";
    } else {
      s.outcome = "error";
      s.errorText = last.text?.slice(0, 160);
    }
    noteTurn(s, last.kind === "interrupted" ? "stopped" : "error", s.since, `${last.code ?? ""} ${s.errorText ?? ""}`);
    bump(s);
  }
}
