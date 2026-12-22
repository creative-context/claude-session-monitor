// Allowing or denying a permission from a session's card. When a session asks for a
// permission, the plugin's permission hook (plugin/) sends the ask here and holds: the tool's
// name, what it asks for (the command, the file, the address… as one line), an ID of its own
// and the subagent's ID, if one asks. The ask itself puts the session in the wait, a second
// after it came if nothing settled it by then: Claude Code runs the plugin's hook before the
// others, so the permission's own hook line comes only once the plugin lets go of it. While the
// session shows that wait, its card shows what it asks with Allow and Deny; a click answers the
// held request, and the session runs or refuses the tool. The app's own dialog stays up the whole time: answered there (or once the
// session moves on any other way), the held request ends with 410 and the hook leaves the
// decision to the dialog. All of it lives in memory only, apart from the sessions, so none of
// it reaches sessions.db; nothing here is ever written to a file or to a log line.
//
//   POST /api/permission/:sid         {"id", "tool", "what", "agent"?}  the mod: held up to 20 s
//   POST /api/permission/:sid/decide  {"id", "allow": true|false}       the page: your decision
//
// Both need the x-csm header, like /api/answer, and the kit's host check.

import { type Session, sessions, bump, bumpView } from "./state.ts";
import { setWaiting, toolOver, wantsPermission } from "./session.ts";
import { fromPage, fromPlugin, signed } from "./keys.ts";
import { safe } from "./server-kit.ts";
import { noteCard } from "./stats.ts";

const ms = (name: string, fallback: number) => Number(process.env[name]) || fallback; // the tests shorten them
export const PERMIT_HOLD_MS = ms("CSM_PERMIT_HOLD_MS", 20_000); // how long the mod's request is held
const HEARD_MS = ms("CSM_PERMIT_HEARD_MS", 25_000); // a mod that asked this recently is still there
const GRACE_MS = ms("CSM_PERMIT_GRACE_MS", 1000); // an ask puts its session in the wait after this: one the Claude app allows by itself is over sooner
const SHOW_MS = ms("CSM_PERMIT_SHOW_MS", 10_000); // an ask whose session can't show the wait by then (not known yet, closed) is dropped
const GIVE_UP_MS = ms("CSM_PERMIT_GIVE_UP_MS", 20_000); // a decision no mod picked up by then wasn't sent
const JUST_MS = ms("CSM_PERMIT_JUST_MS", 2000); // how long the card says what you decided before it shows another ask
const GONE_MS = 60_000; // a dropped ask's ID answers 410 this long, for a round already on its way

export const MAX_WHAT = 300;
const BODY_MAX = 8192;

type Waiter = { resolve: (r: Response) => void; timer: ReturnType<typeof setTimeout> };
// held: the mod asks and nothing is decided; sending: decided, not yet handed to the mod;
// sent: handed over, kept until the session leaves the wait; failed: no mod took it in time.
export type PermitState = "held" | "sending" | "sent" | "failed";
type Ask = {
  sid: string; id: string; tool: string; what: string; agent?: string;
  at: number; // when it first arrived
  heard: number; // the mod's last request for it
  seen: boolean; // its session showed the permission wait while it was here
  state: PermitState;
  allow?: boolean;
  decided?: number; // when you clicked
  again?: boolean; // the session asks all the same after your answer (stillAsks)
  waiter?: Waiter; // the mod's request, while it's held
  timer?: ReturnType<typeof setTimeout>; // giving up on a decision
};

// Each session's asks, oldest first (parallel subagents can ask at once).
const asks = new Map<string, Ask[]>();
// Asks dropped lately, by "sid id", so a request for one gets 410 instead of starting it over.
const gone = new Map<string, number>();

const later = (ms: number, fn: () => void) => setTimeout(safe("permission", fn), Math.max(0, ms));
const none = (status: number) => new Response(null, { status });
const decision = (a: Ask) => Response.json({ decision: a.allow ? "allow" : "deny" });

// The session shows the permission wait.
const waits = (s: Session | undefined): s is Session =>
  !!s && !s.archived && s.status === "waiting" && s.waitKind === "permission";
// Its mod is there: holding a request now, or asked a moment ago (between two rounds).
const asking = (a: Ask, now: number) => !!a.waiter || now - a.heard < HEARD_MS;
const here = (a: Ask) => asks.get(a.sid)?.includes(a) ?? false;

function end(a: Ask, w: Waiter, r: Response) {
  clearTimeout(w.timer);
  if (a.waiter === w) a.waiter = undefined;
  w.resolve(r);
  // A request that ended with nothing: if the mod doesn't ask again, the ask goes.
  if (r.status === 204) later(HEARD_MS + 50, () => checkPermits());
}

// In server.log, so a card that showed a permission without Allow and Deny can be told apart:
// the plugin never asked, its key was refused, or the session never showed the wait. The
// session's ID cut to 8 characters and the tool's name; never what the tool would do.
const short = (sid: string) => sid.slice(0, 8);
let refusedAt = 0;
function noted(a: Ask) {
  const how = a.again ? `${a.allow ? "allowed" : "denied"} from the card, but the session still asks in its own dialog`
    : a.state === "sent" || a.state === "sending" ? (a.allow ? "allowed from the card" : "denied from the card")
    : a.seen ? "settled in the session's dialog, or the session moved on" : "the session never showed the wait";
  console.log(`Permission ask for ${short(a.sid)} (${a.tool}${a.agent ? ", a subagent" : ""}) ended: ${how}.`);
}

function drop(a: Ask, now: number) {
  noted(a);
  // Settled elsewhere: the plugin now lets its hook line through, too late to mean anything (src/session.ts).
  const s = sessions.get(a.sid);
  if (s && a.seen && a.state === "held" && !a.agent && !waits(s)) s.passed = { tool: a.tool, at: now };
  if (a.waiter) end(a, a.waiter, none(410));
  clearTimeout(a.timer);
  const rest = (asks.get(a.sid) ?? []).filter((x) => x !== a);
  if (rest.length) asks.set(a.sid, rest);
  else asks.delete(a.sid);
  gone.set(`${a.sid} ${a.id}`, now);
}

// Hands the decision to the mod's request: the session runs or refuses the tool. The ask then
// stays "sent" until the session leaves the wait (after an allow that's only when the tool
// finishes, however long it takes), and checkPermits drops it.
function hand(a: Ask) {
  a.state = "sent";
  clearTimeout(a.timer);
  if ((asks.get(a.sid)?.length ?? 0) > 1) later(a.decided! + JUST_MS + 20 - Date.now(), bumpView); // the next one shows
}

// Your answer didn't settle it: a decision the session took runs no other hook, so its
// permission's own hook line after your click means its dialog still asks (a tool only the
// Claude app's own card can approve, or a mod that stopped listening just then).
const stillAsks = (s: Session, a: Ask) => a.decided !== undefined && !!s.asked && s.asked.at >= a.decided &&
  s.asked.tool === a.tool && (s.asked.agent ?? "") === (a.agent ?? "");

// Ends what's settled, in the same pass as the event that settled it (server.ts runs it on
// every change) and on the 3 s tick: an ask whose session showed the wait and left it (the
// tool ran or failed, the turn stopped, a new prompt, it ended or was archived), one whose
// session never showed the wait in time, one whose mod stopped asking, and one you answered
// while the session still asks, whose card then needs you again. It also puts a
// session in the wait its ask is for (GRACE_MS).
let checking = false;
export function checkPermits(now = Date.now()) {
  if (checking) return;
  checking = true;
  try {
    let changed = false;
    for (const [sid, list] of [...asks]) {
      const s = sessions.get(sid);
      let inWait = waits(s);
      for (const a of [...list]) {
        if (!inWait && !a.seen && s && now - a.at >= GRACE_MS && a.state === "held" && asking(a, now)) {
          if (toolOver(s, a.tool, a.agent, a.at)) { // it ran already: nothing to ask you
            drop(a, now);
            changed = true;
            continue;
          }
          if (!s.archived && s.status !== "waiting" && s.status !== "ended") {
            setWaiting(s, "permission", wantsPermission(a.tool), a.at, a.agent, a.agent ? undefined : a.tool);
            bump(s);
            inWait = true;
          }
        }
        if (inWait && stillAsks(s!, a)) {
          a.again = true;
          s!.wait = `Still wants permission to use ${a.tool}`;
          bump(s!);
          drop(a, now);
          changed = true;
          continue;
        }
        // Its own wait, not the end of the one before: an ask can come before the line that ends
        // that one (you denied a tool, and Claude asks for the next).
        if (inWait && now - a.at >= GRACE_MS) a.seen = true;
        const settled = inWait
          ? a.state === "held" && !asking(a, now)
          : a.seen || now - a.at >= SHOW_MS;
        if (!settled) continue;
        drop(a, now);
        changed = true;
      }
    }
    for (const [key, at] of gone) if (now - at >= GONE_MS) gone.delete(key);
    if (changed) bumpView();
  } finally {
    checking = false;
  }
}

// What the card shows while the session shows the permission wait: a decision on its way or
// not sent, then the oldest ask its mod is asking about, then one you decided. One you just
// decided stays a moment before the next takes its place, so a second click on Allow never
// lands on a command you haven't read.
export function permitOf(s: Session, now = Date.now()) {
  if (!waits(s)) return undefined;
  const list = asks.get(s.sid) ?? [];
  const a = list.find((x) => x.state === "sending" || x.state === "failed" || (x.state === "sent" && now - x.decided! < JUST_MS)) ??
    list.find((x) => x.state === "held" && asking(x, now)) ?? list.find((x) => x.state === "sent");
  if (!a) return undefined;
  return { id: a.id, tool: a.tool, what: a.what, state: a.state, ...(a.allow !== undefined ? { allow: a.allow } : {}) };
}

// ---------------------------------------------------------------- the routes

const SID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const text = (v: unknown, min: number, max: number) => typeof v === "string" && v.length >= min && v.length <= max;
export const oneLine = (v: string) => v.replace(/\s+/g, " ").trim().slice(0, MAX_WHAT);

export function permissionRoutes(req: Request, url: URL): Response | Promise<Response> | undefined {
  const m = url.pathname.match(/^\/api\/permission\/([^/]+)(\/decide)?$/);
  if (!m) return undefined;
  if (req.headers.get("x-csm") !== "1") return none(403);
  const sid = m[1];
  // Deciding needs the window's key; holding an ask needs the plugin's (src/keys.ts).
  if (m[2]) {
    if (!fromPage(req)) return none(403);
    if (!SID.test(sid)) return none(404);
    return req.method === "POST" ? decide(req, sid) : none(405);
  }
  if (!fromPlugin(req)) {
    // Once a minute at most: a plugin with an old key keeps asking every round.
    if (Date.now() - refusedAt > 60_000) { refusedAt = Date.now(); console.log(`Permission ask for ${short(sid)} refused: the plugin's key isn't this server's.`); }
    return none(403);
  }
  if (!SID.test(sid)) return signed(req, none(404));
  return signed(req, req.method === "POST" ? hold(req, sid) : none(405));
}

async function body(req: Request): Promise<any> {
  try {
    const raw = await req.text();
    if (raw.length > BODY_MAX) return null;
    const b = JSON.parse(raw);
    return b && typeof b === "object" && !Array.isArray(b) ? b : null;
  } catch {
    return null;
  }
}

// The mod's request: the decision as soon as there is one, 204 after 20 s with none (it asks
// again with the same ID), or 410 once the ask is settled. A newer request for the same ask
// ends the older one. An ask may come before its session's hook line, or before its session
// is known at all.
async function hold(req: Request, sid: string): Promise<Response> {
  const b = await body(req);
  if (!b || !text(b.id, 1, 64) || !text(b.tool, 1, 100) || typeof b.what !== "string") return none(400);
  if (b.agent !== undefined && !text(b.agent, 0, 64)) return none(400);
  if (gone.has(`${sid} ${b.id}`)) return none(410);
  const now = Date.now();
  let a = asks.get(sid)?.find((x) => x.id === b.id);
  // The same ID always asks the same thing: a request that names another tool, line or agent
  // for it is refused, so the card can't show one command while Allow goes to another.
  if (a && (a.tool !== b.tool.replace(/\s+/g, " ").trim() || a.what !== oneLine(b.what) || (a.agent ?? "") !== (b.agent ?? ""))) return none(409);
  if (!a) {
    a = {
      sid, id: b.id, tool: b.tool.replace(/\s+/g, " ").trim(), what: oneLine(b.what),
      ...(b.agent ? { agent: b.agent as string } : {}),
      at: now, heard: now, seen: false, state: "held",
    };
    asks.set(sid, [...(asks.get(sid) ?? []), a]);
    console.log(`Permission ask for ${short(sid)} (${a.tool}${a.agent ? ", a subagent" : ""}): the plugin hands it to the card.`);
    later(GRACE_MS + 20, () => checkPermits()); // its session shows the wait
    later(SHOW_MS + 50, () => checkPermits()); // dropped if its session never shows the wait
    if (sessions.has(sid)) bumpView();
  }
  const ask = a;
  ask.heard = now;
  if (ask.waiter) end(ask, ask.waiter, none(204));
  if (ask.state === "sending") {
    hand(ask);
    bumpView();
    return decision(ask);
  }
  if (ask.state === "sent") return decision(ask); // its answer got lost on the way: the same again
  return new Promise<Response>((resolve) => {
    const w: Waiter = { resolve, timer: later(PERMIT_HOLD_MS, () => end(ask, w, none(204))) };
    ask.waiter = w;
    req.signal?.addEventListener("abort", () => end(ask, w, none(204)));
    checkPermits(); // its session may show the wait already, or have moved on
  });
}

// The page's click. 204 taken; 404 no such ask; 409 already decided or settled, or its
// session doesn't show the permission wait.
async function decide(req: Request, sid: string): Promise<Response> {
  const b = await body(req);
  if (!b || !text(b.id, 1, 64) || typeof b.allow !== "boolean") return none(400);
  const now = Date.now();
  checkPermits(now);
  const a = asks.get(sid)?.find((x) => x.id === b.id);
  if (!a) return none(gone.has(`${sid} ${b.id}`) ? 409 : 404);
  if (a.state !== "held" || !waits(sessions.get(sid))) return none(409);
  a.allow = b.allow;
  a.decided = now;
  a.state = "sending";
  noteCard(sid, now); // for Insights: decided from the card, which ends its needs-you time
  if (a.waiter) {
    const w = a.waiter;
    hand(a);
    end(a, w, decision(a));
  } else {
    // The mod is between two rounds: its next request takes it.
    a.timer = later(GIVE_UP_MS, () => {
      if (!here(a) || a.state !== "sending") return;
      a.state = "failed";
      bumpView();
    });
  }
  bumpView();
  return none(204);
}
