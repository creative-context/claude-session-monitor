// GET /api/insights?range=day|week|month: what the Insights view draws, worked out here so the
// page only draws it. Read only, like /api/state. The contract is in the reply's own words:
// day is the last 24 hours (rolling), week the last 7 days, month the last 30. Every figure is
// the window's; `blocks` are the 8 windows of the same length up to now, the last one the window
// itself, so it equals the figures. A turn still working and a wait still open count up to now.

import { basename } from "node:path";
import { DAY_MS, TOKENS } from "./config.ts";
import { sessions } from "./state.ts";
import { db } from "./db.ts";
import { HOUR_MS, WAIT_CAP_MS, attrsOf, cover, hourOf, keptSpans, statsSince, workingPieces } from "./stats.ts";
import { workedOf } from "./worked.ts";
import { filling, tokensSince } from "./tokens.ts";
import { planWeeks, usageView } from "./usage.ts";
import { taskInsights } from "./tasks.ts";

export type Range = "day" | "week" | "month";
export const SPANS: Record<Range, number> = { day: DAY_MS, week: 7 * DAY_MS, month: 30 * DAY_MS };
const KINDS = ["o", "i", "w", "r"] as const;
const EFFORTS = ["low", "medium", "high", "xhigh", "max", "none"] as const;

type Hours = Map<number, Map<string, number>>;
const put = (H: Hours, h: number, k: string, v: number) => {
  let m = H.get(h);
  if (!m) H.set(h, (m = new Map()));
  m.set(k, (m.get(k) ?? 0) + v);
};
const local = (t: number, days: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
};
const round = (n: number) => Math.round(n);

export function insights(range: Range, now = Date.now()) {
  const span = SPANS[range];
  const from = now - span;
  const start = now - 8 * span;
  const tokensOn = TOKENS;

  // The window's hours, every key; the 7 windows before it only for what `blocks` shows.
  const H: Hours = new Map();
  for (const r of db.query("SELECT hour, k, v FROM hours WHERE hour >= ? AND hour <= ?").all(from, now) as { hour: number; k: string; v: number }[]) {
    if (!tokensOn && r.k.startsWith("tok:")) continue;
    put(H, r.hour, r.k, r.v);
  }
  const before: Hours = new Map();
  for (const r of db.query("SELECT hour, k, v FROM hours WHERE hour >= ? AND hour < ? AND (k = 'work' OR (k >= 'tok:' AND k < 'tok;'))").all(start, from) as { hour: number; k: string; v: number }[]) {
    if (r.k !== "work" && (!tokensOn || !r.k.endsWith(":o"))) continue;
    put(before, r.hour, r.k, r.v);
  }

  // Turns still working, up to now: their time by hour, and their piece in each hour's intervals,
  // so busy time and the most at once count them too.
  const live = new Map<number, [number, number][]>();
  for (const s of sessions.values()) {
    if (s.status !== "working") continue;
    const w = workedOf(s);
    if (w.from == null) continue;
    const a = Math.max(w.from, w.to);
    if (!(now > a)) continue;
    workingPieces(attrsOf(s), a, now, (h, k, v) => put(h >= from ? H : before, h, k, v));
    for (let x = a; x < now;) {
      const h = hourOf(x), y = Math.min(now, h + HOUR_MS);
      if (!live.has(h)) live.set(h, []);
      live.get(h)!.push([x, y]);
      x = y;
    }
  }
  for (const [h, list] of live) {
    if (h < from) continue;
    const c = cover([...(keptSpans(h) ?? []), ...list]);
    const m = H.get(h) ?? new Map<string, number>();
    m.set("busy", Math.max(m.get("busy") ?? 0, c.busy));
    m.set("conc", Math.max(m.get("conc") ?? 0, c.most));
    H.set(h, m);
  }

  // Needs-you times, with their waits (one still open counts up to now, at most a day).
  const waits = (db.query("SELECT sid, at, ms FROM waits WHERE at >= ? AND at <= ?").all(start, now) as { sid: string; at: number; ms: number | null }[])
    .map((w) => ({ at: w.at, ms: w.ms ?? Math.max(0, Math.min(now - w.at, WAIT_CAP_MS)) }));

  // The 8 windows, oldest first; the last is the window itself.
  const starts = Array.from({ length: 8 }, (_, i) => now - (8 - i) * span);
  const blockOf = (t: number) => (t >= from ? 7 : t < start ? -1 : Math.min(6, Math.floor((t - start) / span)));
  const blocks = { starts, workMs: Array(8).fill(0), needs: Array(8).fill(0), waitMs: Array(8).fill(0), out: Array(8).fill(0) };
  for (const src of [before, H]) {
    for (const [h, m] of src) {
      const b = blockOf(h);
      if (b < 0) continue;
      for (const [k, v] of m) {
        if (k === "work") blocks.workMs[b] += v;
        else if (tokensOn && k.startsWith("tok:") && k.endsWith(":o")) blocks.out[b] += v;
      }
    }
  }
  for (const w of waits) {
    const b = blockOf(w.at);
    if (b < 0) continue;
    blocks.needs[b]++;
    blocks.waitMs[b] += w.ms;
  }
  blocks.workMs = blocks.workMs.map(round);
  blocks.waitMs = blocks.waitMs.map(round);

  // The window by key.
  const sum = new Map<string, number>();
  const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
  const conc = Array(24).fill(0);
  for (const [h, m] of H) {
    const d = new Date(h);
    const wd = (d.getDay() + 6) % 7, hr = d.getHours();
    for (const [k, v] of m) {
      if (k === "conc") conc[hr] = Math.max(conc[hr], v);
      else if (k === "busy") sum.set(k, (sum.get(k) ?? 0) + v);
      else sum.set(k, (sum.get(k) ?? 0) + v);
      if (k === "work") heat[wd][hr] += v;
    }
  }
  const get = (k: string) => sum.get(k) ?? 0;
  const inWindow = waits.filter((w) => w.at >= from);
  const sorted = inWindow.map((w) => w.ms).sort((a, b) => a - b);
  const median = !sorted.length ? 0 : sorted.length % 2 ? sorted[(sorted.length - 1) >> 1] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const tokSum = (kind: string) => { let n = 0; for (const [k, v] of sum) if (k.startsWith("tok:") && k.endsWith(`:${kind}`)) n += v; return n; };
  const figures = {
    needs: blocks.needs[7], waitMs: blocks.waitMs[7],
    longestWaitMs: round(sorted.at(-1) ?? 0), medianWaitMs: round(median),
    workMs: blocks.workMs[7],
    atOnce: get("busy") > 0 ? Math.round((get("work") / get("busy")) * 10) / 10 : 0,
    out: blocks.out[7], inp: tokSum("i"), cacheWrite: tokSum("w"), cacheRead: tokSum("r"),
  };

  // The window by time: 8 three-hour blocks for a day, local days for a week or a month.
  const marks: number[] = range === "day"
    ? Array.from({ length: 8 }, (_, i) => hourOf(now) - 23 * HOUR_MS + i * 3 * HOUR_MS)
    : Array.from({ length: range === "week" ? 7 : 30 }, (_, i) => local(now, i - ((range === "week" ? 7 : 30) - 1)));
  // The window's first hours before the first mark (now - 7 days up to the next local midnight, say) go in the
  // first entry, so the entries add up to the figures.
  const slot = (t: number) => { let i = t >= from ? 0 : -1; for (let j = 1; j < marks.length; j++) if (t >= marks[j]) i = j; return i; };
  const time = marks.map((at) => ({ at, needs: 0, waitMs: 0, tok: {} as Record<string, number[]> }));
  for (const w of inWindow) {
    const i = slot(w.at);
    if (i < 0) continue;
    time[i].needs++;
    time[i].waitMs += w.ms;
  }
  if (tokensOn) {
    for (const [h, m] of H) {
      const i = slot(h);
      if (i < 0) continue;
      for (const [k, v] of m) {
        if (!k.startsWith("tok:")) continue;
        const kind = k.slice(k.lastIndexOf(":") + 1), model = k.slice(4, k.lastIndexOf(":"));
        const j = KINDS.indexOf(kind as any);
        if (j < 0) continue;
        (time[i].tok[model] ??= [0, 0, 0, 0])[j] += v;
      }
    }
  }
  for (const x of time) x.waitMs = round(x.waitMs);

  // Models: working time and tokens, most tokens first, then most work.
  const models = new Map<string, { model: string; workMs: number; tok: number[] }>();
  const model = (m: string) => models.get(m) ?? models.set(m, { model: m, workMs: 0, tok: [0, 0, 0, 0] }).get(m)!;
  for (const [k, v] of sum) {
    if (k.startsWith("model:")) model(k.slice(6)).workMs += v;
    else if (tokensOn && k.startsWith("tok:")) {
      const j = KINDS.indexOf(k.slice(k.lastIndexOf(":") + 1) as any);
      if (j >= 0) model(k.slice(4, k.lastIndexOf(":"))).tok[j] += v;
    }
  }
  const total = (t: number[]) => t[0] + t[1] + t[2] + t[3];
  const modelList = [...models.values()].map((m) => ({ ...m, workMs: round(m.workMs) }))
    .sort((a, b) => total(b.tok) - total(a.tok) || b.workMs - a.workMs || (a.model < b.model ? -1 : 1));

  // Projects: the 5 with the most working time, then the rest as Other.
  const projs = [...sum].filter(([k]) => k.startsWith("proj:")).map(([k, v]) => ({ name: k.slice(5), workMs: round(v) }))
    .sort((a, b) => b.workMs - a.workMs || (a.name < b.name ? -1 : 1));
  const projects = projs.slice(0, 5);
  if (projs.length > 5) projects.push({ name: "Other", workMs: projs.slice(5).reduce((n, p) => n + p.workMs, 0) });

  // The sessions with the most tokens.
  let top: { sid: string; title: string; model: string; tokens: number }[] = [];
  if (tokensOn) {
    const per = new Map<string, { n: number; best: string; bestN: number }>();
    for (const r of db.query("SELECT sid, model, sum(n) AS n FROM stoks WHERE hour >= ? AND hour <= ? GROUP BY sid, model").all(from, now) as { sid: string; model: string; n: number }[]) {
      const x = per.get(r.sid) ?? { n: 0, best: r.model, bestN: -1 };
      x.n += r.n;
      if (r.n > x.bestN) { x.best = r.model; x.bestN = r.n; }
      per.set(r.sid, x);
    }
    const row = db.prepare("SELECT title, prompt, project FROM sessions WHERE sid = ?");
    top = [...per].sort((a, b) => b[1].n - a[1].n || (a[0] < b[0] ? -1 : 1)).slice(0, 5).map(([sid, x]) => {
      const s = sessions.get(sid);
      const r = s ? null : (row.get(sid) as { title?: string; prompt?: string; project?: string } | null);
      const title = s ? s.title || s.prompt || (s.cwd ? basename(s.cwd) : "") : r?.title || r?.prompt || r?.project || "";
      return { sid, title: title || "Session", model: x.best, tokens: round(x.n) };
    });
  }

  const effort = Object.fromEntries(EFFORTS.map((e) => [e, round(get(`eff:${e}`))])) as Record<(typeof EFFORTS)[number], number>;
  const week = usageView(now)?.week ?? null;

  return {
    range, now, from, to: now,
    since: statsSince(),
    tokens: { on: tokensOn, since: tokensOn ? tokensSince() : 0, filling: tokensOn && filling() },
    figures,
    blocks,
    time: time.map((x) => ({ ...x, tok: Object.fromEntries(Object.entries(x.tok).map(([m, v]) => [m, v.map(round)])) })),
    heat: heat.map((row) => row.map(round)),
    conc,
    turns: {
      done: get("t:done"), asks: get("t:asks"), error: get("t:error"), stopped: get("t:stopped"),
      apiOverloaded: get("api:overloaded"), apiLimit: get("api:limit"), fromCard: get("card"),
    },
    models: modelList.map((m) => ({ ...m, tok: m.tok.map(round) })),
    projects,
    top,
    effort,
    settings: { fastMs: round(get("fast")), ultracodeMs: round(get("ultra")), advisorMs: round(get("adv")) },
    plan: {
      // samples are shares within each allowance and refills the limit resets between them,
      // as in the state's week; the page adds them up. weeks are totals already (planWeeks).
      pct: week?.pct ?? null, resets: week?.resets ?? null, samples: week?.samples ?? [], refills: week?.refills ?? [],
      weeks: planWeeks(week?.resets ?? null, now),
    },
    tasks: taskInsights(now),
  };
}
