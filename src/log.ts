// Reading the events the hook appends to events.jsonl: on startup, as it grows, and past a rotation.
// Where reading stopped is kept in sessions.db, written in the same transaction as the rows it
// covers (src/db.ts asks currentPosition() on each write), so a start reads only what the hooks
// wrote while the server was off, however much that was, instead of a fixed tail of the log; and
// a write that failed never leaves a position past events whose sessions weren't saved.

import { closeSync, copyFileSync, existsSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { DIR, LOG, MAX_LOG_BYTES, REPLAY_BYTES } from "./config.ts";
import { cleanEvent, sessions } from "./state.ts";
import { hydrate, apply } from "./session.ts";

const OLD_LOG = join(DIR, "events.1.jsonl");
const OLD_POSITION = join(DIR, "events.pos.json"); // where older versions kept it
const SERVER_LOG = join(DIR, "server.log");
const RESUME_MAX = 64 * 1024 * 1024; // past this much unread log, read only its tail as before

let offset = 0;
let partial = Buffer.alloc(0); // a line not ended yet, as bytes: a character cut by a read stays whole
let readingIno = 0; // the file offset is in, so a log replaced under it starts over
let rotatedEnd: Position | undefined; // just after a rotation, until the hook starts a new log

export function readBytes(file: string, from: number, to: number): Buffer {
  if (to <= from) return Buffer.alloc(0);
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(to - from);
    const n = readSync(fd, buf, 0, buf.length, from);
    return n < buf.length ? buf.subarray(0, n) : buf;
  } finally {
    closeSync(fd);
  }
}
export const readRange = (file: string, from: number, to: number): string => readBytes(file, from, to).toString("utf8");

// Applies the whole lines in these bytes; a line not ended yet waits for the rest.
export function consume(bytes: Buffer) {
  const buf = partial.length ? Buffer.concat([partial, bytes]) : bytes;
  const end = buf.lastIndexOf(0x0a);
  if (end < 0) {
    partial = Buffer.from(buf);
    return;
  }
  partial = Buffer.from(buf.subarray(end + 1));
  for (const line of buf.toString("utf8", 0, end).split("\n")) {
    if (!line) continue;
    try {
      const e = cleanEvent(JSON.parse(line));
      if (e) apply(e);
    } catch {
      // A broken line never stops the rest.
    }
  }
}
const ended = (b: Buffer) => (b.length && b[b.length - 1] !== 0x0a ? Buffer.concat([b, Buffer.from("\n")]) : b);

export function pump() {
  if (!existsSync(LOG)) {
    offset = 0;
    partial = Buffer.alloc(0);
    readingIno = 0;
    return;
  }
  const st = statSync(LOG);
  if (st.ino !== readingIno || st.size < offset) {
    // A new log (the hook made it after a rotation), or one put in place of the one we read.
    offset = 0;
    partial = Buffer.alloc(0);
    readingIno = st.ino;
  }
  if (st.size > offset) {
    consume(readBytes(LOG, offset, st.size));
    offset = st.size;
    for (const s of sessions.values()) if (!s.hydrated && s.tp) hydrate(s);
  }
  if (offset > MAX_LOG_BYTES) rotate();
  if (Date.now() - serverLogChecked > 600_000) rotateServerLog();
}

export function rotate() {
  renameSync(LOG, OLD_LOG);
  // Pick up anything a hook appended between our last read and the rename.
  const size = statSync(OLD_LOG).size;
  consume(ended(readBytes(OLD_LOG, offset, size)));
  rotatedEnd = positionIn(OLD_LOG, size);
  offset = 0;
  partial = Buffer.alloc(0);
  readingIno = 0;
}

// ---------------------------------------------------------------- where reading stopped

// A position is a byte offset in one file, known by its inode and the bytes just before the
// offset, so a log that was replaced or rotated is never read from the wrong place.
export type Position = { ino: number; offset: number; tail: string };

function positionIn(file: string, at: number): Position | undefined {
  try {
    const tail = readBytes(file, Math.max(0, at - 64), at).toString("base64");
    return { ino: statSync(file).ino, offset: at, tail };
  } catch {
    return undefined;
  }
}

// Whether a saved position still points into this file, at the same bytes.
function matches(file: string, p: Position): boolean {
  try {
    const st = statSync(file);
    if (st.ino !== p.ino || st.size < p.offset) return false;
    return positionIn(file, p.offset)?.tail === p.tail;
  } catch {
    return false;
  }
}

export const isPosition = (p: any): p is Position =>
  Number.isInteger(p?.ino) && Number.isInteger(p?.offset) && p.offset >= 0 && typeof p?.tail === "string" && p.tail.length <= 100;

// Where reading stopped now, up to the last whole line: every event before it is applied to the
// sessions in memory. After a rotation, until the hook starts a new log, the old file's end.
// Nothing when the log was replaced under us and not read again yet.
export function currentPosition(): Position | undefined {
  try {
    const st = statSync(LOG);
    if (st.ino === readingIno && st.size >= offset) return positionIn(LOG, offset - partial.length);
  } catch {}
  return rotatedEnd;
}

// The position older versions kept in a file of its own, read once on the first start after an
// update; db.ts deletes the file once sessions.db holds a position.
export function oldPosition(): Position | undefined {
  try {
    const p = JSON.parse(readFileSync(OLD_POSITION, "utf8"));
    return isPosition(p) ? p : undefined;
  } catch {
    return undefined;
  }
}
export function dropOldPosition() {
  try { rmSync(OLD_POSITION, { force: true }); } catch {}
}

// How the last start read the log, for tests: from the saved position, or the tail as before.
export let lastStart: "resumed" | "replayed" | "empty" = "empty";

// Reads what the hooks wrote since `pos`, where the sessions loaded from sessions.db stop; with
// no position (or one in a file that's gone), the log's last REPLAY_BYTES, as before.
export function replay(pos?: Position) {
  rotateServerLog();
  partial = Buffer.alloc(0);
  offset = 0;
  readingIno = 0;
  rotatedEnd = undefined;
  if (!existsSync(LOG)) {
    // Rotated with nothing new since: only the old file may have lines we haven't read.
    if (pos && matches(OLD_LOG, pos)) consume(ended(readBytes(OLD_LOG, pos.offset, statSync(OLD_LOG).size)));
    if (existsSync(OLD_LOG)) rotatedEnd = positionIn(OLD_LOG, statSync(OLD_LOG).size);
    partial = Buffer.alloc(0);
    lastStart = "empty";
    return;
  }
  const st = statSync(LOG);
  const size = st.size;
  let from: number | undefined;
  if (pos && matches(LOG, pos) && size - pos.offset <= RESUME_MAX) from = pos.offset;
  else if (pos && matches(OLD_LOG, pos)) {
    // The log rotated after the position was saved: the rest of the old file, then all of this one.
    const oldSize = statSync(OLD_LOG).size;
    if (oldSize - pos.offset + size <= RESUME_MAX) {
      consume(ended(readBytes(OLD_LOG, pos.offset, oldSize)));
      partial = Buffer.alloc(0);
      from = 0;
    }
  }
  if (from !== undefined) {
    consume(readBytes(LOG, from, size));
    lastStart = "resumed";
  } else {
    // No position, or one in a file that's gone: the last REPLAY_BYTES, as before.
    const start = Math.max(0, size - REPLAY_BYTES);
    let bytes = readBytes(LOG, start, size);
    if (start > 0) bytes = bytes.subarray(bytes.indexOf(0x0a) + 1); // skip the cut first line
    consume(bytes);
    lastStart = "replayed";
  }
  offset = size;
  readingIno = st.ino;
  // The hook only appends; with the server off, the log can pass its limit.
  if (offset > MAX_LOG_BYTES) rotate();
}

// server.log holds what the server prints and the app's own lines. Every writer appends
// (O_APPEND), so it can be cut in place: the old part goes to server.1.log.
let serverLogChecked = 0;
export function rotateServerLog() {
  serverLogChecked = Date.now();
  try {
    if (statSync(SERVER_LOG).size <= MAX_LOG_BYTES) return;
    copyFileSync(SERVER_LOG, join(DIR, "server.1.log"));
    truncateSync(SERVER_LOG, 0);
  } catch {}
}
