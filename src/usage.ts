// Plan usage: the status line's readings, the week's history, and the probe that runs it.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DIR, LOG, DAY_MS, WEEK_MS } from "./config.ts";
import { bump } from "./state.ts";

// The status line (hooks/statusline.sh) saves the plan's weekly and 5-hour usage after
// each reply: two percentages and when they reset, nothing else.
const USAGE = join(DIR, "usage.json");
export type UsageWindow = { pct: number; resets: number | null; rolled?: true }; // rolled: a new week no reading has measured yet
let usage: { at: number; week: UsageWindow | null; five: UsageWindow | null } | null = null;
let usageMtime = 0;
// Usage credits (the plan's extra usage, once the week is used up): what Claude Code's own
// /usage screen says is spent of the limit set, and when it resets. Read by credits probes
// (below), kept in credits.json (the server writes it; the status line never touches it).
export type Credits = { at: number; spent: number; limit: number; cur: string; resets: string };
const CREDITS = join(DIR, "credits.json");
let credits: Credits | null = null;
// Claude Code gives epoch seconds; milliseconds and ISO dates are taken too, in case.
export const toMs = (v: unknown): number | null =>
  typeof v === "number" && isFinite(v) ? (v < 1e12 ? v * 1000 : v) : typeof v === "string" ? Date.parse(v) || null : null;

// A limit reset (Settings, Usage) starts the week's allowance again at 0% and leaves the
// week's reset time as it was. Claude Code says nothing of it: the share just drops. So a drop
// of more than this many points under the allowance's top starts a new allowance, once a
// second reading confirms it (below), and smaller drops are old readings, as before.
export const DROP = 20;
const MIN = 60_000;
// A reset waiting for a second reading: held in memory only, not shown and not kept.
let candidate: { at: number; week: UsageWindow; five: UsageWindow | null } | null = null;
// After a reset, a big climb waiting for a second reading, held the same way.
let climb: { at: number; week: UsageWindow; five: UsageWindow | null } | null = null;

export function readUsage() {
  let m = 0;
  try {
    m = statSync(USAGE).mtimeMs;
  } catch {
    candidate = null;
    climb = null;
    if (usage) { usage = null; usageMtime = 0; bump(); }
    return;
  }
  if (m === usageMtime) return;
  usageMtime = m;
  try {
    const j = JSON.parse(readFileSync(USAGE, "utf8"));
    const win = (w: any): UsageWindow | null =>
      w && typeof w.used_percentage === "number" && isFinite(w.used_percentage)
        ? { pct: Math.max(0, Math.min(100, w.used_percentage)), resets: toMs(w.resets_at) }
        : null;
    const next = { at: toMs(j.at) ?? m, week: win(j.week), five: win(j.five_hour) };
    // Every session writes this file: a reading measured before the one held is older news,
    // whatever its numbers say (the 5-hour share can go down, so only its time tells).
    if (usage && next.at < usage.at) return;
    if (!take(next)) return;
  } catch {
    // Caught mid-write (a writer that can't swap the file in whole): keep the last good
    // numbers and read it again on the next pass.
    usageMtime = 0;
    return;
  }
  bump();
}

// Whether a new reading changes what is shown.
function take(next: { at: number; week: UsageWindow | null; five: UsageWindow | null }): boolean {
  const w = next.week;
  if (!w?.resets) {
    usage = next;
    return true;
  }
  if (candidate && !sameWeek(candidate.week.resets!, w.resets)) candidate = null;
  if (climb && !sameWeek(climb.week.resets!, w.resets)) climb = null;
  const { top, refills, samples } = walk(weekOf(w.resets));
  // Within one allowance the share only goes up, so a lower reading is an old one: a session
  // that starts again hands over the last numbers it saw, maybe hours ago, with a new time.
  // On startup the history's top is shown instead, and the 5-hour share isn't trusted.
  const held = () => {
    if (usage) return false;
    usage = { at: next.at, week: { ...w, pct: top }, five: null };
    return true;
  };
  // The last accepted reading of this week.
  const last = Math.max(samples.at(-1)?.[0] ?? 0, usage?.week?.resets && sameWeek(usage.week.resets, w.resets) ? usage.at : 0);
  // A share back near the top means the low one was old news, not a reset.
  if (candidate && w.pct >= top - DROP) candidate = null;
  if (w.pct < top - DROP) {
    // A reset can only come after the last accepted reading. That also keeps out readings with
    // no real time, such as the plugin's start-up numbers.
    if (!candidate) {
      if (next.at > last) candidate = { ...next, week: { ...w } };
      return held();
    }
    const c = candidate;
    // A second reading confirms it: a minute later at least, not lower, and either higher or a
    // quarter of an hour on. Two sessions handing over the same old number seconds apart don't.
    if (next.at >= c.at + MIN && w.pct >= c.week.pct && (w.pct > c.week.pct || next.at >= c.at + 15 * MIN)) {
      candidate = null;
      append(c.at, c.week);
      usage = next;
      remember(next.at, w);
      return true;
    }
    // Lower still and newer: the candidate was the old one. Keeping it would leave a real reset
    // that is lower than an old number waiting for ever.
    if (next.at > c.at && w.pct < c.week.pct) candidate = { ...next, week: { ...w } };
    return held();
  }
  if (w.pct < top) return held();
  // After a reset, a reading from before it is higher than the new allowance, and a session
  // that starts again can hand one over with a fresh time, so the time since the last reading
  // can't vouch for a big climb. Real use doesn't climb more than 30 points plus 30 an hour; a
  // climb past 30 waits for a second reading, as a reset does, and one past the hourly
  // allowance is old news. A reading lower than the one held means the held one was old.
  if (climb && w.pct < climb.week.pct) climb = null;
  if (refills.length) {
    const rise = w.pct - top;
    if (rise > 30 + (30 * Math.max(0, next.at - last)) / 3600_000) return held();
    if (rise > 30) {
      if (!climb) {
        if (next.at > last) climb = { ...next, week: { ...w } };
        return held();
      }
      const c = climb;
      if (next.at < c.at + MIN || (w.pct === c.week.pct && next.at < c.at + 15 * MIN)) return held();
      climb = null;
    }
  }
  climb = null;
  usage = next;
  remember(usage.at, usage.week);
  return true;
}

// The week's readings, so the page can draw how the week went (and Insights the three weeks
// before it): when, the share used and the reset, one line each time the share changes. Only
// those numbers; five weeks of them are kept.
const HISTORY = join(DIR, "usage-history.jsonl");
export type Reading = { at: number; pct: number; resets: number };
let readings: Reading[] = [];
const KEEP_WEEKS = 5;
export const sameWeek = (a: number, b: number) => Math.abs(a - b) < 60 * 60_000; // a reset time can drift by seconds
export function loadHistory() {
  let lines: string[];
  try {
    lines = readFileSync(HISTORY, "utf8").split("\n").filter(Boolean);
  } catch {
    return;
  }
  const keep = Date.now() - KEEP_WEEKS * WEEK_MS;
  readings = lines.flatMap((l) => {
    try {
      const r = JSON.parse(l);
      return [r.at, r.pct, r.resets].every((n) => typeof n === "number" && isFinite(n)) && r.at > keep ? [r as Reading] : [];
    } catch {
      return [];
    }
  });
  if (readings.length < lines.length) {
    try {
      writeFileSync(HISTORY, readings.map((r) => JSON.stringify(r) + "\n").join(""));
    } catch {}
  }
}
// One week's readings, oldest first, read as one rule for the history and the live readings:
// a drop of more than DROP under the allowance's top is a limit reset, which starts a new
// allowance (refills: when, and the top it ended at), and a smaller drop is an old reading,
// left out. samples are the readings kept, each share within its own allowance; top is the
// highest share of the allowance now in use, or -1.
export type Refill = { at: number; before: number };
export function walk(list: Reading[]) {
  const samples: [number, number][] = [];
  const refills: Refill[] = [];
  let top = -1;
  for (const r of list) {
    if (r.pct < top - DROP) refills.push({ at: r.at, before: top });
    else if (r.pct < top) continue;
    top = r.pct;
    samples.push([r.at, r.pct]);
  }
  return { samples, refills, top };
}
const weekOf = (resets: number) => readings.filter((r) => sameWeek(r.resets, resets));
// The highest share read in the allowance now in use of the week that resets then, or -1.
export const highest = (resets: number) => walk(weekOf(resets)).top;
export function remember(at: number, w: UsageWindow | null) {
  if (!w?.resets || w.pct < highest(w.resets)) return;
  const last = readings.at(-1);
  if (last && sameWeek(last.resets, w.resets) && last.pct === w.pct) return;
  append(at, w);
}
// A confirmed reset is written as it came, lower than the top before it: that drop is how the
// history keeps it, with the same three numbers per line.
function append(at: number, w: UsageWindow) {
  const last = readings.at(-1);
  if (!w.resets || (last && at <= last.at)) return;
  const r: Reading = { at, pct: w.pct, resets: w.resets };
  readings.push(r);
  try {
    appendFileSync(HISTORY, JSON.stringify(r) + "\n");
  } catch {}
}

// The Claude app doesn't run status lines, so every 10 minutes the server opens Claude
// Code in a hidden terminal for a few seconds: it runs our status line on start, which
// saves the usage, and nothing is sent to Claude. It runs in its own empty folder,
// without the user's settings, so no hook fires, nothing is saved and no card appears.
// The folder must be trusted once by hand (README); until then the probe just quits.
const PROBE_DIR = join(DIR, "probe");
export const PROBE_EVERY = 10 * 60_000;
const PROBE_SCRIPT = `set timeout 25
log_user 0
spawn -noecho env COLUMNS=100 LINES=30 [lindex $argv 1] --setting-sources project --strict-mcp-config --settings [lindex $argv 0]
set code 0
expect {
  -re "trust this folder" { set code 2 }
  -re "Week|5h " { sleep 1 }
  timeout { set code 1 }
}
send "\\003"
sleep 1
send "\\003"
expect eof
exit $code
`;
export const claudeCli = () =>
  [join(homedir(), ".local/bin/claude"), join(homedir(), ".claude/local/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"].find((p) => existsSync(p));
// Whether to look again, given when the hook last wrote (logAt) and when the last good
// reading came (usageAt). Only while the hook is in use: without it the user never agreed
// to any of this. Only after something happened on this Mac since that reading: with no
// session at work the share can't have moved here. And not when a terminal session's own
// status line just saved one. With no reading yet, the same after the last try (triedAt): a
// sign-in whose Claude Code never shows the plan's limits (an API key, say) doesn't start it
// every 10 minutes for a week.
export function probeDue(now: number, logAt: number, usageAt: number | null, triedAt = 0) {
  if (now - logAt > WEEK_MS) return false;
  if (usageAt == null) return logAt > triedAt;
  return logAt > usageAt && now - usageAt >= PROBE_EVERY - 2 * 60_000;
}

let probing = false;
let probeAfter = 0; // a wait after Claude Code asked to trust the folder
let probedAt = 0; // when it last started Claude Code
// status is the status line to run; server.ts finds it next to itself.
export function probeUsage(status: string) {
  // Only the real app: tests and the demo point CSM_DIR at a temp folder.
  if (process.env.CSM_DIR || probing || Date.now() < probeAfter) return;
  let logAt: number;
  try {
    logAt = statSync(LOG).mtimeMs;
  } catch {
    return;
  }
  if (!probeDue(Date.now(), logAt, usage?.at ?? null, probedAt)) return;
  const cli = claudeCli();
  if (!cli || !existsSync("/usr/bin/expect") || !existsSync(status)) {
    console.log(`Usage check skipped: ${!cli ? "no claude command" : !existsSync(status) ? "no status line" : "no expect"}.`);
    return;
  }
  try {
    mkdirSync(PROBE_DIR, { recursive: true, mode: 0o700 });
    writeFileSync(join(DIR, "probe.exp"), PROBE_SCRIPT);
  } catch {
    return;
  }
  probing = true;
  probedAt = Date.now();
  // Claude Code runs it through a shell, and the app's path has spaces.
  const settings = JSON.stringify({ statusLine: { type: "command", command: `'${status.replace(/'/g, "'\\''")}'` } });
  let p: ReturnType<typeof Bun.spawn>;
  try {
    p = Bun.spawn(["/usr/bin/expect", join(DIR, "probe.exp"), settings, cli], {
      cwd: PROBE_DIR, stdin: "ignore", stdout: "ignore", stderr: "ignore",
      env: { ...process.env, CSM_PROBE: "1" }, // the answers mod never runs in it
    });
  } catch {
    probing = false;
    return;
  }
  const kill = setTimeout(() => p.kill(), 45_000);
  p.exited.then((code) => {
    clearTimeout(kill);
    probing = false;
    readUsage();
    if (code === 2) {
      probeAfter = Date.now() + 6 * 3600_000;
      console.log(`Usage check: Claude Code asks to trust ${PROBE_DIR} first (see the README). Trying again in 6 hours.`);
    }
    else if (code !== 0) console.log(`Usage check: no usage from Claude Code (exit ${code}).`);
  });
}

// ---------- credits ----------
// What /usage prints on its last section, once the screen has settled:
//   Usage credits ▋ 30% used  $12.00 / $40.00 spent · Resets Feb 1, 2027 (Etc/UTC)
// The screen is drawn again and again, so words arrive in pieces; only a complete line counts,
// the last one, and anything else is no reading. What is kept is the two amounts, their
// currency sign and the reset day: never the screen's text.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CUR = "[€$£]";
const NUM = "\\d[\\d.,]*";
const CREDITS_LINE = new RegExp(
  `Usage credits\\s*(?:\\d{1,3}%\\s*used)?\\s*(${CUR})?\\s*(${NUM})\\s*(${CUR})?\\s*/\\s*(${CUR})?\\s*(${NUM})\\s*(${CUR})?\\s*spent\\s*Resets\\s+([A-Z][a-z]{2})[a-z]*\\s+(\\d{1,2}),\\s*\\d{4}`, "g");
const amount = (v: string): number | null => {
  const n = /^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(v) ? v.replace(/\./g, "").replace(",", ".") : v.replace(/,/g, "");
  return /^\d+(\.\d{1,2})?$/.test(n) ? Number(n) : null;
};
export function parseCredits(screen: string): Pick<Credits, "spent" | "limit" | "cur" | "resets"> | null {
  const text = screen
    .replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, " ") // control sequences
    .replace(/\x1b[()][A-Z0-9]|\x1b[=>]|\x1b\][^\x07]*\x07/g, "")
    .replace(/[─-▟✠-❧·]+/g, " ") // bars, boxes and the spinner
    .replace(/\s+/g, " ");
  let last: RegExpMatchArray | null = null;
  for (const m of text.matchAll(CREDITS_LINE)) last = m;
  if (!last) return null;
  const spent = amount(last[2]), limit = amount(last[5]), day = Number(last[8]);
  if (spent == null || !limit || spent > limit * 100 || !MONTHS.includes(last[7]) || day < 1 || day > 31) return null;
  return { spent, limit, cur: last[1] || last[3] || last[4] || last[6] || "", resets: `${last[7]} ${day}` };
}

export function loadCredits() {
  try {
    const j = JSON.parse(readFileSync(CREDITS, "utf8"));
    if ([j.at, j.spent, j.limit].every((n) => typeof n === "number" && isFinite(n)) && typeof j.cur === "string" && typeof j.resets === "string") credits = j;
  } catch {}
}
const PROBE_PROJECT = join(homedir(), ".claude/projects", PROBE_DIR.replace(/[^A-Za-z0-9]/g, "-"));
// Claude Code keeps a small record of each run, even of /usage, which sends no prompt (Claude Code fetches the figures as it always does).
// The ones this check just made go: its folder is its own and it holds nothing else.
export function sweepProbeRecords(since: number) {
  if (!PROBE_PROJECT.endsWith("-probe")) return;
  try {
    for (const f of readdirSync(PROBE_PROJECT)) {
      const path = join(PROBE_PROJECT, f);
      if (f.endsWith(".jsonl") && statSync(path).mtimeMs >= since - 1000) rmSync(path, { force: true });
    }
  } catch {}
}
// Typed with a space after it, so Return runs exactly /usage and never the menu's first row.
export const CREDITS_SCRIPT = `log_user 1
set timeout 25
spawn -noecho env COLUMNS=110 LINES=40 CSM_PROBE=1 [lindex $argv 0] --setting-sources project --strict-mcp-config
expect {
  -re "trust this folder" { send "\\003"; send "\\003"; exit 2 }
  "\\u276f" { }
  timeout { send "\\003"; send "\\003"; exit 1 }
}
sleep 2
send "/usage "
sleep 1
send "\\r"
sleep 10
send "\\033"
sleep 1
send "\\003"
sleep 1
send "\\003"
set timeout 5
expect eof
exit 0
`;
export const CREDITS_EVERY = 10 * 60_000;
let creditsTriedAt = 0;
// Only while the week is used up (the only time credits are spent), only while the hook is in
// use, and only after something happened on this Mac since the last reading.
export function creditsDue(now: number, logAt: number, week: UsageWindow | null, creditsAt: number, triedAt: number) {
  if (now - logAt > WEEK_MS || !week || week.pct < 100 || (week.resets != null && week.resets <= now)) return false;
  return now - triedAt >= CREDITS_EVERY - 2 * 60_000 && logAt > creditsAt;
}
export function probeCredits() {
  if (process.env.CSM_DIR || probing || Date.now() < probeAfter) return;
  let logAt: number;
  try {
    logAt = statSync(LOG).mtimeMs;
  } catch {
    return;
  }
  if (!creditsDue(Date.now(), logAt, usage?.week ?? null, credits?.at ?? 0, creditsTriedAt)) return;
  const cli = claudeCli();
  if (!cli || !existsSync("/usr/bin/expect")) return;
  try {
    mkdirSync(PROBE_DIR, { recursive: true, mode: 0o700 });
    writeFileSync(join(DIR, "credits.exp"), CREDITS_SCRIPT);
  } catch {
    return;
  }
  probing = true;
  creditsTriedAt = Date.now();
  const started = creditsTriedAt;
  let p: ReturnType<typeof Bun.spawn>;
  try {
    p = Bun.spawn(["/usr/bin/expect", join(DIR, "credits.exp"), cli], {
      cwd: PROBE_DIR, stdin: "ignore", stdout: "pipe", stderr: "ignore", env: { ...process.env, CSM_PROBE: "1" },
    });
  } catch {
    probing = false;
    return;
  }
  const kill = setTimeout(() => p.kill(), 45_000);
  Promise.all([new Response(p.stdout as ReadableStream).text(), p.exited]).then(([screen, code]) => {
    clearTimeout(kill);
    probing = false;
    sweepProbeRecords(started);
    if (code === 2) {
      probeAfter = Date.now() + 6 * 3600_000;
      return;
    }
    const r = parseCredits(screen);
    if (!r) {
      console.log(`Credits check: no usage credits line on /usage (exit ${code}). Not trying again for an hour.`);
      creditsTriedAt = Date.now() + 50 * 60_000; // no credits set up, or a screen this can't read: not every 10 minutes
      return;
    }
    credits = { at: Date.now(), ...r };
    try {
      writeFileSync(CREDITS, JSON.stringify(credits));
    } catch {}
    bump();
  });
}

export function usageView(now: number) {
  if (!usage) return null;
  // Past its reset a window's number no longer holds, so it goes until the next reply.
  // One with no reset time goes after a week.
  const live = (w: UsageWindow | null) => (w && (w.resets == null ? now - usage!.at < WEEK_MS : w.resets > now) ? w : null);
  // Except the week's: it starts again at 0%, with its next reset a week on, until the next
  // reading says how much of the new week is gone (rolled). So the tile stays and goes to the
  // new week, where it used to go away until then.
  const rolled = (w: UsageWindow | null): UsageWindow | null => {
    if (!w?.resets || w.resets > now) return null;
    let resets = w.resets;
    while (resets <= now) resets += WEEK_MS;
    return { pct: 0, resets, rolled: true };
  };
  const live7 = live(usage.week) ?? rolled(usage.week);
  // This week's readings, oldest first, as [time, share within its allowance], and the limit
  // resets in it (see walk): the page draws the week's curve. Old lower readings are left out.
  const { samples, refills } = live7?.resets ? walk(weekOf(live7.resets)) : { samples: [], refills: [] };
  const week = live7 && { ...live7, samples, refills };
  const five = live(usage.five);
  // Using credits: the week is used up and what Claude Code says is spent is under the limit,
  // from a reading taken in this week. Past the limit, or with no reading, it is today's "limit
  // reached". Worked out here once, so the page only shows it.
  const using = week && !week.rolled && week.pct >= 100 && credits && credits.spent < credits.limit && week.resets != null && credits.at > week.resets - WEEK_MS
    ? { spent: credits.spent, limit: credits.limit, cur: credits.cur, resets: credits.resets, at: credits.at } : null;
  return week || five ? { at: usage.at, week, five, ...(using ? { credits: using } : {}) } : null;
}

// Up to 3 weeks before the one that resets at `current` (or before now, when it isn't known),
// newest first: the week's total used at the start of each of its days from its reset, and at
// its end (8 values). The total is 100 for each limit reset so far plus the share of the
// allowance in use, so a week with a reset can pass 100.
export function planWeeks(current: number | null, now: number): number[][] {
  const weeks = new Map<number, Reading[]>();
  for (const r of readings) {
    const key = [...weeks.keys()].find((k) => sameWeek(k, r.resets)) ?? r.resets;
    if (!weeks.has(key)) weeks.set(key, []);
    weeks.get(key)!.push(r);
  }
  return [...weeks].filter(([resets]) => (current != null ? !sameWeek(resets, current) && resets < current : resets <= now))
    .sort((a, b) => b[0] - a[0]).slice(0, 3)
    .map(([resets, list]) => Array.from({ length: 8 }, (_, i) => {
      const at = resets - WEEK_MS + i * DAY_MS;
      const w = walk(i === 7 ? list : list.filter((r) => r.at <= at));
      return w.top < 0 ? 0 : 100 * w.refills.length + w.top;
    }));
}
