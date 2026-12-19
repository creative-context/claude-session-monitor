// Adds (or removes, with --uninstall) the Claude Session Monitor hook in ~/.claude/settings.json,
// and its status line, which saves the plan's weekly and 5-hour usage for the header.
//
//   bun install-hooks.ts               install, or refresh if already there
//   bun install-hooks.ts --hook <path> register that copy of the hook instead (the app
//                                      uses ~/.claude-session-monitor/hooks/session-hook.sh)
//   bun install-hooks.ts --uninstall   remove only this app's entries
//
// It saves a dated copy of settings.json first, touches nothing but its own
// entries, and writes the new file atomically so Claude never reads half a file.

import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

// CSM_SETTINGS points the installer at another settings file (the tests use it).
const SETTINGS = process.env.CSM_SETTINGS || join(homedir(), ".claude", "settings.json");
const flag = process.argv.indexOf("--hook");
const HOOK = flag > 0 && process.argv[flag + 1] ? resolve(process.argv[flag + 1]) : resolve(import.meta.dir, "hooks", "session-hook.sh");
// Our hook, from any copy of this app (the app's own in ~/.claude-session-monitor, or a clone's):
// a command that is just that script's path, quoted or not. Another tool's script with a name
// like it (my-session-hook.sh, or a session-hook.sh in some other folder) isn't ours.
const unquote = (c: string) => c.trim().replace(/^(["'])(.*)\1$/, "$2");
const isOurHook = (c?: unknown) => {
  if (typeof c !== "string") return false;
  const path = unquote(c);
  return path === HOOK || (path.endsWith("/hooks/session-hook.sh") && path.includes("claude-session-monitor"));
};
// The status line sits next to the hook. Settings hold one status line only, so it goes
// in only when there is none, and it never replaces someone else's.
const STATUS = join(dirname(HOOK), "statusline.sh");
const isOurs = (c?: string) => !!c && c.includes("statusline.sh") && (c.includes(STATUS) || c.includes("claude-session-monitor"));

// Only long-standing events, so older Claude Code versions still load them (the CLI
// can lag behind the desktop app). StopFailure and PermissionDenied are left out on
// purpose: an event an older version does not know can stop all hooks from loading.
const TOOL_EVENTS = ["PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest"];
const OTHER_EVENTS = [
  "SessionStart", "SessionEnd", "UserPromptSubmit", "Notification",
  "Stop", "SubagentStart", "SubagentStop", "PreCompact",
];

type Entry = { matcher?: string; hooks: { type: string; command: string; timeout?: number }[] };

const uninstall = process.argv.includes("--uninstall");
const raw = existsSync(SETTINGS) ? readFileSync(SETTINGS, "utf8") : "{}";
const settings = JSON.parse(raw);

if (existsSync(SETTINGS)) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  copyFileSync(SETTINGS, `${SETTINGS}.csm-backup-${stamp}`);
  // Keep the 5 newest backups. The stamp sorts by date, so the names are enough.
  const prefix = `${basename(SETTINGS)}.csm-backup-`;
  const old = readdirSync(dirname(SETTINGS)).filter((f) => f.startsWith(prefix)).sort().slice(0, -5);
  for (const f of old) rmSync(join(dirname(SETTINGS), f), { force: true });
}

const hooks: Record<string, Entry[]> =
  settings.hooks && !Array.isArray(settings.hooks) ? settings.hooks : {};

// Drop any earlier entry of ours, keep everything else as it was.
// Anything that is not the shape we know (an entry or its hooks that is not an array)
// is left exactly as it is.
for (const event of Object.keys(hooks)) {
  if (!Array.isArray(hooks[event])) continue;
  hooks[event] = hooks[event]
    .map((e) => (e && Array.isArray(e.hooks) ? { ...e, hooks: e.hooks.filter((h) => !isOurHook(h?.command)) } : e))
    .filter((e) => !(e && Array.isArray(e.hooks)) || e.hooks.length > 0);
  if (hooks[event].length === 0) delete hooks[event];
}

if (!uninstall) {
  // Claude Code runs the command through a shell, so a path with spaces is quoted.
  const command = { type: "command", command: /\s/.test(HOOK) ? `"${HOOK}"` : HOOK, timeout: 5 };
  // An event whose value is not an array is not ours to change, so it gets no entry.
  const add = (event: string, entry: Entry) => {
    if (hooks[event] !== undefined && !Array.isArray(hooks[event])) return;
    (hooks[event] ??= []).push(entry);
  };
  for (const event of TOOL_EVENTS) add(event, { matcher: "*", hooks: [command] });
  for (const event of OTHER_EVENTS) add(event, { hooks: [command] });
}

let status = "";
if (isOurs(settings.statusLine?.command)) delete settings.statusLine;
if (!uninstall && existsSync(STATUS)) {
  if (!settings.statusLine) {
    settings.statusLine = { type: "command", command: /\s/.test(STATUS) ? `"${STATUS}"` : STATUS };
    status = " Status line installed, for the weekly usage.";
  } else status = " Another status line is set, so the weekly usage stays off.";
}

if (Object.keys(hooks).length > 0) settings.hooks = hooks;
else delete settings.hooks;

const tmp = `${SETTINGS}.csm-tmp`;
writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n");
JSON.parse(readFileSync(tmp, "utf8")); // fails loudly before replacing if something is off
renameSync(tmp, SETTINGS);

const count = TOOL_EVENTS.length + OTHER_EVENTS.length;
console.log(uninstall ? "Claude Session Monitor hooks removed." : `Claude Session Monitor hook installed on ${count} events: ${HOOK}.${status}`);
