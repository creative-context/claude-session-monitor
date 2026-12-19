// Claude Session Monitor server. Reads the events the hook appends to ~/.claude-session-monitor/events.jsonl, keeps
// one small state per Claude Code session, and pushes it to the strip page.
//
//   bun server.ts            → http://127.0.0.1:4747
//
// Read-only toward Claude: it never writes to ~/.claude or to the desktop app's files.
// This file is the web server, the timers and startup; the parts live in src/, and the app
// carries them bundled into one server.js (app/build.sh).

import { type FSWatcher, mkdirSync, statSync, watch } from "node:fs";
import { join } from "node:path";
import { CLAUDE_WEB, CLOUD, CLOUD_EVERY_MS, DIR, LOG, PORT, PROJECTS, TOKENS } from "./src/config.ts";
import { bumpView, onBump, sessions, version } from "./src/state.ts";
import { hydrate, checkAppAsks } from "./src/session.ts";
import { makePluginKey } from "./src/keys.ts";
import { lastStart, pump, replay } from "./src/log.ts";
import { checkHandoffs, checkProcesses, checkQuietTurns, checkRelayed, checkTurns, relinkRelays } from "./src/turns.ts";
import { backfillWorked, closeDatabase, db, fileWorksAgain, forgetOld, history, loadRecent, memoryOnly, openDatabase, persist, savedPosition, setPin } from "./src/db.ts";
import { readDesktopSessions } from "./src/desktop.ts";
import { scanAllAgents } from "./src/agents.ts";
import { scanAdvisors } from "./src/advisor.ts";
import { loadCredits, loadHistory, PROBE_EVERY, probeCredits, probeUsage, readUsage, usageView } from "./src/usage.ts";
import { SERVER, needsNow, snapshot } from "./src/snapshot.ts";
import { checkNeeds } from "./src/stats.ts";
import { fillTokens, readTokens, stopFill } from "./src/tokens.ts";
import { fillMain } from "./src/tokread.ts";
import { type Range, SPANS, insights } from "./src/insights.ts";
import { answerRoutes, checkAnswers } from "./src/answers.ts";
import { checkPermits, permissionRoutes } from "./src/permissions.ts";
import { checkCloud, findCloud, openArgs } from "./src/cloud.ts";
import { createServer, parentGone as kitParentGone, report, safe } from "./src/server-kit.ts";

// Next to this file, both in a checkout and in the app, where server.js is the bundle.
const PUBLIC = join(import.meta.dir, "public");
const STATUS_LINE = join(import.meta.dir, "hooks", "statusline.sh");

// ---------------------------------------------------------------- web server

// What every app of the family does the same way (the host check, /api/state and the
// stream, the page's files, exit 3, stopping with the app, the 3 s tick) is in the app
// kit, vendored as src/server-kit.ts. This file keeps Session Monitor's own.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function routes(req: Request, url: URL): Response | Promise<Response> | undefined {
  // Answering a session from its card, and its answers mod asking for one (src/answers.ts).
  if (url.pathname.startsWith("/api/answer/")) return answerRoutes(req, url);
  // Allowing or denying a permission from the card, and the plugin's hook holding it (src/permissions.ts).
  if (url.pathname.startsWith("/api/permission/")) return permissionRoutes(req, url);

  // Insights: what the view draws for the last day, week or month (src/insights.ts). Read only.
  if (url.pathname === "/api/insights") {
    const range = url.searchParams.get("range") ?? "week";
    if (!Object.hasOwn(SPANS, range)) return new Response("Expected range=day, week or month", { status: 400 });
    safe("persist", persist)(); // the counts of the last moments are in it (a write that fails is tried again later)
    return Response.json(insights(range as Range), { headers: { "cache-control": "no-store" } });
  }

  if (url.pathname === "/api/history") {
    safe("persist", persist)(); // so this week's latest changes are in it (a write that fails is tried again later)
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
    const whole = (v: string | null, or: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? n : or; };
    const limit = Math.min(200, Math.max(1, whole(url.searchParams.get("limit"), 60) || 60));
    const offset = Math.min(1_000_000, Math.max(0, whole(url.searchParams.get("offset"), 0)));
    return Response.json(history(q, limit, offset, url.searchParams.get("pinned") === "1", url.searchParams.get("active") === "1"));
  }

  // Pins a session or takes its pin off: {"pinned": true} or false. Like /api/open, a POST
  // with the custom header, so a page on another site can't do it.
  const pin = url.pathname.match(/^\/api\/pin\/([^/]+)$/);
  if (pin) return pinRoute(req, pin[1]);

  // Opens the session in the desktop app. POST plus a custom header means a
  // web page on another site cannot trigger it (the browser would need a
  // preflight we never answer).
  const open = url.pathname.match(/^\/api\/open\/(.+)$/);
  if (open && req.method === "POST" && req.headers.get("x-csm") === "1") {
    // A cloud session opens in the Claude app (src/cloud.ts), only one it lists now.
    let wanted = open[1];
    try { wanted = decodeURIComponent(wanted); } catch {}
    if (wanted.startsWith("cloud:")) {
      const c = findCloud(wanted);
      if (!c) return new Response("Not found", { status: 404 });
      Bun.spawn(openArgs(c.sid.slice("cloud:".length)));
      return new Response(null, { status: 204 });
    }
    // From this week's sessions, or from History.
    const live = sessions.get(open[1]);
    const row = live ? null : (db.query("SELECT sid, cwd, app_cwd FROM sessions WHERE sid = ?").get(open[1]) as any);
    const s = live ?? (row ? { sid: row.sid as string, appCwd: row.app_cwd ?? undefined, cwd: row.cwd ?? undefined } : null);
    if (!s || !UUID.test(s.sid)) return new Response("Not found", { status: 404 });
    const cwd = s.appCwd ?? s.cwd;
    const link = `claude://resume?session=${encodeURIComponent(s.sid)}` +
      (cwd ? `&cwd=${encodeURIComponent(cwd)}` : "");
    Bun.spawn(["open", link]);
    return new Response(null, { status: 204 });
  }
  return undefined;
}

async function pinRoute(req: Request, sid: string) {
  if (req.headers.get("x-csm") !== "1") return new Response(null, { status: 403 });
  if (req.method !== "POST") return new Response(null, { status: 405 });
  if (!UUID.test(sid)) return new Response("Not found", { status: 404 });
  let pinned: unknown;
  try { pinned = ((await req.json()) as { pinned?: unknown })?.pinned; } catch {}
  if (typeof pinned !== "boolean") return new Response("Expected {\"pinned\": true|false}", { status: 400 });
  if (!setPin(sid, pinned)) return new Response("Not found", { status: 404 });
  return Response.json({ ok: true });
}

export { report, safe } from "./src/server-kit.ts";
export const parentGone = (pid = Number(process.env.CSM_PARENT_PID) || 0) => kitParentGone(pid);

// ---------------------------------------------------------------- sending on change

let server: ReturnType<typeof createServer> | undefined;

const SEND_SOON = 30; // a burst of events goes out as one
const SEND_GAP = 250; // lesson from agents-observe: at most every 250 ms
let sendTimer: ReturnType<typeof setTimeout> | undefined;
let lastSend = 0;
function sendSoon() {
  if (sendTimer) return;
  sendTimer = setTimeout(() => {
    sendTimer = undefined;
    lastSend = Date.now();
    safe("checkTurns", checkTurnsSoon)();
    safe("checkNeeds", needsTick)(); // a session that starts or stops needing you, for Insights
    safe("send", () => server?.broadcast())();
  }, Math.max(SEND_SOON, SEND_GAP - (Date.now() - lastSend)));
}

const needsTick = () => { const now = Date.now(); checkNeeds(now, (s) => needsNow(s, now)); };

// The database gets the change 2 s later, with whatever else changed by then. A write that
// fails (sessions.db busy past its short wait) is tried again by itself, a little later each
// time up to a minute, not only when the next change comes.
let writeTimer: ReturnType<typeof setTimeout> | undefined;
let writeFails = 0;
function writeSoon(after = 2000) {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = undefined;
    try {
      persist();
      writeFails = 0;
    } catch (e) {
      report("persist", e);
      writeFails++;
      writeSoon(Math.min(60_000, 2000 * 2 ** writeFails));
    }
  }, after);
}

// A turn that ended is read a moment after its Stop, once the closing message is in the
// transcript (CLASSIFY_AFTER): a timeout for the first one due, instead of a poll. A turn
// that is still not read after its look (it waits for the Claude app's summary) is looked
// at again every RETRY_AFTER, as the old poll did.
const CLASSIFY_AFTER = 800;
const RETRY_AFTER = 500;
let turnTimer: ReturnType<typeof setTimeout> | undefined;
let turnAt = Infinity;
function checkTurnsSoon(again = false) {
  let due = Infinity;
  for (const s of sessions.values()) if (s.status === "done" && !s.classified) due = Math.min(due, s.since + CLASSIFY_AFTER);
  if (due === Infinity) return;
  if (again) due = Math.max(due, Date.now() + RETRY_AFTER);
  if (due >= turnAt) return;
  clearTimeout(turnTimer);
  turnAt = due;
  turnTimer = setTimeout(() => {
    turnTimer = undefined;
    turnAt = Infinity;
    safe("checkTurns", checkTurns)();
    safe("checkTurns", () => checkTurnsSoon(true))(); // one still waiting, or one that came meanwhile
  }, Math.max(0, due - Date.now()));
}

// ---------------------------------------------------------------- start

// Only when run, so the parts above and in src/ can be imported without starting anything.
export function start() {
  // A task's next run, a missed run and a blocked one change with the clock, not with an
  // event; so does whether a question from yesterday still needs you.
  let taskClock = "";
  const taskTick = () => {
    const snap = snapshot();
    const sig = JSON.stringify([
      snap.tasks.map((t) => [t.id, t.next, t.missed, t.blocked?.since, t.blocked?.run?.sid, t.blocked?.queued]),
      snap.attention.map((a) => [a.kind, a.id, a.words]),
    ]);
    if (sig !== taskClock) {
      taskClock = sig;
      bumpView();
    }
  };
  // A window leaves the header when it resets.
  let usageClock = "";
  const usageTick = () => {
    readUsage();
    const sig = JSON.stringify(usageView(Date.now()));
    if (sig !== usageClock) {
      usageClock = sig;
      bumpView();
    }
  };

  let pumpQueued = false;
  function schedulePump() {
    if (pumpQueued) return;
    pumpQueued = true;
    setTimeout(() => {
      pumpQueued = false;
      safe("pump", pump)();
    }, 50);
  }

  // The folder's watch doesn't always say when a file in it grows, so the log has a watch
  // of its own, set again when the file is replaced (rotated, or made anew by the hook).
  let logWatch: FSWatcher | undefined;
  let logIno = 0;
  function watchLog() {
    let ino = 0;
    try {
      ino = statSync(LOG).ino;
    } catch {}
    if (ino === logIno) return;
    logWatch?.close();
    logWatch = undefined;
    logIno = ino;
    if (!ino) return;
    try {
      logWatch = watch(LOG, () => schedulePump());
    } catch {
      logIno = 0;
    }
    schedulePump(); // what it got before the watch
  }

  server = createServer({
    name: "Claude Session Monitor",
    port: PORT,
    publicDir: PUBLIC,
    noFrames: true, // no page may frame this one and lay it under its own buttons (an Allow is one click)
    parentEnv: "CSM_PARENT_PID",
    serverVersion: SERVER.version,
    state: () => JSON.stringify(snapshot()),
    stateVersion: () => version,
    routes,
    // How the log was read, so a test can tell a resumed start from one that read the tail again.
    startedWords: () => `${sessions.size} sessions, the log read ${lastStart === "resumed" ? "from where it stopped" : lastStart === "replayed" ? "from its last part" : "with nothing new"}`,
    // Write everything once more on the way out (the app stops the server on quit).
    // Each step on its own, so one that throws doesn't skip the rest: the rows with where reading
    // the log stopped, then the write-ahead log folded into sessions.db and the file closed.
    stop: () => {
      safe("stopFill", stopFill)();
      safe("persist", () => persist(true))();
      safe("closeDatabase", closeDatabase)();
    },
    start: () => {
      mkdirSync(DIR, { recursive: true, mode: 0o700 });
      safe("pluginKey", makePluginKey)(); // the folder only for you, and this start's plugin key (src/keys.ts)
      openDatabase();
      // The last week, as it was when the server stopped, then whatever the hooks wrote since: from
      // where the rows stop, or from the log's tail if the rows couldn't be read.
      let loaded = false;
      safe("loadRecent", () => { loadRecent(); loaded = true; })();
      // In memory (sessions.db out of use) nothing was loaded, so the tail, whatever file is left.
      safe("replay", () => replay(loaded && !memoryOnly ? savedPosition() : undefined))();
      for (const s of sessions.values()) safe("hydrate", () => hydrate(s))();
      safe("scanAdvisors", scanAdvisors)(); // which sessions have an advisor on, from their transcripts
      safe("readDesktopSessions", readDesktopSessions)();
      safe("checkProcesses", checkProcesses)();
      safe("scanAllAgents", scanAllAgents)();
      safe("checkTurns", checkTurns)(); // sessions that ended while the server was off
      safe("relinkRelays", relinkRelays)(); // which of them pass on another session's question
      safe("checkRelayed", checkRelayed)(); // and which of those were answered meanwhile
      safe("checkHandoffs", checkHandoffs)(); // and which steps handed to another session are there now
      safe("persist", persist)();
      // Cloud sessions, only with the app's setting on: the cache's files looked at now and every
      // CLOUD_EVERY_MS, read again only when one changed.
      // Tokens, only with the app's setting on: what the transcripts on disk hold that wasn't read
      // yet, in a child process, then each live session's files as they grow (src/tokens.ts).
      if (TOKENS) {
        console.log(`${new Date().toISOString()} count tokens on, from ${PROJECTS}`);
        setTimeout(safe("fillTokens", () => fillTokens()), 1500);
      }
      // With sessions.db out of use, it's looked at every minute; once it works, the server stops
      // so the app starts it again from the file. Run by hand, it says so and goes on.
      if (memoryOnly) {
        let said = false;
        setInterval(safe("fileWorksAgain", () => {
          if (!fileWorksAgain()) return;
          if (Number(process.env.CSM_PARENT_PID) > 0) {
            console.error(`${new Date().toISOString()} sessions.db can be used again; restarting to read it`);
            safe("stopFill", stopFill)(); // the tokens' child goes with it
            process.exit(4);
          }
          if (!said) console.error(`${new Date().toISOString()} sessions.db can be used again; start the server again to use it`);
          said = true;
        }), Number(process.env.CSM_DB_RETRY_MS) || 60_000);
      }
      if (CLOUD) {
        console.log(`${new Date().toISOString()} cloud sessions on, from ${CLAUDE_WEB}`);
        safe("checkCloud", checkCloud)();
        setInterval(safe("checkCloud", checkCloud), CLOUD_EVERY_MS);
      }
      onBump((write) => {
        // A change to a session can settle a permission held from its card: the held request
        // ends in the same pass as the event, not on the next tick.
        if (write) safe("checkPermits", () => checkPermits())();
        sendSoon();
        if (write) writeSoon();
      });
      watchLog();
      try {
        watch(DIR, (_, name) => {
          if (!name || name === "events.jsonl") {
            safe("watchLog", watchLog)();
            schedulePump();
          }
          if (!name || name === "usage.json") safe("readUsage", readUsage)();
        });
      } catch {}
      loadHistory();
      loadCredits();
      safe("readUsage", readUsage)();
      // Once, a moment after the start: the working times from before counting began (src/db.ts).
      setTimeout(safe("backfillWorked", backfillWorked), 1000);
    },
    // One tick every 3 s for everything that changes with the clock or that a file event
    // could miss, so the server wakes about once in 3 s when nothing happens.
    ticks: [
      [1, "checkQuietTurns", checkQuietTurns],
      [1, "checkAppAsks", () => checkAppAsks()], // what the Claude app asks in its own dialog or card
      [1, "checkRelayed", checkRelayed],
      [1, "checkHandoffs", checkHandoffs], // a step handed to another session: there now, or back here
      [1, "scanAllAgents", scanAllAgents],
      [1, "scanAdvisors", scanAdvisors], // turning the advisor on or off has no hook event
      [1, "checkTurns", checkTurns], // in case a timeout was missed
      [1, "watchLog", watchLog],
      [1, "checkAnswers", checkAnswers], // a card whose session's mod stopped asking can't send
      [1, "checkPermits", () => checkPermits()], // a permission whose mod stopped asking, or whose session moved on
      [1, "checkNeeds", needsTick], // needs-you times for Insights, by the one rule (the clock ends a stale one)
      [1, "readTokens", () => readTokens()], // tokens of live sessions, only with Count tokens on
      [2, "pump", pump], // in case a file event was missed
      [2, "usage", usageTick],
      [3, "checkProcesses", checkProcesses],
      [5, "readDesktopSessions", readDesktopSessions],
      [10, "tasks", taskTick],
      [20, "forgetOld", forgetOld],
    ],
  });
  server.start();

  // The usage probe: every 10 minutes at most, and only after something happened here.
  setTimeout(safe("probeUsage", () => probeUsage(STATUS_LINE)), 20_000);
  setInterval(safe("probeUsage", () => probeUsage(STATUS_LINE)), PROBE_EVERY);
  // Credits, when the week is used up: the same rule, on its own clock (src/usage.ts).
  setTimeout(safe("probeCredits", probeCredits), 40_000);
  setInterval(safe("probeCredits", probeCredits), 5 * 60_000);
}

// `--fill-tokens`: the child that reads the transcripts on disk for tokens (src/tokread.ts), with
// nothing else of the server started.
if (import.meta.main) {
  if (process.argv.includes("--fill-tokens")) await fillMain(PROJECTS);
  else start();
}
