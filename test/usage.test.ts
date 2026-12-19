// The weekly usage words in public/usage.js: the pace against an even week, when the week
// runs out at that pace, and the times shown with them. Run with `bun test test/usage.test.ts`.
process.env.TZ = "UTC"; // the time words are local; pin them before any Date is made

import { describe, expect, test } from "bun:test";

const U = require("../public/usage.js");
const { DAY, HOUR, WEEK } = U;
// ICU puts a narrow no-break space before AM and PM; the words are the same either way.
const words = (s: string) => s.replace(/[  ]/g, " ");

const NOW = Date.UTC(2026, 10, 12, 10, 0); // Thursday, November 12, 10:00 AM
const halfway = NOW + WEEK / 2; // a week that resets in 3.5 days: half of it gone
const week = (pct: number, resets: number | null = halfway) => ({ pct, resets });

describe("pace", () => {
  test("90% or more is the limit, with or without a reset time", () => {
    expect(U.pace(week(90), NOW)).toMatchObject({ key: "limit", say: "Almost at the limit", gone: 50 });
    expect(U.pace(week(99.9), NOW).say).toBe("Almost at the limit");
    expect(U.pace(week(92, null), NOW)).toEqual({ key: "limit", say: "Almost at the limit", gone: null });
  });
  test("100% says the limit is reached", () => {
    expect(U.pace(week(100), NOW)).toMatchObject({ key: "limit", say: "Limit reached" });
    expect(U.pace(week(130), NOW).say).toBe("Limit reached");
  });
  test("without a reset time there is no pace below 90%", () => {
    expect(U.pace(week(50, null), NOW)).toEqual({ key: "", say: "" });
  });
  test("thresholds against the share of the week gone by", () => {
    const key = (pct: number) => U.pace(week(pct), NOW).key;
    expect(key(50)).toBe("on-pace");
    expect(key(55)).toBe("on-pace"); // 5 ahead is still on pace
    expect(key(55.1)).toBe("fast");
    expect(key(65)).toBe("fast"); // 15 ahead is still a little fast
    expect(key(65.1)).toBe("hot");
    expect(key(35)).toBe("on-pace"); // 15 behind is still on pace
    expect(key(34.9)).toBe("plenty");
    expect(U.pace(week(65.1), NOW).say).toBe("Running hot");
    expect(U.pace(week(60), NOW).say).toBe("A little fast");
    expect(U.pace(week(20), NOW).say).toBe("Plenty left");
    expect(U.pace(week(50), NOW).say).toBe("On pace");
  });
  test("the share gone stays between 0 and 100", () => {
    expect(U.pace(week(10, NOW + 8 * DAY), NOW).gone).toBe(0);
    expect(U.pace(week(10, NOW - DAY), NOW).gone).toBe(100);
  });
});

describe("forecast", () => {
  const fc = (w: { pct: number; resets: number | null }, now = NOW) => U.forecast(w, U.pace(w, now), now);
  test("ahead of pace, when it runs out at the pace so far", () => {
    // 70% in 3.5 days: 100% at 5 days, a day and a half from now.
    expect(fc(week(70))).toEqual({ at: NOW + 1.5 * DAY });
    expect(fc(week(60))?.at).toBeGreaterThan(NOW);
  });
  test("not on pace or with plenty left", () => {
    expect(fc(week(50))).toBeNull();
    expect(fc(week(20))).toBeNull();
  });
  test("not in the first day, except at the limit", () => {
    const resets = NOW + 6.5 * DAY; // half a day gone
    expect(U.pace(week(15, resets), NOW).key).toBe("fast");
    expect(fc(week(15, resets))).toBeNull();
    expect(fc(week(92, resets))).toEqual({ at: resets - WEEK + (100 / 92) * (DAY / 2) });
  });
  test("only before the reset", () => {
    // At 90% with 95% of the week gone, the pace runs past the reset.
    expect(fc(week(90, NOW + 0.05 * WEEK))).toBeNull();
  });
  test("nothing at 100%, at 0% or without a reset time", () => {
    expect(fc(week(100))).toBeNull();
    expect(fc(week(0))).toBeNull();
    expect(fc(week(95, null))).toBeNull();
  });
  test("nothing before the week starts", () => {
    expect(U.forecast(week(95, NOW + 8 * DAY), { key: "limit" }, NOW)).toBeNull();
  });
});

describe("projection", () => {
  const p = (pct: number, resets = halfway) => U.projection(week(pct, resets), U.pace(week(pct, resets), NOW), NOW);
  test("faster than it lasts: it ends where it reaches 100%, before the reset", () => {
    expect(p(60)).toEqual({ at: halfway - WEEK + (100 / 60) * (WEEK / 2), pct: 100, early: false });
  });
  test("slower: it ends at the reset, at the share it gets to", () => {
    expect(p(30)).toEqual({ at: halfway, pct: 60, early: false });
  });
  test("in the first day it shows, marked early, where 100% comes at that pace", () => {
    const resets = NOW + WEEK - 16 * HOUR; // 16 hours into the week
    expect(p(15, resets)).toEqual({ at: NOW - 16 * HOUR + (100 / 15) * 16 * HOUR, pct: 100, early: true });
    expect(p(92, resets)?.early).toBe(false); // near the limit it's no guess
  });
  test("nothing in the first hour, at 100%, without a reset, or before the week starts", () => {
    expect(p(1, NOW + WEEK - 30 * 60_000)).toBeNull();
    expect(p(100)).toBeNull();
    expect(U.projection(week(50, null), U.pace(week(50, null), NOW), NOW)).toBeNull();
    expect(p(10, NOW + WEEK + HOUR)).toBeNull();
  });
});

describe("paceRows", () => {
  const rows = (w: { pct: number; resets: number | null }) => U.paceRows(w, U.pace(w, NOW), NOW);
  test("12.5 hours in, a hair under: exactly on pace, no pace a day yet, the rest a day", () => {
    const w = week(7, NOW - 12.5 * HOUR + WEEK);
    expect(rows(w)).toEqual([["On pace", "exactly"], ["To last the week", "14% a day"]]);
  });
  test("extra left or over pace, in plain words, rounded to whole points", () => {
    expect(rows(week(48.6))[0]).toEqual(["Extra left", "1%"]);
    expect(rows(week(50.4))[0]).toEqual(["On pace", "exactly"]);
    expect(rows(week(49.6))[0]).toEqual(["On pace", "exactly"]);
    expect(rows(week(51.2))[0]).toEqual(["Over pace", "1%"]);
  });
  test("after the first day, the pace a day and what a day can take, in the same unit", () => {
    // 70% in 3.5 days: 20% a day; 30% left over 3.5 days is 8.57, so 8% a day lasts.
    expect(rows(week(70))).toEqual([["Over pace", "20%"], ["Your pace", "20% a day"], ["To last the week", "8% a day"]]);
  });
  test("on the last day, what's left until the reset", () => {
    expect(rows(week(80, NOW + 12 * HOUR))).toEqual([["Extra left", "13%"], ["Your pace", "12% a day"], ["Left until the reset", "20%"]]);
  });
  test("nothing without a reset time", () => {
    expect(rows(week(50, null))).toEqual([]);
  });
});

describe("time words", () => {
  const at = (day: number, h: number, m = 0) => Date.UTC(2026, 10, day, h, m);
  test("a reset on the same weekday a week off is next Thu", () => {
    expect(U.nextDay(NOW + WEEK, NOW)).toBe("next Thu");
    expect(U.nextDay(at(14, 15), NOW)).toBe("Sat");
    expect(U.nextDay(at(12, 23), NOW)).toBe("Thu"); // later today
  });
  test("resetWords: the time within a day, the day further off", () => {
    expect(words(U.resetWords(at(12, 15), false, NOW))).toBe("3:00 PM");
    expect(U.resetWords(at(14, 15), false, NOW)).toBe("Sat");
    expect(words(U.resetWords(at(14, 15), true, NOW))).toBe("Sat 3:00 PM");
    expect(words(U.resetWords(at(19, 10, 30), true, NOW))).toBe("next Thu 10:30 AM");
    expect(U.resetWords(0, false, NOW)).toBe("");
  });
  test("hourOf rounds to the nearest hour", () => {
    expect(U.hourOf(at(12, 10, 29))).toBe(at(12, 10));
    expect(U.hourOf(at(12, 10, 30))).toBe(at(12, 11));
  });
  test("outWords: the hour today, the day and hour another day", () => {
    expect(words(U.outWords(at(12, 22, 50), NOW))).toBe("11 PM");
    expect(words(U.outWords(at(14, 13, 10), NOW))).toBe("Sat 1 PM");
  });
  test("whenWords: tonight, today, tomorrow, or the weekday", () => {
    expect(words(U.whenWords(at(12, 21), false, NOW))).toBe("Tonight 9 PM");
    expect(words(U.whenWords(at(12, 14, 10), false, NOW))).toBe("Today 2 PM");
    expect(words(U.whenWords(at(13, 9), false, NOW))).toBe("Tomorrow 9 AM");
    expect(words(U.whenWords(at(14, 13), false, NOW))).toBe("Saturday 1 PM");
    expect(words(U.whenWords(at(12, 15, 44), true, NOW))).toBe("Today 3:44 PM");
    expect(words(U.whenWords(at(12, 15), true, NOW))).toBe("Today 3 PM");
  });
  test("dayTime: minutes only when it isn't on the hour", () => {
    expect(words(U.dayTime(at(13, 1), NOW))).toBe("Fri 1 AM");
    expect(words(U.dayTime(at(19, 1, 30), NOW))).toBe("next Thu 1:30 AM");
  });
  test("units", () => {
    expect(HOUR).toBe(36e5);
    expect(WEEK).toBe(7 * DAY);
  });
});

// A week with limit resets: each one starts another 100% at the same week's reset time, and the
// pace, the forecast and the rows measure the allowance in use, from its start.
describe("limit resets", () => {
  // A made-up week: it resets in 3 days, and the limit was reset a day ago (4 days in).
  const resets = NOW + 3 * DAY, R = NOW - DAY;
  const reset = (pct: number, at = R, before = 100) => ({ pct, resets, refills: [{ at, before }] });
  test("the allowance in use: its start, the week's total and its ceiling", () => {
    expect(U.allowance(reset(12))).toEqual({ n: 1, start: R, total: 112, top: 200 });
    expect(U.allowance({ pct: 30, resets, refills: [{ at: R - 2 * DAY, before: 100 }, { at: R, before: 96 }] })).toEqual({ n: 2, start: R, total: 230, top: 300 });
    expect(U.allowance(week(40))).toEqual({ n: 0, start: halfway - WEEK, total: 40, top: 100 });
    expect(U.allowance({ pct: 40, resets: halfway, refills: [] })).toEqual({ n: 0, start: halfway - WEEK, total: 40, top: 100 });
  });
  test("an empty list reads as no list", () => {
    const plain = week(70), empty = { ...plain, refills: [] };
    expect(U.pace(empty, NOW)).toEqual(U.pace(plain, NOW));
    expect(U.forecast(empty, U.pace(empty, NOW), NOW)).toEqual(U.forecast(plain, U.pace(plain, NOW), NOW));
    expect(U.projection(empty, U.pace(empty, NOW), NOW)).toEqual(U.projection(plain, U.pace(plain, NOW), NOW));
    expect(U.paceRows(empty, U.pace(empty, NOW), NOW)).toEqual(U.paceRows(plain, U.pace(plain, NOW), NOW));
  });
  test("the pace is the share used against the allowance's time gone by", () => {
    // A day of the 4 the allowance has: 25% gone.
    expect(U.pace(reset(25), NOW)).toMatchObject({ key: "on-pace", gone: 25 });
    expect(U.pace(reset(45), NOW).key).toBe("hot");
    expect(U.pace(reset(5), NOW).key).toBe("plenty");
    expect(U.pace(reset(100), NOW)).toMatchObject({ key: "limit", say: "Limit reached", gone: 25 });
  });
  test("the forecast measures from the reset, after its first 3 hours", () => {
    const w = reset(50); // 50% in a day: 100% a day from now, 2 days before the week's reset
    expect(U.forecast(w, U.pace(w, NOW), NOW)).toEqual({ at: NOW + DAY });
    const soon = reset(20, NOW - 2 * HOUR); // 2 hours in: too soon
    expect(U.forecast(soon, U.pace(soon, NOW), NOW)).toBeNull();
    const later = reset(20, NOW - 4 * HOUR); // 4 hours in: it holds
    expect(U.forecast(later, U.pace(later, NOW), NOW)).toEqual({ at: NOW - 4 * HOUR + 5 * 4 * HOUR });
  });
  test("the projection measures from the reset, early only in its first 3 hours", () => {
    const w = reset(10); // 10% a day for 3 more days: 40% at the reset
    expect(U.projection(w, U.pace(w, NOW), NOW)).toEqual({ at: resets, pct: 40, early: false });
    const soon = reset(10, NOW - 2 * HOUR);
    expect(U.projection(soon, U.pace(soon, NOW), NOW)?.early).toBe(true);
    expect(U.projection(reset(3, NOW - 30 * 60_000), { key: "on-pace" }, NOW)).toBeNull(); // its first hour
  });
  test("the rows: off the allowance's even pace, its pace a day from 6 hours on, what's left a day", () => {
    const w = reset(40); // 40% in a day, 25% gone; 60% left over 3 days
    expect(U.paceRows(w, U.pace(w, NOW), NOW)).toEqual([["Over pace", "15%"], ["Your pace", "40% a day"], ["To last the week", "20% a day"]]);
    const soon = reset(4, NOW - 5 * HOUR);
    expect(U.paceRows(soon, U.pace(soon, NOW), NOW).map((r) => r[0])).toEqual(["Extra left", "To last the week"]);
    const six = reset(6, NOW - 6 * HOUR);
    expect(U.paceRows(six, U.pace(six, NOW), NOW)[1]).toEqual(["Your pace", "24% a day"]);
  });
  test("atWords: today with the time, another day with its short name", () => {
    const at = (day: number, h: number, m = 0) => Date.UTC(2026, 10, day, h, m);
    expect(words(U.atWords(at(12, 9, 30), NOW))).toBe("today 9:30 AM");
    expect(words(U.atWords(at(9, 14), NOW))).toBe("Mon 2 PM");
    expect(words(U.atWords(at(7, 7, 46), NOW, true))).toBe("Sat 8 AM");
    expect(words(U.atWords(at(12, 9, 20), NOW, true))).toBe("today 9 AM");
  });
});
