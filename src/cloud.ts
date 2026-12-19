// Cloud sessions: Claude Code sessions that run in the cloud, read from the Claude app's own web
// cache on this Mac, only when the app's setting turns them on (CSM_CLOUD=1). The app keeps the
// sessions list it last fetched in one IndexedDB blob file; this decodes it in memory
// (src/webcache.ts), keeps the cloud rows' few fields a card needs and drops everything else.
// Nothing goes over the network, nothing is written, and these sessions never reach
// sessions.db: no History, pins or Most active. The rule for whether one needs you is in
// src/snapshot.ts.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CLAUDE_WEB, CLOUD, WEEK_MS } from "./config.ts";
import { bumpView } from "./state.ts";
import { decodeValue, MAX_FILE } from "./webcache.ts";

export type CloudStatus = "working" | "asks" | "done" | "ended";
export type CloudSession = {
  sid: string; // "cloud:<the row's id>", never a UUID, so the routes for local sessions refuse it
  kind: "cloud";
  title: string;
  status: CloudStatus;
  since: number; // updated_at
  last: number; // updated_at
  first: number; // created_at, to keep working cards in a fixed order like local ones
  model?: string;
  effort?: string;
  cloud: {
    repo?: string; // "name"
    repoFull?: string; // "owner/name"
    branch?: string;
    draftPr: boolean;
    origin?: string;
    mode?: string;
    asOf: number; // when the Claude app fetched the list this row came from
    words: string; // the line under the title
  };
};

const LIST_QUERY = "sessions_api_list_sessions";
const str = (v: unknown, cap: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, cap) : undefined);
const ms = (v: unknown) => {
  const t = typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(t) && t > 0 ? t : undefined;
};
const OWNER_NAME = /^[\w.-]+\/[\w.-]+$/;
// The first items of a list from the cache, or none: no list there is ever this long, and a
// damaged one billions long (sparse) is never walked whole.
const first = (v: unknown, max: number): any[] => (Array.isArray(v) ? v.slice(0, max) : []);

// What a row's state shows. Archived ends it; the bucket says blocked or working, a running
// session works, and a turn whose summary needs your input asks you. Anything else isn't known
// and the row is left out rather than guessed.
export function statusOf(r: any): CloudStatus | undefined {
  const bucket = r?.status_bucket, cat = r?.post_turn_summary?.status_category;
  if (r?.session_status === "archived") return "ended";
  if (bucket === "blocked") return "asks";
  if (bucket === "working" || r?.session_status === "running") return "working";
  if (cat === "need_input") return "asks";
  if (bucket === "review_ready" || bucket === "completed") return "done";
  return undefined;
}

// Its repository: the outcome's git info ("owner/name" and its branches), or the repository it
// started from when there's no outcome yet.
function repoOf(ctx: any): { full?: string; branch?: string } {
  for (const o of first(ctx?.outcomes, 50)) {
    const full = str(o?.git_info?.repo, 200);
    if (full && OWNER_NAME.test(full)) {
      const branch = str(first(o.git_info.branches, 50).find((b: unknown) => typeof b === "string"), 200);
      return { full, branch };
    }
  }
  for (const s of first(ctx?.sources, 50)) {
    if (s?.type !== "git_repository" || typeof s.url !== "string") continue;
    try {
      const parts = new URL(s.url).pathname.split("/").filter(Boolean);
      const full = parts.length === 2 ? `${parts[0]}/${parts[1].replace(/\.git$/, "")}` : undefined;
      if (full && OWNER_NAME.test(full)) return { full };
    } catch {}
  }
  return {};
}

// One row of the list as a card, or undefined when it can't be one.
export function cloudOf(r: any, asOf: number): CloudSession | undefined {
  const id = str(r?.id, 120);
  const status = statusOf(r);
  const updated = ms(r?.updated_at) ?? ms(r?.created_at);
  if (!id || !status || !updated) return undefined;
  const ctx = r.session_context;
  const tags = first(r.tags, 100);
  const { full, branch } = repoOf(ctx);
  // Set to open a draft PR: a setting's tag, not a PR anyone has seen, so only a working card
  // says it. The tag is also on sessions with no repository, which can't open one.
  const draftPr = tags.includes("config:auto-create-pr:draft") && !tags.includes("config:no-git-repo");
  const words = status === "working" ? (draftPr ? "Will open a draft PR" : "")
    : status === "asks" ? "Answer in the Claude app"
    : status === "done" ? (r.status_bucket === "review_ready" ? "Ready for review" : "Finished")
    : "Archived";
  return {
    sid: `cloud:${id}`,
    kind: "cloud",
    title: str(r.title, 300) ?? "Untitled session",
    status,
    since: updated,
    last: updated,
    first: ms(r.created_at) ?? updated,
    model: str(ctx?.model, 80),
    effort: str(ctx?.effort_level, 20),
    cloud: {
      repo: full?.split("/")[1],
      repoFull: full,
      branch,
      draftPr,
      origin: str(r.origin, 40),
      mode: str(r.permission_mode, 40),
      asOf,
      words,
    },
  };
}

// The cloud rows of the cache's sessions lists, one per session (the freshest list wins, since a
// session shows in more than one), as cards. Archived ones aren't kept. Throws when the value
// doesn't look like the cache: the caller logs it and shows none.
export function cloudFromCache(v: any, fileTime?: number): CloudSession[] {
  const queries = v?.clientState?.queries;
  if (!Array.isArray(queries)) throw new Error("the cache has no query list");
  const best = new Map<string, { row: any; asOf: number }>();
  let lists = 0;
  for (const q of first(queries, 1000)) {
    if (!Array.isArray(q?.queryKey) || q.queryKey[0] !== LIST_QUERY) continue;
    lists++;
    const asOf = ms(q.state?.dataUpdatedAt) ?? fileTime ?? 0; // when the list was fetched, or else when the file was written
    const pages = q.state?.data?.pages;
    for (const page of first(pages, 100)) {
      for (const row of first(page?.data, 5000)) {
        if (row?.environment_kind !== "anthropic_cloud" || typeof row.id !== "string") continue; // bridge rows are local sessions
        const had = best.get(row.id);
        if (!had || asOf > had.asOf) best.set(row.id, { row, asOf });
      }
    }
  }
  if (!lists) throw new Error("the cache has no sessions list");
  return [...best.values()].map(({ row, asOf }) => cloudOf(row, asOf)).filter((c): c is CloudSession => !!c && c.status !== "ended");
}

// ---------------------------------------------------------------- reading the cache

let rows: CloudSession[] = [];
let seen: string | undefined; // the folder's files, names, times and sizes, as last read
let lastLog = "";
// Files, as name, time and size, not decoded again until they change: those that hold something
// else (""), and those that couldn't be decoded (why).
let other = new Map<string, string>();

// The cloud sessions of the main view: this week's, and one still working, unless the list it
// came from is over a week old (the Claude app was closed all that time).
export function cloudSessions(now = Date.now()): CloudSession[] {
  return rows.filter((c) => now - c.last < WEEK_MS || (c.status === "working" && now - c.cloud.asOf < WEEK_MS));
}

export const findCloud = (sid: string) => rows.find((c) => c.sid === sid);

function say(words: string) {
  if (words === lastLog) return;
  lastLog = words;
  console.error(`${new Date().toISOString()} cloud sessions: ${words}`);
}

// The cache's files, newest first. Its file name changes each time the app rewrites it.
function files(folder: string) {
  const out: { f: string; m: number; s: number }[] = [];
  let dirs: string[];
  try { dirs = readdirSync(folder); } catch { return undefined; }
  for (const d of dirs) {
    let names: string[] = [];
    try { names = readdirSync(join(folder, d)); } catch { continue; }
    for (const n of names) {
      try {
        const st = statSync(join(folder, d, n));
        if (st.isFile()) out.push({ f: join(folder, d, n), m: st.mtimeMs, s: st.size });
      } catch {}
    }
  }
  return out.sort((a, b) => b.m - a.m);
}

// Looks at the cache's files and reads them again only when one changed. The newest file whose
// value holds the query cache wins; a file that holds something else is passed over. When none
// can be read, no cloud cards, and one line in the log.
export function checkCloud() {
  if (!CLOUD) return;
  const folder = join(CLAUDE_WEB, "1");
  const list = files(folder);
  const sig = list ? list.map((x) => `${x.f}:${x.m}:${x.s}`).join("|") : "none";
  if (sig === seen) return;
  seen = sig;
  let next: CloudSession[] = [];
  if (!list) say("the Claude app's web cache isn't there");
  else {
    let found = false, failed: string | undefined;
    const others = new Map<string, string>();
    const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
    for (const x of list) {
      const key = `${x.f}:${x.m}:${x.s}`;
      const was = x.s > MAX_FILE ? "file too large" : other.get(key);
      if (was !== undefined) { others.set(key, was); if (was) failed ??= was; continue; }
      // A file that can't be read now (still being written, say) is tried again next time; one
      // that reads but doesn't decode isn't, until it changes.
      let raw: Uint8Array;
      try { raw = readFileSync(x.f); } catch (e) { failed ??= why(e); seen = undefined; continue; } // the next pass looks again, unchanged or not
      let v: any;
      try { v = decodeValue(raw); } catch (e) { others.set(key, why(e)); failed ??= why(e); continue; }
      if (!v || typeof v !== "object" || !("clientState" in v)) { others.set(key, ""); continue; }
      found = true;
      try {
        next = cloudFromCache(v, x.m);
        if (failed) say(`read an older copy; a newer file couldn't be decoded: ${failed}`);
        else lastLog = "";
      } catch (e) {
        say(`couldn't read the sessions list: ${e instanceof Error ? e.message : e}`);
      }
      break;
    }
    other = others;
    if (!found) say(failed ? `couldn't decode the Claude app's web cache: ${failed}` : "no sessions list in the Claude app's web cache");
  }
  if (JSON.stringify(next) !== JSON.stringify(rows)) {
    rows = next;
    bumpView(); // the page sees it; nothing is written
  }
}

// What opening a cloud session runs: the Claude app's own link to a code session
// (claude://code/<id>, which the app opens when the ID has this shape), or else the app itself.
const APP_ID = /^(cse|session)_[A-Za-z0-9_-]{1,100}$/;
export function openArgs(id: string): string[] {
  return APP_ID.test(id) ? ["open", `claude://code/${id}`] : ["open", "-a", "Claude"];
}
