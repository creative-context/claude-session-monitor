// Reading events.jsonl across restarts: the saved position, a replaced or rotated log, and
// rotation at startup. Everything happens in a temp folder. Run with `bun test test/log.test.ts`.

import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The folders before any module reads them, and never the real ones.
process.env.CSM_DIR ??= mkdtempSync(join(tmpdir(), "csm-unit-"));
process.env.CSM_APP_SESSIONS ??= join(process.env.CSM_DIR, "app");
process.env.CSM_PROJECTS ??= join(process.env.CSM_DIR, "projects");

let L: typeof import("../src/log.ts");
let sessions: typeof import("../src/state.ts").sessions;
let DIR = "", LOG = "";
beforeAll(async () => {
  const config = await import("../src/config.ts");
  if (!config.DIR.startsWith(tmpdir()) && !config.DIR.startsWith("/tmp") && !config.DIR.includes("/T/")) throw new Error(`not a temp folder: ${config.DIR}`);
  ({ DIR, LOG } = config);
  L = await import("../src/log.ts");
  ({ sessions } = await import("../src/state.ts"));
});

const line = (sid: string, ev = "UserPromptSubmit") => JSON.stringify({ t: Date.now(), ev, sid, prompt: `made-up ${sid}` }) + "\n";
const clean = () => {
  for (const f of ["events.jsonl", "events.1.jsonl", "events.pos.json", "server.log", "server.1.log"]) rmSync(join(DIR, f), { force: true });
  sessions.clear();
};
afterEach(clean);

describe("start", () => {
  test("with no saved position, it reads the log's tail as before", () => {
    clean();
    writeFileSync(LOG, line("a") + line("b"));
    L.replay();
    expect(L.lastStart).toBe("replayed");
    expect([...sessions.keys()].sort()).toEqual(["a", "b"]);
  });

  test("with a saved position, it reads only what came after", () => {
    clean();
    writeFileSync(LOG, line("a"));
    L.replay();
    const p = L.currentPosition();
    appendFileSync(LOG, line("b"));
    sessions.clear();
    L.replay(p); // a restart
    expect(L.lastStart).toBe("resumed");
    expect([...sessions.keys()]).toEqual(["b"]);
  });

  test("a half-written line is read whole after the restart", () => {
    clean();
    const b = line("b");
    writeFileSync(LOG, line("a") + b.slice(0, 20));
    L.replay();
    const p = L.currentPosition();
    expect(p!.offset).toBe(line("a").length); // only up to the last whole line
    appendFileSync(LOG, b.slice(20));
    sessions.clear();
    L.replay(p);
    expect(L.lastStart).toBe("resumed");
    expect([...sessions.keys()]).toEqual(["b"]);
  });

  test("a log replaced by another file falls back to the tail", () => {
    clean();
    writeFileSync(LOG, line("a"));
    L.replay();
    const p = L.currentPosition();
    writeFileSync(join(DIR, "new.jsonl"), line("a") + line("c"));
    renameSync(join(DIR, "new.jsonl"), LOG); // a new inode
    sessions.clear();
    L.replay(p);
    expect(L.lastStart).toBe("replayed");
    expect([...sessions.keys()].sort()).toEqual(["a", "c"]);
  });

  test("the same file with other bytes before the position falls back too", () => {
    clean();
    writeFileSync(LOG, line("a"));
    L.replay();
    const p = L.currentPosition()!;
    appendFileSync(LOG, line("b"));
    sessions.clear();
    L.replay({ ...p, tail: Buffer.from("something else").toString("base64") });
    expect(L.lastStart).toBe("replayed");
  });

  test("a rotation after the save: the rest of the old file, then the new one", () => {
    clean();
    writeFileSync(LOG, line("a"));
    L.replay();
    const p = L.currentPosition();
    appendFileSync(LOG, line("b"));
    L.rotate(); // reads b on the way
    writeFileSync(LOG, line("c"));
    sessions.clear();
    L.replay(p);
    expect(L.lastStart).toBe("resumed");
    expect([...sessions.keys()].sort()).toEqual(["b", "c"]);
  });

  test("a log past 8 MB rotates at startup, after it's read", () => {
    clean();
    const big = line("x").repeat(Math.ceil((8.2 * 1024 * 1024) / line("x").length));
    writeFileSync(LOG, big + line("z"));
    L.replay();
    expect(sessions.has("z")).toBe(true);
    expect(existsSync(LOG)).toBe(false);
    expect(statSync(join(DIR, "events.1.jsonl")).size).toBeGreaterThan(8 * 1024 * 1024);
  });
});

describe("where reading stopped", () => {
  test("it moves only with what was read", () => {
    clean();
    writeFileSync(LOG, line("a"));
    L.replay();
    appendFileSync(LOG, line("b"));
    expect(L.currentPosition()!.offset).toBe(line("a").length); // b not read yet
    L.pump();
    expect(L.currentPosition()!.offset).toBe(line("a").length + line("b").length);
  });

  test("right after a rotation, it's the old file's end, and a start reads only the new log", () => {
    clean();
    writeFileSync(LOG, line("a"));
    L.replay();
    appendFileSync(LOG, line("b"));
    L.pump();
    L.rotate();
    const p = L.currentPosition()!;
    expect(p.offset).toBe(statSync(join(DIR, "events.1.jsonl")).size);
    writeFileSync(LOG, line("c"));
    sessions.clear();
    L.replay(p);
    expect(L.lastStart).toBe("resumed");
    expect([...sessions.keys()]).toEqual(["c"]);
  });

  test("a log put in place of the one it read has no position until it's read", () => {
    clean();
    writeFileSync(LOG, line("a"));
    L.replay();
    writeFileSync(join(DIR, "new.jsonl"), line("d") + line("e"));
    renameSync(join(DIR, "new.jsonl"), LOG);
    expect(L.currentPosition()).toBeUndefined();
    L.pump(); // read from its start
    expect(sessions.has("d") && sessions.has("e")).toBe(true);
    expect(L.currentPosition()!.offset).toBe(statSync(LOG).size);
  });

  test("a character cut between two reads stays whole", () => {
    clean();
    writeFileSync(LOG, line("a"));
    L.replay();
    const whole = Buffer.from(JSON.stringify({ t: Date.now(), ev: "UserPromptSubmit", sid: "f", prompt: "Revisión del año" }) + "\n");
    const cut = whole.indexOf(Buffer.from("ó")) + 1; // inside the two bytes of ó
    appendFileSync(LOG, whole.subarray(0, cut));
    L.pump();
    appendFileSync(LOG, whole.subarray(cut));
    L.pump();
    expect(sessions.get("f")?.prompt).toBe("Revisión del año");
  });

  test("the file older versions kept it in is read once, then can go", () => {
    clean();
    writeFileSync(LOG, line("a"));
    L.replay();
    const p = L.currentPosition()!;
    writeFileSync(join(DIR, "events.pos.json"), JSON.stringify(p));
    expect(L.oldPosition()).toEqual(p);
    L.dropOldPosition();
    expect(existsSync(join(DIR, "events.pos.json"))).toBe(false);
    expect(L.oldPosition()).toBeUndefined();
  });
});

describe("server.log", () => {
  test("past 8 MB, its old part moves to server.1.log and it starts empty", () => {
    clean();
    writeFileSync(join(DIR, "server.log"), "x".repeat(8 * 1024 * 1024 + 10));
    L.rotateServerLog();
    expect(statSync(join(DIR, "server.log")).size).toBe(0);
    expect(statSync(join(DIR, "server.1.log")).size).toBe(8 * 1024 * 1024 + 10);
  });

  test("under 8 MB, it stays as it is", () => {
    clean();
    writeFileSync(join(DIR, "server.log"), "app: started\n");
    L.rotateServerLog();
    expect(readFileSync(join(DIR, "server.log"), "utf8")).toBe("app: started\n");
    expect(existsSync(join(DIR, "server.1.log"))).toBe(false);
  });
});
