// A made-up copy of the Claude app's web cache, for the tests and the demo: the same three layers
// src/webcache.ts reads (the storage's compressed wrapper, with literals only; the page engine's
// header with its trailer tag; the script engine's serialization, written by hand), holding a
// sessions list of made-up cloud sessions. Nothing here comes from a real cache.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function varint(out: number[], n: number) {
  while (n >= 0x80) { out.push((n % 0x80) | 0x80); n = Math.floor(n / 0x80); }
  out.push(n);
}

// The script engine's serialization of plain values: objects, dense arrays, strings, numbers,
// true, false, null.
export function serialized(value: unknown): Uint8Array {
  const out: number[] = [0xff, 0x0f];
  const write = (v: unknown) => {
    if (v === null) out.push(0x30);
    else if (v === undefined) out.push(0x5f);
    else if (v === true) out.push(0x54);
    else if (v === false) out.push(0x46);
    else if (typeof v === "number") {
      if (Number.isInteger(v) && Math.abs(v) < 2 ** 30) { out.push(0x49); varint(out, v < 0 ? -2 * v - 1 : 2 * v); }
      else { out.push(0x4e); const b = new Uint8Array(new Float64Array([v]).buffer); out.push(...b); }
    } else if (typeof v === "string") {
      if ([...v].every((c) => c.charCodeAt(0) < 256 && c.length === 1)) {
        out.push(0x22); varint(out, v.length);
        for (let i = 0; i < v.length; i++) out.push(v.charCodeAt(i));
      } else {
        const len: number[] = [];
        varint(len, v.length * 2);
        if ((out.length + 1 + len.length) % 2) out.push(0x00); // two-byte text is aligned
        out.push(0x63, ...len);
        for (let i = 0; i < v.length; i++) { const c = v.charCodeAt(i); out.push(c & 0xff, c >> 8); }
      }
    } else if (Array.isArray(v)) {
      out.push(0x41); varint(out, v.length);
      for (const x of v) write(x);
      out.push(0x24); varint(out, 0); varint(out, v.length);
    } else if (typeof v === "object") {
      const entries = Object.entries(v as object);
      out.push(0x6f);
      for (const [k, x] of entries) { write(k); write(x); }
      out.push(0x7b); varint(out, entries.length);
    } else throw new Error(`can't write ${typeof v}`);
  };
  write(value);
  return new Uint8Array(out);
}

// Compressed with literals only: valid, just not smaller.
export function packed(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  varint(out, data.length);
  for (let p = 0; p < data.length; p += 65536) {
    const chunk = data.subarray(p, p + 65536), n = chunk.length - 1;
    if (n < 60) out.push(n << 2);
    else if (n < 256) out.push(60 << 2, n);
    else out.push(61 << 2, n & 0xff, n >> 8);
    out.push(...chunk);
  }
  return new Uint8Array(out);
}

// One value of the app's database as it keeps it in a blob file.
export function cacheBytes(value: unknown): Uint8Array {
  const header = [0xff, 0x15, 0xfe, ...new Array(12).fill(0)];
  const body = new Uint8Array([...header, ...serialized(value)]);
  return new Uint8Array([0xff, 0x11, 0x02, ...packed(body)]);
}

// Writes the value where the Claude app keeps it, under <folder>/1/<xx>/<name>.
export function writeCache(folder: string, value: unknown, name = "1a3f") {
  mkdirSync(join(folder, "1", "00"), { recursive: true });
  const file = join(folder, "1", "00", name);
  writeFileSync(file, cacheBytes(value));
  return file;
}

const MIN = 60_000;
const iso = (t: number) => new Date(t).toISOString().replace("Z", "123Z"); // microseconds, like the real thing
const row = (o: Record<string, unknown>) => ({
  type: "internal_session", lifecycle_status: "active", environment_id: "env_demo", self_hosted_runner_pool_id: null,
  worker_status: "idle", connection_status: "connected", unread: false, ...o,
});

// The contract's three made-up cloud sessions, the second also in an older list (the fresher one
// wins), and one local session through Remote Control (a bridge row, which is ignored).
// extra: rows added to the full list, for the tests.
export function madeUpCache(now: number, extra: Record<string, unknown>[] = []) {
  const triage = row({
    id: "session_01TriageFlakyTests0000", title: "Triage the flaky integration tests", environment_kind: "anthropic_cloud",
    session_status: "idle", status_bucket: "blocked", post_turn_summary: { status_category: "need_input" },
    created_at: iso(now - 20 * MIN), updated_at: iso(now - 6 * MIN), origin: "ios", permission_mode: "default", tags: ["config:no-git-repo"],
    session_context: { model: "claude-sonnet-5-5", effort_level: "medium", sources: [], outcomes: [] },
  });
  const upgrade = (updated: number) => row({
    id: "session_01UpgradeImagePipeline00", title: "Upgrade the image pipeline to the new encoder", environment_kind: "anthropic_cloud",
    session_status: "running", status_bucket: "working", worker_status: "running",
    created_at: iso(now - 9 * MIN), updated_at: iso(updated), origin: "desktop_app", permission_mode: "auto", tags: ["config:auto-create-pr:draft"],
    session_context: {
      model: "claude-opus-5-5", effort_level: "high", sources: [{ type: "git_repository", url: "https://example.com/acme/image-service" }],
      outcomes: [{ type: "git_repository", git_info: { type: "git", repo: "acme/image-service", branches: ["c/encoder-upgrade"], host: "example.com" } }],
    },
  });
  const notes = row({
    id: "session_01ReleaseNotesThreeOne0", title: "Write the release notes for 3.1", environment_kind: "anthropic_cloud",
    session_status: "idle", status_bucket: "review_ready", post_turn_summary: { status_category: "completed" },
    created_at: iso(now - 40 * MIN), updated_at: iso(now - 25 * MIN), origin: "desktop_app", permission_mode: "default", tags: ["config:auto-create-pr:draft"],
    session_context: {
      model: "claude-haiku-4-5", effort_level: "low", sources: [{ type: "git_repository", url: "https://example.com/acme/docs-site" }],
      outcomes: [{ type: "git_repository", git_info: { type: "git", repo: "acme/docs-site", branches: ["c/release-notes-3-1"], host: "example.com" } }],
    },
  });
  const bridge = row({
    id: "session_01LocalThroughBridge00", title: "Tidy the local scripts", environment_kind: "bridge",
    session_status: "running", status_bucket: "working", created_at: iso(now - 30 * MIN), updated_at: iso(now - MIN),
    origin: "desktop_app", permission_mode: "default", tags: [], session_context: { model: "claude-opus-5-5", sources: [], outcomes: [] },
  });
  const list = (statuses: string[] | null, fetched: number, data: unknown[]) => ({
    queryKey: ["sessions_api_list_sessions", statuses ? { orgUuid: "org_demo", statuses } : { orgUuid: "org_demo" }],
    queryHash: "demo", state: { data: { pages: [{ data, has_more: false, first_id: null, last_id: null }], pageParams: [null] }, dataUpdatedAt: fetched, status: "success", isInvalidated: false },
  });
  return {
    timestamp: now - MIN, buster: "",
    clientState: {
      mutations: [],
      queries: [
        { queryKey: ["account"], state: { data: { note: "made up, never read" }, dataUpdatedAt: now } },
        list(["active", "paused"], now - MIN, [upgrade(now - 2 * MIN)]),
        list(null, now - 3 * MIN, [triage, upgrade(now - 5 * MIN), notes, bridge, ...extra]),
      ],
    },
  };
}
