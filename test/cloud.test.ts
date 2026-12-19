// The web cache decoder and the cloud rows' mapping, on made-up data (test/cloud-cache.ts).

import { expect, test } from "bun:test";
import { decodeValue, deserialize, unpack } from "../src/webcache.ts";
import { cloudFromCache, cloudOf, openArgs, statusOf } from "../src/cloud.ts";
import { cacheBytes, madeUpCache } from "./cloud-cache.ts";

test("a value round-trips through the three layers", () => {
  const v = { a: 1, b: -7, c: 2.5, d: 2 ** 40, e: "plain", f: "ñandú ü", g: "日本 ✓", h: [1, "x", null, true, false], i: { j: { k: [] } } };
  expect(decodeValue(cacheBytes(v))).toEqual(v);
});

test("one-byte text is Latin-1, not windows-1252", () => {
  expect(decodeValue(cacheBytes({ t: "a\u0080b\u009f" }))).toEqual({ t: "a\u0080b\u009f" });
});

test("a damaged file throws instead of hanging", () => {
  const good = cacheBytes(madeUpCache(Date.now()));
  expect(() => decodeValue(good.subarray(0, good.length - 40))).toThrow();
  expect(() => decodeValue(good.subarray(0, 9))).toThrow();
  expect(() => decodeValue(new Uint8Array([0xff, 0x11, 0x02, 0xff, 0xff, 0xff, 0xff, 0xff]))).toThrow();
  expect(() => decodeValue(new TextEncoder().encode("not a cache at all, just words"))).toThrow();
  expect(() => decodeValue(new Uint8Array([0xff, 0x0f, 0x6f, 0x22, 0x01, 0x61]))).toThrow(); // an object cut short
  expect(() => unpack(new Uint8Array([0x05, 0x01 | (1 << 2), 0x10]))).toThrow(); // a copy before anything was written
});

const word = (w: string) => [0x22, w.length, ...new TextEncoder().encode(w)];
test("an array can't be made billions long, by its length or an index", () => {
  // [] with "length" set to 2^32 - 1, and a sparse array with that index.
  expect(() => deserialize(new Uint8Array([0xff, 0x0f, 0x41, 0x00, ...word("length"), 0x55, 0xff, 0xff, 0xff, 0xff, 0x0f, 0x24, 0x01, 0x00]))).toThrow();
  expect(() => deserialize(new Uint8Array([0xff, 0x0f, 0x61, 0x00, 0x55, 0xff, 0xff, 0xff, 0xff, 0x0f, 0x30, 0x40, 0x01, 0x00]))).toThrow();
});

test("a key named __proto__ is a plain key, not the object's prototype", () => {
  const v: any = deserialize(new Uint8Array([0xff, 0x0f, 0x6f, ...word("__proto__"), 0x6f, ...word("x"), 0x54, 0x7b, 0x01, 0x7b, 0x01]));
  expect(Object.getPrototypeOf(v)).toBe(Object.prototype);
  expect(v.x).toBeUndefined();
  expect(Object.keys(v)).toEqual(["__proto__"]);
});

test("a buffer's view belongs to the buffer, even as an object's last value", () => {
  // { b: a 2-byte buffer seen through a view }, then a reference to the view (the object is 0, the buffer 1, the view 2).
  const v: any = deserialize(new Uint8Array([0xff, 0x0f, 0x6f, ...word("b"), 0x42, 0x02, 0x01, 0x02, 0x56, 0x42, 0x00, 0x02, 0x00, ...word("c"), 0x5e, 0x02, 0x7b, 0x02]));
  expect([...v.b]).toEqual([1, 2]);
  expect(v.c).toBe(v.b);
});

test("the made-up cache gives the three cloud sessions, the fresher list's copy, and no bridge row", () => {
  const now = Date.now();
  const list = cloudFromCache(decodeValue(cacheBytes(madeUpCache(now))));
  expect(list.map((c) => c.sid).sort()).toEqual(["cloud:session_01ReleaseNotesThreeOne0", "cloud:session_01TriageFlakyTests0000", "cloud:session_01UpgradeImagePipeline00"]);
  const up = list.find((c) => c.sid.includes("Upgrade"))!;
  expect(up.cloud.asOf).toBe(now - 60_000);
  expect(up.last).toBe(now - 2 * 60_000);
  expect(up.cloud).toEqual({ repo: "image-service", repoFull: "acme/image-service", branch: "c/encoder-upgrade", draftPr: true, origin: "desktop_app", mode: "auto", asOf: now - 60_000, words: "Will open a draft PR" });
});

test("each state's words", () => {
  const base = { id: "session_x", updated_at: "2026-11-01T10:00:00.000000Z", tags: [] };
  const words = (o: object) => cloudOf({ ...base, ...o }, 1)?.cloud.words;
  expect(words({ status_bucket: "working", session_status: "running" })).toBe("");
  expect(words({ status_bucket: "blocked", session_status: "idle" })).toBe("Answer in the Claude app");
  expect(words({ status_bucket: "completed", session_status: "idle" })).toBe("Finished");
  expect(words({ status_bucket: "review_ready", session_status: "idle" })).toBe("Ready for review");
  expect(statusOf({ status_bucket: "completed", session_status: "archived" })).toBe("ended");
  expect(statusOf({ status_bucket: "completed", post_turn_summary: { status_category: "need_input" } })).toBe("asks");
  expect(statusOf({ status_bucket: "working", post_turn_summary: { status_category: "need_input" } })).toBe("working");
  expect(statusOf({ status_bucket: "something_new", session_status: "idle" })).toBeUndefined();
  // The draft PR tag is a setting: only a working card says it, and not with no-git-repo.
  expect(words({ status_bucket: "working", tags: ["config:auto-create-pr:draft"] })).toBe("Will open a draft PR");
  expect(words({ status_bucket: "working", tags: ["config:auto-create-pr:draft", "config:no-git-repo"] })).toBe("");
  expect(words({ status_bucket: "completed", tags: ["config:auto-create-pr:draft"] })).toBe("Finished");
  expect(words({ status_bucket: "review_ready", tags: ["config:auto-create-pr:draft"] })).toBe("Ready for review");
  // The repository it started from, when there's no outcome yet.
  expect(cloudOf({ ...base, status_bucket: "working", session_context: { sources: [{ type: "git_repository", url: "https://example.com/acme/tool.git" }] } }, 1)?.cloud.repoFull).toBe("acme/tool");
});

test("opening one: the app's link for a session ID of its shape, else the app", () => {
  expect(openArgs("session_01AbC-d_9")).toEqual(["open", "claude://code/session_01AbC-d_9"]);
  expect(openArgs("session_../../x")).toEqual(["open", "-a", "Claude"]);
  expect(openArgs("other")).toEqual(["open", "-a", "Claude"]);
});

test("a cache file that couldn't be read is read again on the next pass, even unchanged", () => {
  // In a child process: cloud sessions are read only with CSM_CLOUD=1, set before the module loads.
  const { mkdtempSync } = require("node:fs") as typeof import("node:fs");
  const { tmpdir } = require("node:os") as typeof import("node:os");
  const { join } = require("node:path") as typeof import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "csm-unit-cloud-"));
  const script = `
    const { chmodSync } = require("node:fs");
    const { writeCache, madeUpCache } = await import(${JSON.stringify(import.meta.dir + "/cloud-cache.ts")});
    const C = await import(${JSON.stringify(import.meta.dir + "/../src/cloud.ts")});
    const f = writeCache(process.env.CSM_CLAUDE_WEB, madeUpCache(Date.now()));
    chmodSync(f, 0o000); // can't be read now; its name, time and size stay the same
    C.checkCloud();
    const before = C.cloudSessions().length;
    chmodSync(f, 0o600);
    C.checkCloud();
    console.log(JSON.stringify({ before, after: C.cloudSessions().length }));`;
  const r = Bun.spawnSync(["bun", "-e", script], {
    env: { ...process.env, CSM_CLOUD: "1", CSM_CLAUDE_WEB: join(dir, "web"), CSM_DIR: dir, CSM_APP_SESSIONS: join(dir, "app"), CSM_PROJECTS: join(dir, "projects") },
  });
  const out = JSON.parse(r.stdout.toString().trim().split("\n").at(-1) || "{}");
  expect(out.before).toBe(0);
  expect(out.after).toBeGreaterThan(0);
});
