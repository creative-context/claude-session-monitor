// Insights: the page's fourth view. How the sessions, the waits on you, the tokens, the plan and
// the scheduled tasks went over the last 24 hours, 7 days or 30 days, drawn only from
// GET /api/insights (src/insights.ts works every number out; this file only draws them and the
// change words from `blocks`). The page's setView opens and closes it (CsmInsights.open/close).
// It draws the first time it opens, with its entrance once per page load; a range change moves
// what stays the same thing to its new value and draws again the charts whose axis changes; a
// resize draws at once. While it's open it reads again every 60 s (every 5 s while the tokens
// are filling in from the transcripts), values only, and a reply that comes back after a newer
// one is dropped.
//
// The layout has no empty panel: the figures on top, each with small bars for the ranges before
// it that were counted (three or more); then rows of panels. A panel with nothing to show is left
// out, its row's other panels take its room, and one quiet line under the rows says what's
// missing and why (nothing in the range, Count tokens off, no plan reading, no tasks). In a row,
// the lists set the height and the charts fill it.
(() => {
  const ROOT = document.getElementById("insights");
  if (!ROOT) return;
  const ICON = (n) => (window.DesignIcons ? DesignIcons.svg(n) : "");
  const U = window.CsmUsage;
  const H = 36e5, DAY = 24 * H;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const pad = (n) => String(n).padStart(2, "0");

  // ---------- words ----------
  const RANGES = {
    day: { pick: "last 24 hours", before: "the 24 hours before", unit: "24 hours", by: "Every 3 hours", last: "Last 24 hours", span: DAY, slot: 3 * H },
    week: { pick: "last 7 days", before: "the 7 days before", unit: "7 days", by: "By day", last: "Last 7 days", span: 7 * DAY, slot: DAY },
    month: { pick: "last 30 days", before: "the 30 days before", unit: "30 days", by: "By day", last: "Last 30 days", span: 30 * DAY, slot: DAY },
  };
  // Durations from ms, rounded once: "45s", "12m", "3h 34m" (a figure); "45s", "12m 05s", "3h 34m" (exact).
  const hm = (ms) => { const m = Math.round(ms / 6e4); return `${Math.floor(m / 60)}h ${pad(m % 60)}m`; };
  const span = (ms) => { const s = Math.round((ms || 0) / 1000); return s < 60 ? `${s}s` : s < 3600 && Math.round(s / 60) < 60 ? `${Math.round(s / 60)}m` : hm(ms); };
  const exact = (ms) => { const s = Math.round((ms || 0) / 1000); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${pad(s % 60)}s` : hm(ms); };
  // Tokens: "820", "4.2K", "52K", "3.1M", "214M", "1.5B". One that rounds up to 1000 of its unit
  // (999,999) is 1.0 of the next one, never "1000K".
  const tok = (n) => {
    n = Math.round(n || 0);
    if (n < 1e3) return String(n);
    const [d, u, fine] = n < 1e6 ? [1e3, "K", 1e4] : n < 1e9 ? [1e6, "M", 1e8] : [1e9, "B", Infinity];
    const s = (n / d).toFixed(n < fine ? 1 : 0);
    return Number(s) >= 1000 && u !== "B" ? `${(n / d / 1e3).toFixed(1)}${u === "K" ? "M" : "B"}` : `${s}${u}`;
  };
  const times = (n) => `${n} ${n === 1 ? "time" : "times"}`;
  const short = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const dayWords = (t) => new Date(t).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const hourWords = (h) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
  const hr3 = (t) => { const h = new Date(t).getHours(); return `${h % 12 || 12}${h < 12 ? "a" : "p"}`; };
  // A figure with small units: "1h 04m" draws its h and m small, as "0.8M" and "50%" do.
  const fig = (t) => t.replace(/(\d)([a-zA-Z%]+)/g, "$1<small>$2</small>");
  const FILLING = "Filling in from your transcripts…";
  // "a", "a or b", "a, b or c".
  const orList = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} or ${a.at(-1)}`);

  // Models by family name, never by rank; any other model gray.
  const FAMILIES = [["Opus", "--m-opus"], ["Sonnet", "--m-sonnet"], ["Haiku", "--m-haiku"], ["Fable", "--m-fable"], ["Other", "--m-other"]];
  const famOf = (id) => { const s = String(id).toLowerCase(), k = FAMILIES.findIndex(([n]) => s.includes(n.toLowerCase())); return k < 0 ? 4 : k; };
  // A dated ID's date isn't part of its name: claude-haiku-4-5-20251001 is Haiku 4.5.
  const modelName = (id) => { const m = /^claude-([a-z]+)-(\d{1,2}(?:-\d{1,2}(?!\d))*)/.exec(id || ""); return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2].replace(/-/g, ".")}` : "Other model"; };
  const all4 = (t) => (t ? t[0] + t[1] + t[2] + t[3] : 0);

  // ---------- the view's frame, made the first time it opens ----------
  let range = "week";
  try { const r = localStorage.getItem("csm-insights-range"); if (RANGES[r]) range = r; } catch {}
  // A panel: its title with a quiet word, a legend or a scale beside it, then its body. `w` is its
  // share of the row. A chart that fills its row's height sits in an .in-fit.
  const box = (w, title, body, side = "") => `<div class="box w${w}${body.includes("in-fit") ? " fit" : ""}"><div class="bh"><h3>${title}</h3>${side}</div>${body}</div>`;
  function frame() {
    ROOT.innerHTML = `<h2 class="group-head">${ICON("chart")}<span>Insights</span><span class="hint pick">· <span class="pick-box"><span class="pick-text">${RANGES[range].pick}</span>${ICON("chev")}<select id="in-range" aria-label="Which days Insights shows">${
      Object.entries(RANGES).map(([k, r]) => `<option value="${k}"${k === range ? " selected" : ""}>${r.pick}</option>`).join("")}</select></span></span></h2>
<div class="in-main">
  <div class="in-top"><section class="tiles" id="in-tiles"></section><p class="basis" id="in-basis"></p></div>
  <div class="in-rows">
    <div class="in-row">
      ${box(12, "Activity by hour", `<div id="in-heat"></div>`, `<div class="scale" id="in-scale"></div>`)}
    </div>
    <div class="in-row lead">
      ${box(8, "Needed you", `<div class="in-fit" id="in-needs"></div>`, `<span class="m" id="in-needsby"></span>`)}
      ${box(4, "Turn results", `<div id="in-ends"></div>`, `<span class="m" id="in-turns"></span>`)}
    </div>
    <div class="in-row">
      ${box(5, "Time by project", `<div id="in-projects"></div>`)}
      ${box(7, "Plan usage by week", `<div class="in-fit" id="in-plan"></div>`, `<div class="legend" id="in-pleg"></div>`)}
    </div>
    <div class="in-row">
      ${box(7, "Sessions at once", `<div class="in-fit" id="in-conc"></div>`, `<span class="m">Most in each hour of the day</span>`)}
      ${box(5, "Effort and settings", `<div id="in-effort"></div>`)}
    </div>
    <div class="in-row">
      ${box(5, "Tokens by model", `<div class="in-fit" id="in-tokdays"></div>`, `<div class="legend" id="in-mleg"></div>`)}
      ${box(3, "Tokens by kind", `<div id="in-tokkinds"></div>`)}
      ${box(4, "Top sessions by tokens", `<div id="in-topsess"></div>`)}
    </div>
    <div class="in-row">
      ${box(12, "Scheduled tasks", `<div class="list" id="in-tasks"></div>`, `<span class="m">The last 7 runs of each</span>`)}
    </div>
  </div>
  <div class="in-notes" id="in-notes"></div>
</div>
<div id="in-tip" role="tooltip"></div>`;
    $("range").addEventListener("change", (e) => {
      const sel = e.target;
      if (sel.value === range || !RANGES[sel.value]) return;
      range = sel.value;
      ROOT.querySelector(".pick-text").textContent = RANGES[range].pick;
      try { localStorage.setItem("csm-insights-range", range); } catch {}
      endEntrance(); // a change right after opening doesn't replay the entrance
      load("range");
    });
    // As Active's picker: a click doesn't draw the focus ring, the keyboard does.
    $("range").addEventListener("pointerdown", (e) => { e.target.dataset.clicked = ""; });
    $("range").addEventListener("focusout", (e) => { delete e.target.dataset.clicked; });
    // The tooltip: what's under the pointer, beside it, inside the window.
    const tip = $("tip");
    ROOT.addEventListener("mousemove", (e) => {
      const t = e.target.closest?.("[data-tip]");
      if (!t) { tip.style.display = "none"; return; }
      tip.textContent = t.dataset.tip; tip.style.display = "block";
      const w = tip.offsetWidth, h = tip.offsetHeight;
      tip.style.left = Math.max(4, Math.min(innerWidth - w - 8, e.clientX + 12)) + "px";
      tip.style.top = (e.clientY + 14 + h > innerHeight - 4 ? e.clientY - h - 10 : e.clientY + 14) + "px";
    });
    ROOT.addEventListener("mouseleave", () => { tip.style.display = "none"; });
    document.getElementById("content")?.addEventListener("scroll", () => { tip.style.display = "none"; }, { passive: true });
    // Pointing at a model in the legend leaves only its part of each bar.
    $("mleg").addEventListener("mouseover", (e) => { const m = e.target.closest("[data-m]"); const svg = $("tokdays").querySelector("svg"); if (m && svg) svg.dataset.hl = m.dataset.m; });
    $("mleg").addEventListener("mouseleave", () => { const svg = $("tokdays").querySelector("svg"); if (svg) delete svg.dataset.hl; });
  }
  const $ = (id) => document.getElementById("in-" + id);
  const css = (v) => getComputedStyle(ROOT).getPropertyValue(v).trim();

  // A value that changed fades in, on a range change only.
  let moving = false;
  function put(el, html) {
    if (el.innerHTML === html) return;
    el.innerHTML = html;
    if (moving) { el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); }
  }

  // ---------- the reply as the panels read it ----------
  function view(j) {
    const R = RANGES[j.range] ?? RANGES.week, since = j.since || 0;
    const tokOn = j.tokens?.on !== false, tokSince = j.tokens?.since || 0, filling = Boolean(j.tokens?.filling);
    // A slot or block is before counting began when it ends before `since` (tokens: before the first hour with tokens).
    const before = (start, len, kind) => { const from = kind === "out" ? (tokSince || Infinity) : since; return start + len <= from; };
    const slots = j.time.map((b, i) => ({ ...b, end: i + 1 < j.time.length ? j.time[i + 1].at : j.to }));
    return { j, R, since, tokOn, tokSince, filling, before, slots, key: j.range };
  }

  // ---------- the change from the block before, colored by what's better for you ----------
  // better: "less" or "more" when one way is better; omitted for neutral gray.
  function change(d, key, kind, better) {
    const b = d.j.blocks, a = b[key], now = a[7], was = a[6];
    const from = key === "out" ? d.tokSince : d.since;
    if (!was || !from || b.starts[6] < from) return null;
    const diff = now - was, up = diff > 0, pct = Math.round((Math.abs(diff) / was) * 100);
    const same = kind === "count" ? diff === 0 : pct === 0;
    if (same) return { dir: "same", tone: "", amount: "Same", long: `About the same as ${d.R.before}` };
    const tone = !better ? "" : (better === "more") === up ? " good" : " bad";
    // Ten times or more: "12×" reads better than "1100%".
    if (kind !== "count" && up && pct >= 1000) return { dir: "up", tone, amount: `${Math.round(now / was)}×`, long: `${Math.round(now / was)} times as much as ${d.R.before}` };
    const amount = kind === "count" ? String(Math.abs(diff)) : `${pct}%`;
    const word = kind === "count" ? (up ? "more" : "fewer") : up ? "more" : "less";
    return { dir: up ? "up" : "down", tone, amount, long: `${amount} ${word} than ${d.R.before}` };
  }

  // ---------- the figures ----------
  function drawTiles(d) {
    const f = d.j.figures, p = d.j.plan ?? {};
    const needsSub = f.needs ? `median wait <b>${exact(f.medianWaitMs)}</b>` : "Nothing waited on you";
    const waitFig = f.needs || f.waitMs ? span(f.waitMs) : "None";
    const waitSub = f.needs || f.waitMs ? `longest <b>${exact(f.longestWaitMs)}</b>` : "No waits in this range";
    const workSub = f.workMs ? `<b>${f.atOnce}</b> sessions at once` : "No sessions worked";
    // With Count tokens off there is no tokens figure; the line under the rows says so.
    const tokTile = d.tokOn && ["Output tokens", tok(f.out), d.filling ? FILLING : `<b>${tok(f.inp)}</b> input`, d.filling ? null : change(d, "out", "tokens"), d.filling ? null : ["out", "out", tok]];
    let planFig = "—", planSub = "No reading yet";
    if (typeof p.pct === "number" && p.resets) {
      const w = { pct: p.pct, resets: p.resets, samples: p.samples ?? [], refills: p.refills ?? [] }, pc = U ? U.pace(w, d.j.now) : { key: "", say: "" };
      // After a limit reset, the week's total: 100 for each reset plus the share in use.
      planFig = `${Math.floor(100 * w.refills.length + p.pct)}%`;
      const say = pc.say ? `<span class="${["hot", "limit", "fast"].includes(pc.key) ? "warn" : "ok"}">${esc(pc.say)}</span> · ` : "";
      planSub = `${say}resets ${esc(U ? U.resetWords(p.resets, false, d.j.now) : short(p.resets))}`;
    }
    // Each: its name, figure, words, change, and its trend as [the blocks' key, what counts as before, words].
    const T = [
      ["Needed you", String(f.needs), needsSub, change(d, "needs", "count", "less"), ["needs", "needs", times]],
      ["Waiting time", waitFig, waitSub, change(d, "waitMs", "time", "less"), ["waitMs", "work", (v) => (v ? span(v) : "None")]],
      ["Working time", f.workMs ? span(f.workMs) : "0m", workSub, change(d, "workMs", "time", "more"), ["workMs", "work", (v) => (v ? span(v) : "0m")]],
      tokTile,
      ["Plan used", planFig, planSub, null, null],
    ].filter(Boolean);
    const el = $("tiles"), shape = T.map((t) => t[0]).join("|");
    if (el.dataset.shape !== shape) {
      el.dataset.shape = shape;
      el.dataset.n = String(T.length);
      el.innerHTML = T.map(() => `<div class="tile"><div class="l"></div><div class="fr"><span class="figure"></span><span class="d"></span></div><div class="s"></div><div class="sp"></div></div>`).join("");
    }
    let sparks = 0;
    T.forEach(([l, v, s, c, trend], i) => {
      const t = el.children[i];
      t.querySelector(".l").textContent = l;
      put(t.querySelector(".figure"), fig(v));
      const dEl = t.querySelector(".d");
      dEl.className = `d${c ? ` ${c.dir}${c.tone}` : ""}`;
      put(dEl, c ? `${c.dir === "same" ? "" : ICON("arrowDown")}<span>${c.amount}</span>` : "");
      if (c) { dEl.dataset.tip = c.long; dEl.setAttribute("aria-label", c.long); dEl.setAttribute("role", "img"); }
      else { delete dEl.dataset.tip; dEl.removeAttribute("aria-label"); dEl.removeAttribute("role"); }
      put(t.querySelector(".s"), s);
      if (spark(t.querySelector(".sp"), l, trend, d)) sparks++;
    });
    const words = [];
    if (T.some((t) => t[3])) words.push(`Changes compare with ${d.R.before}.`);
    if (sparks) words.push(`Each small bar is ${d.R.unit}, the last one in white.`);
    if (d.since && d.since > d.j.from) words.push(`Counting began ${short(d.since)}.`);
    put($("basis"), words.join(" "));
  }

  // ---------- a figure's trend: one small bar per range of the same length that was counted ----------
  // The ranges before counting began aren't drawn, so a short history shows fewer bars, and under
  // three it shows none: one bar says nothing the figure doesn't.
  function spark(el, name, trend, d) {
    const b = d.j.blocks, len = d.R.span;
    const idx = !trend ? [] : b.starts.map((_, i) => i).filter((i) => !d.before(b.starts[i], len, trend[1]));
    if (idx.length < 3 || !sum(idx.map((i) => b[trend[0]][i]))) { el.innerHTML = ""; return false; }
    const [key, , words] = trend, vals = b[key], bw = 8, gap = 3, h = 24, max = Math.max(...idx.map((i) => vals[i])) || 1, w = idx.length * (bw + gap) - gap;
    const when = (i) => (i === 7 ? d.R.last : len === DAY ? short(b.starts[i]) : `${short(b.starts[i])} – ${short(b.starts[i] + len - 1)}`);
    let s = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(`${name} over the last ${idx.length} ranges of ${d.R.unit}`)}">`;
    idx.forEach((i, k) => {
      const bh = vals[i] ? Math.max(2, Math.round(h * (vals[i] / max))) : 1, x = k * (bw + gap);
      s += `<g class="col"><rect class="in-bar${i === 7 ? " now" : ""}" x="${x}" y="${h - bh}" width="${bw}" height="${bh}" rx="2"/><rect x="${x - gap / 2}" y="0" width="${bw + gap}" height="${h}" fill="transparent" data-tip="${esc(`${when(i)}\n${name}: ${words(vals[i])}`)}"/></g>`;
    });
    el.innerHTML = s + "</svg>";
    return true;
  }

  // ---------- bars: one series, neutral, the last one white; a slot before counting began is drawn empty ----------
  // labels: one per bar or "" (edge: the first starts at the bars and the last ends at the edge).
  // The chart takes its container's size: an .in-fit is as tall as its row.
  function bars(el, vals, { fmt, tip, labels, empty = () => false, edge = false, tone = "" }) {
    const w = Math.floor(el.clientWidth), h = Math.max(120, Math.floor(el.clientHeight)), n = vals.length, max = Math.max(...vals) || 1, step = (w - 30) / n, bw = Math.round(Math.min(34, Math.max(2, step * 0.64)));
    let s = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><line class="in-grid" x1="30" x2="${w}" y1="${h - 18}" y2="${h - 18}"/>`;
    let said = "";
    for (const t of [0.5, 1]) { const y = Math.round(h - 18 - (h - 36) * t) + 0.5, words = String(fmt(max * t)); s += `<line class="in-grid" x1="30" x2="${w}" y1="${y}" y2="${y}" opacity=".5"/>${words !== said ? `<text x="0" y="${y + 3}">${words}</text>` : ""}`; said = words; }
    vals.forEach((v, i) => {
      const bh = Math.round((h - 36) * (v / max)), x = Math.round(30 + i * step + (step - bw) / 2), y = h - 18 - bh, now = i === n - 1, none = empty(i);
      s += `<g class="col"><rect class="band" x="${30 + i * step}" y="0" width="${step}" height="${h - 18}" rx="3"/>`;
      if (none) s += `<line class="nobar" x1="${x}" x2="${x + bw}" y1="${h - 21}" y2="${h - 21}"/>`;
      else s += `<rect class="in-bar${tone}${now ? " now" : ""}" x="${x}" y="${y}" width="${bw}" height="${Math.max(bh, 0)}" rx="${Math.min(4, bw / 2)}"/>`;
      s += `<rect x="${30 + i * step}" y="0" width="${step}" height="${h}" fill="transparent" data-tip="${esc(none ? `${tip(i).split("\n")[0]}\nBefore counting began` : tip(i))}"/></g>`;
      if (!labels[i]) return;
      const lx = !edge ? x + bw / 2 : now ? w - 1 : i === 0 ? x : x + bw / 2, anchor = !edge ? "middle" : now ? "end" : i === 0 ? "start" : "middle";
      s += `<text x="${lx}" y="${h - 4}" text-anchor="${anchor}"${now ? ' class="now"' : ""}>${esc(labels[i])}</text>`;
    });
    el.innerHTML = s + "</svg>";
  }

  // The window by time: its labels and tooltips. A week's or a month's first bar also holds the
  // window's first hours, before its day (src/insights.ts), so its tooltip starts at the window's start.
  function timeLabels(d) {
    const sl = d.slots, n = sl.length, from = d.j.from;
    const first = (b) => `${dayWords(from)}, ${hourWords(new Date(from).getHours())} – ${dayWords(b.at)}`;
    return {
      labels: sl.map((b, i) => (d.key === "day" ? hr3(b.at) : d.key === "week" ? new Date(b.at).toLocaleDateString("en-US", { weekday: "short" }) : i === 0 || i === Math.floor(n / 2) || i === n - 1 ? short(b.at) : "")),
      tips: sl.map((b, i) => (d.key === "day" ? `${hr3(b.at)}–${hr3(b.at + 3 * H)}` : i === 0 && from < b.at ? first(b) : dayWords(b.at))),
    };
  }

  // ---------- needed you, over the window's time ----------
  function drawNeeds(d) {
    const el = $("needs"), sl = d.slots, L = timeLabels(d);
    put($("needsby"), d.R.by);
    // Amber: what needed you, as on the cards.
    bars(el, sl.map((b) => b.needs), { fmt: (v) => Math.round(v), labels: L.labels, edge: d.key === "month", tone: " need",
      empty: (i) => d.before(sl[i].at, sl[i].end - sl[i].at),
      tip: (i) => `${L.tips[i]}\nNeeded you ${times(sl[i].needs)}${sl[i].needs ? `\nWaited ${span(sl[i].waitMs)} in all` : ""}` });
  }

  // ---------- tokens by model, over the window's time: stacked, 2 px gaps ----------
  function famRows(byModel) { const out = FAMILIES.map(() => 0); for (const [id, v] of Object.entries(byModel || {})) out[famOf(id)] += all4(v); return out; }
  function drawTok(d) {
    const el = $("tokdays"), leg = $("mleg");
    const seen = new Set(d.j.models.map((m) => famOf(m.model)));
    put(leg, FAMILIES.map(([n, v], k) => (seen.has(k) ? `<span data-m="${k}"><i style="background: var(${v})"></i>${n}</span>` : "")).join(""));
    const rows = d.slots.map((b) => famRows(b.tok)), tot = rows.map(sum), L = timeLabels(d);
    const w = Math.floor(el.clientWidth), h = Math.max(120, Math.floor(el.clientHeight)), n = rows.length, max = Math.max(...tot) || 1, step = (w - 30) / n, bw = Math.round(Math.min(30, Math.max(2, step * 0.64)));
    let s = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><line class="in-grid" x1="30" x2="${w}" y1="${h - 18}" y2="${h - 18}"/>`;
    for (const q of [0.5, 1]) { const yy = Math.round(h - 18 - (h - 36) * q) + 0.5; s += `<line class="in-grid" x1="30" x2="${w}" y1="${yy}" y2="${yy}" opacity=".5"/><text x="0" y="${yy + 3}">${tok(max * q)}</text>`; }
    rows.forEach((r, i) => {
      let yb = h - 18; const x = Math.round(30 + i * step + (step - bw) / 2), top = r.findLastIndex((z) => z > 0), sl = d.slots[i];
      const none = d.before(sl.at, sl.end - sl.at, "out");
      s += `<g class="col"><rect class="band" x="${30 + i * step}" y="0" width="${step}" height="${h - 18}" rx="3"/><g class="in-bar">`;
      if (none) s += `<line class="nobar" x1="${x}" x2="${x + bw}" y1="${h - 21}" y2="${h - 21}"/>`;
      else r.forEach((v, k) => { if (!(v > 0)) return; const bh = (h - 36) * (v / max); yb -= bh; s += `<rect class="seg m${k}" x="${x}" y="${(yb + 1).toFixed(1)}" width="${bw}" height="${Math.max(bh - 2, 1).toFixed(1)}" rx="${k === top ? Math.min(4, bw / 2) : 1}" fill="var(${FAMILIES[k][1]})"/>`; });
      const words = none ? "Before counting began" : `${tok(tot[i])} in all${r.map((v, k) => (v > 0 ? `\n${FAMILIES[k][0]} ${tok(v)}` : "")).join("")}`;
      s += `</g><rect x="${30 + i * step}" y="0" width="${step}" height="${h}" fill="transparent" data-tip="${esc(`${L.tips[i]}\n${words}`)}"/></g>`;
      const edge = d.key === "month", lastBar = i === n - 1;
      if (L.labels[i]) s += `<text x="${edge && lastBar ? w - 1 : edge && i === 0 ? x : x + bw / 2}" y="${h - 4}" text-anchor="${edge && lastBar ? "end" : edge && i === 0 ? "start" : "middle"}">${esc(L.labels[i])}</text>`;
    });
    el.innerHTML = s + "</svg>";
  }

  // ---------- sessions at once: a line by hour ----------
  function drawConc(d) {
    const v = d.j.conc, el = $("conc");
    const w = Math.floor(el.clientWidth), h = Math.max(120, Math.floor(el.clientHeight)), max = Math.max(4, ...v), x = (i) => 30 + i * ((w - 40) / 23), y = (n) => h - 18 - (h - 36) * (n / max);
    let s = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><line class="in-grid" x1="30" x2="${w}" y1="${h - 18}" y2="${h - 18}"/>`;
    for (const t of [Math.round(max / 2), max]) s += `<line class="in-grid" x1="30" x2="${w}" y1="${y(t)}" y2="${y(t)}" opacity=".5"/><text x="8" y="${y(t) + 3}">${t}</text>`;
    s += `<path class="draw" pathLength="1" d="${v.map((n, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(n).toFixed(1)}`).join("")}" fill="none" stroke="var(--viz-fill)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    const peak = v.indexOf(Math.max(...v)), px = x(peak), anchor = px < 60 ? "start" : px > w - 60 ? "end" : "middle";
    s += `<circle class="peak" cx="${px}" cy="${y(v[peak])}" r="4"/><text class="now" x="${px}" y="${y(v[peak]) - 9}" text-anchor="${anchor}">${v[peak]} at ${hourWords(peak)}</text>`;
    const sw = (w - 40) / 23;
    v.forEach((n, i) => {
      s += `<g class="col"><line class="xl" x1="${x(i)}" x2="${x(i)}" y1="${y(max)}" y2="${h - 18}"/><circle class="hd" cx="${x(i)}" cy="${y(n)}" r="3.5"/><rect x="${Math.max(0, x(i) - sw / 2)}" y="0" width="${Math.min(sw, w - Math.max(0, x(i) - sw / 2))}" height="${h}" fill="transparent" data-tip="${hourWords(i)}\n${n} working at most"/></g>`;
      if (i % 6 === 0) s += `<text x="${x(i)}" y="${h - 4}" text-anchor="middle">${hourWords(i)}</text>`;
    });
    el.innerHTML = s + "</svg>";
  }

  // ---------- the plan: this week against the weeks before it (the same in every range) ----------
  function drawPlan(d) {
    const p = d.j.plan ?? {}, el = $("plan"), leg = $("pleg"), weeks = p.weeks ?? [];
    put(leg, `<span><i class="this"></i>This week</span>${weeks.length ? `<span><i class="past"></i>${weeks.length === 1 ? "The week before" : `The ${weeks.length} before`}</span>` : ""}<span><i class="dash"></i>Even pace</span>`);
    const now = d.j.now, start = p.resets - 7 * DAY, refills = p.refills ?? [];
    // The week's readings as totals: each share within its allowance plus 100 for each limit
    // reset before it, the same scale as the weeks before (planWeeks). A reset before 100 steps up.
    const before = (t) => refills.filter((r) => r.at <= t).length;
    const samples = (p.samples ?? []).flatMap(([t, q]) => { const k = before(t), r = refills.find((x) => x.at === t); return r ? [[t, 100 * (k - 1) + r.before], [t, 100 * k + q]] : [[t, 100 * k + q]]; });
    const total = 100 * refills.length + p.pct;
    // The scale grows past 100 when a week passes it (and to this week's ceiling after a reset),
    // with a grid line for each 100.
    const top = 100 * Math.max(1, Math.ceil(Math.max(total, ...weeks.flat()) / 100), refills.length ? refills.length + 1 : 1);
    const w = Math.floor(el.clientWidth), h = Math.max(120, Math.floor(el.clientHeight)), x = (i) => 30 + i * ((w - 40) / 7), xt = (t) => x((t - start) / DAY), y = (v) => h - 18 - (h - 36) * (v / top);
    const days = Math.max(0, Math.min(7, Math.floor((now - start) / DAY)));
    const at = (t) => { let v = 0; for (const [ts, q] of samples) if (ts <= t) v = q; return v; };
    const thisWeek = Array.from({ length: days + 1 }, (_, i) => at(start + i * DAY)); // at each day's start, up to today's
    const line = [[start, 0], ...samples.filter(([t]) => t > start && t <= now), [Math.min(now, p.resets), total]];
    const labels = Array.from({ length: 7 }, (_, i) => new Date(start + i * DAY).toLocaleDateString("en-US", { weekday: "short" })).concat("Reset");
    let s = `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><line class="in-grid" x1="30" x2="${w}" y1="${y(0)}" y2="${y(0)}"/>`;
    for (const t of top === 100 ? [50, 100] : Array.from({ length: top / 100 }, (_, i) => 100 * (i + 1))) s += `<line class="in-grid" x1="30" x2="${w}" y1="${y(t)}" y2="${y(t)}" opacity=".5"/><text x="0" y="${y(t) + 3}">${t}%</text>`;
    // The even pace of each allowance: from its start at its floor to the week's reset at its top,
    // the ones that ended up to their reset.
    if (!refills.length) s += `<path d="M${x(0)},${y(0)} L${x(7)},${y(100)}" class="pace" fill="none"/>`;
    else {
      const from = [start, ...refills.map((r) => r.at)];
      s += `<path d="${from.map((f, k) => { const to = k < refills.length ? refills[k].at : p.resets, v = 100 * k + ((to - f) / (p.resets - f)) * 100; return `M${xt(f).toFixed(1)},${y(100 * k).toFixed(1)} L${xt(to).toFixed(1)},${y(v).toFixed(1)}`; }).join(" ")}" class="pace" fill="none"/>`;
    }
    const path = (v) => v.map((q, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(q).toFixed(1)}`).join("");
    for (const v of weeks) s += `<path class="draw past" pathLength="1" d="${path(v)}" fill="none"/>`;
    const last = line.at(-1);
    s += `<path class="draw this" pathLength="1" d="${line.map(([t, q], i) => `${i ? "L" : "M"}${xt(t).toFixed(1)},${y(q).toFixed(1)}`).join("")}" fill="none"/>`;
    const lx = xt(last[0]), right = lx > w - 40;
    s += `<circle class="peak" cx="${lx}" cy="${y(last[1])}" r="4"/><text class="now" x="${right ? lx - 8 : lx + 8}" y="${y(last[1]) + 3}" text-anchor="${right ? "end" : "start"}">${Math.floor(last[1])}%</text>`;
    const st = (w - 40) / 7;
    labels.forEach((name, i) => {
      s += `<text x="${i === 7 ? w - 1 : x(i)}" y="${h - 4}" text-anchor="${i === 7 ? "end" : "middle"}">${name}</text>`;
      const mine = thisWeek[i];
      const tipWords = `${i === 7 ? "At the reset" : `${name}, at the day's start`}\nThis week ${mine == null ? "not there yet" : `${Math.floor(mine)}%`}${weeks.length ? `\nBefore: ${weeks.map((v) => `${v[i]}%`).join(", ")}` : ""}`;
      s += `<g class="col"><line class="xl" x1="${x(i)}" x2="${x(i)}" y1="${y(top)}" y2="${y(0)}"/>${weeks.map((v) => `<circle class="hd past" cx="${x(i)}" cy="${y(v[i])}" r="3"/>`).join("")}${mine != null ? `<circle class="hd" cx="${x(i)}" cy="${y(mine)}" r="4"/>` : ""}`;
      s += `<rect x="${Math.max(0, x(i) - st / 2)}" y="0" width="${Math.min(st, w - Math.max(0, x(i) - st / 2))}" height="${h - 18}" fill="transparent" data-tip="${esc(tipWords)}"/></g>`;
    });
    el.innerHTML = s + "</svg>";
  }

  // ---------- a band and its rows: the same parts in every range, so each one moves to its new size ----------
  // parts: [name, value, color, words, icon, class]; the band's parts keep their element.
  function band(el, parts, { fmt, extra = [] }) {
    const all = sum(parts.map((p) => p[1]));
    if (!all) return; // its panel is left out
    const shape = `${parts.length}/${extra.length}`;
    if (el.dataset.shape !== shape || !el.querySelector(".stack")) {
      el.dataset.shape = shape;
      el.innerHTML = `<div class="stack">${parts.map(() => "<span></span>").join("")}</div><div class="kv main"></div>${extra.length ? `<div class="kv more"></div>` : ""}`;
    }
    const spans = el.querySelector(".stack").children;
    // Sizes in thousandths, so a moment's change in a live count doesn't move them.
    parts.forEach(([n, v, c, words], i) => { spans[i].style.flexGrow = Math.round((v / all) * 1000); spans[i].style.background = c; spans[i].dataset.tip = words ?? `${n}: ${fmt(v, all)}`; });
    // Each name with its value is one piece, so a wide panel sets them in columns.
    put(el.querySelector(".kv.main"), parts.map(([n, v, c, , icon, cls]) => `<span class="kp"><span class="k${icon ? ` ic ${cls ?? ""}` : ""}">${icon ? ICON(icon) : `<span class="sw fill" style="background: ${c}"></span>`}<span>${esc(n)}</span></span><span class="v">${fmt(v, all)}</span></span>`).join(""));
    if (extra.length) put(el.querySelector(".kv.more"), extra.map(([k, v]) => `<span class="kp"><span class="k">${k}</span><span class="v">${v}</span></span>`).join(""));
  }
  const pctOf = (v, all) => `${all ? Math.round((v / all) * 100) : 0}%`;

  function drawEnds(d) {
    const t = d.j.turns, all = t.done + t.asks + t.error + t.stopped;
    put($("turns"), all ? `${all.toLocaleString("en-US")} ${all === 1 ? "turn" : "turns"}` : "");
    const E = [["Done", t.done, "--color-success", "check", "ok"], ["Asked you", t.asks, "--color-needs", "question", "warn"], ["Error", t.error, "--color-error", "alert", "bad"], ["You stopped it", t.stopped, "--viz-fill", "pause", ""]];
    band($("ends"), E.map(([n, v, c, ic, cls]) => [n, v, `var(${c})`, `${n}: ${v.toLocaleString("en-US")} (${pctOf(v, all)})`, ic, cls]), { fmt: pctOf,
      extra: [["API errors: server overloaded", t.apiOverloaded], ["API errors: usage limit", t.apiLimit], ["Answered from the card", t.fromCard]] });
  }
  function drawKinds(d) {
    const el = $("tokkinds"), f = d.j.figures;
    const fresh = f.out + f.inp + f.cacheWrite;
    const models = d.j.models.filter((m) => all4(m.tok) > 0);
    band(el, [["Output", f.out, "#FFFFFFE6"], ["Input", f.inp, "#FFFFFFA6"], ["Written to cache", f.cacheWrite, "#FFFFFF66"]], { fmt: (v) => tok(v),
      extra: [[`Read from cache${fresh ? ` <span class="m">· ${Math.round(f.cacheRead / fresh)}× the new tokens</span>` : ""}`, tok(f.cacheRead)],
        ...models.map((m) => [`<span class="sw fill" style="background: var(${FAMILIES[famOf(m.model)][1]})"></span>${esc(modelName(m.model))}${m.workMs ? ` <span class="m">· ${span(m.workMs)} working</span>` : ""}`, tok(all4(m.tok))])] });
    if (d.filling) el.querySelector(".kv.more")?.insertAdjacentHTML("beforeend", `<span class="kp"><span class="k m">${FILLING}</span></span>`);
  }
  function drawEffort(d) {
    const e = d.j.effort, st = d.j.settings, work = d.j.figures.workMs;
    const names = [["low", "Low", "#FFFFFF2E"], ["medium", "Medium", "#FFFFFF4D"], ["high", "High", "#FFFFFF80"], ["xhigh", "Extra", "#FFFFFFB3"], ["max", "Max", "#FFFFFFE6"], ["none", "Unknown", "var(--m-other)"]];
    band($("effort"), names.map(([k, n, c]) => [n, e[k] || 0, c, `${n} effort: ${pctOf(e[k] || 0, sum(names.map(([kk]) => e[kk] || 0)))} of working time`]), { fmt: pctOf,
      extra: [["Ran in fast mode", pctOf(st.fastMs, work)], ["Ultracode", pctOf(st.ultracodeMs, work)], ["With an advisor", pctOf(st.advisorMs, work)]] });
  }
  function drawProjects(d) {
    const el = $("projects"), list = d.j.projects.filter((p) => p.workMs > 0), max = Math.max(1, ...list.map((p) => p.workMs));
    const names = list.map((p) => p.name);
    if ([...el.children].map((r) => r.dataset.name).join("\n") !== names.join("\n")) el.innerHTML = names.map((n) => `<div class="hb" data-name="${esc(n)}"><span class="n">${esc(n)}</span><span class="t"><b></b></span><span class="v"></span></div>`).join("");
    [...el.querySelectorAll(".hb")].forEach((row, i) => { row.querySelector("b").style.width = `${Math.round((list[i].workMs / max) * 100)}%`; put(row.querySelector(".v"), span(list[i].workMs)); row.dataset.tip = `${list[i].name}: ${span(list[i].workMs)} working`; });
  }
  // The sessions differ by range: one in both keeps its row and its bar moves; a new one fades in.
  function drawTop(d) {
    const el = $("topsess"), list = d.j.top.filter((x) => x.tokens > 0), max = Math.max(1, ...list.map((x) => x.tokens));
    const had = new Map([...el.querySelectorAll(".tb")].map((r) => [r.dataset.sid, r.querySelector(".t b").style.width]));
    el.innerHTML = list.map((x) => {
      const title = x.title || "Untitled session", m = modelName(x.model);
      return `<div class="tb${moving && !had.has(x.sid) ? " fresh" : ""}" data-sid="${esc(x.sid)}" data-tip="${esc(`${title}\n${m} · ${tok(x.tokens)} tokens`)}"><div class="tl"><span class="n">${esc(title)}</span><span class="m">${esc(m)}</span><span class="v">${tok(x.tokens)}</span></div><span class="t"><b style="width:${had.get(x.sid) ?? `${Math.round((x.tokens / max) * 100)}%`}; background: var(${FAMILIES[famOf(x.model)][1]})"></b></span></div>`;
    }).join("");
    if (!moving) return;
    void el.offsetWidth; // from the old widths to the new
    [...el.children].forEach((r, i) => { r.querySelector(".t b").style.width = `${Math.round((list[i].tokens / max) * 100)}%`; });
  }

  // ---------- activity by hour: a heatmap in one neutral, five steps; its cells stay and change ----------
  const HEAT = ["#FFFFFF24", "#FFFFFF3D", "#FFFFFF57", "#FFFFFF75", "#FFFFFF94"]; // 14% to 58%: the first reads apart from an empty hour, the last stays below the figures
  const ROWS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  function drawHeat(d) {
    const el = $("heat"), heat = d.j.heat, max = Math.max(1, ...heat.flat());
    if (!el.children.length) {
      let s = `<div class="heat"><span></span>${Array.from({ length: 24 }, (_, i) => `<span class="hh">${i % 3 === 0 ? `${i % 12 || 12}${i < 12 ? "a" : "p"}` : ""}</span>`).join("")}`;
      ROWS.forEach((day, r) => { s += `<span class="dd">${day}</span>`; for (let h = 0; h < 24; h++) s += `<i data-r="${r}" data-h="${h}"></i>`; });
      el.innerHTML = s + "</div>";
      $("scale").innerHTML = `<span>Less</span><i style="background: var(--viz-track)"></i>${HEAT.map((c) => `<i style="background: ${c}"></i>`).join("")}<span>More</span>`;
    }
    for (const c of el.querySelectorAll(".heat i")) {
      const r = +c.dataset.r, h = +c.dataset.h, ms = heat[r][h], v = ms / max;
      const step = !ms ? 0 : 1 + Math.min(4, Math.floor(v * 5)); // 0 empty, 1 to 5 busier
      c.style.background = step ? HEAT[step - 1] : "var(--viz-track)";
      c.style.setProperty("--c", (5 - step) * 70 + ((r * 24 + h) * 37) % 50); // the entrance: the busiest first, a little apart within a step
      c.dataset.tip = `${ROWS[r]} ${hourWords(h)}\n${ms ? `${span(ms)} working` : "Nothing working"}`;
    }
  }

  // ---------- scheduled tasks: the last 7 runs of each (the same in every range) ----------
  function drawTasks(d) {
    const list = d.j.tasks;
    put($("tasks"), list.map((t) => {
      const streak = t.missed ? (t.missed === 1 ? "missed the last run" : `missed the last ${t.missed}`) : t.streak ? `${t.streak} in a row` : "";
      return `<div class="li task"><span class="n">${esc(t.name)}${t.every ? ` <span class="m">· ${esc(t.every)}</span>` : ""}</span><span class="runs">${t.runs.map((r) => `<i class="${r.ok ? "" : "miss"}" data-tip="${esc(`${dayWords(r.at)}: ${r.ok ? "ran" : "didn't run"}`)}"></i>`).join("")}</span><span class="m streak${t.missed ? " bad" : ""}">${streak}</span><span class="v">${t.avgMs ? exact(t.avgMs) : ""}</span></div>`;
    }).join(""));
  }

  // ---------- what each panel has to show, and the line for what's missing ----------
  const PANELS = { needs: "Needed you", ends: "Turn results", heat: "Activity by hour", projects: "Time by project", conc: "Sessions at once", effort: "Effort and settings" };
  function shown(d) {
    const j = d.j, f = j.figures, t = j.turns, p = j.plan ?? {};
    return {
      needs: sum(d.slots.map((b) => b.needs)) > 0,
      ends: t.done + t.asks + t.error + t.stopped > 0,
      heat: j.heat.some((row) => row.some((v) => v > 0)),
      projects: j.projects.some((x) => x.workMs > 0),
      conc: Math.max(...j.conc) > 0,
      effort: sum(Object.values(j.effort)) > 0,
      plan: typeof p.pct === "number" && Boolean(p.resets),
      tokdays: d.tokOn && d.slots.some((b) => sum(famRows(b.tok)) > 0),
      tokkinds: d.tokOn && f.out + f.inp + f.cacheWrite + f.cacheRead > 0,
      topsess: d.tokOn && j.top.some((x) => x.tokens > 0),
      tasks: j.tasks.length > 0,
    };
  }
  function drawNotes(d, has) {
    const none = Object.keys(PANELS).filter((k) => !has[k]), lines = [];
    const nothing = none.length === Object.keys(PANELS).length; // a brand-new install, or a range with no session
    if (nothing) lines.push(`<b>Nothing to show yet.</b> Insights fills in as your sessions work.`);
    else if (none.length) lines.push(`Nothing in the ${d.R.pick} for ${orList(none.map((k) => PANELS[k]))}.`);
    const anyTok = has.tokdays || has.tokkinds || has.topsess;
    if (!d.tokOn) lines.push(`Count tokens is off. Turn it on in Settings to see output tokens, tokens by model and by kind, and the sessions that used the most.`);
    else if (!anyTok && !d.filling) lines.push(`No tokens counted in the ${d.R.pick}.`); // while they fill in, the tokens figure says so
    if (!has.plan) lines.push(`No plan reading yet. The status line or the plugin saves one as you work.`);
    if (!has.tasks) lines.push(`No scheduled tasks.`);
    const el = $("notes");
    // With no panel at all, the lines are the view: they get a panel of their own.
    el.classList.toggle("solo", !Object.values(has).some(Boolean));
    put(el, lines.map((l) => `<p>${l}</p>`).join(""));
  }

  // ---------- one reply on screen ----------
  // how: "enter" (the first time, before the entrance), "range" (what stays moves, the charts
  // with time on their axis grow again), "values" (a refresh: new values, nothing moves),
  // "size" (a resize: everything at once).
  let last = null, lastKey = "";
  function draw(j, how) {
    const d = view(j);
    moving = how === "range";
    ROOT.classList.toggle("instant", !moving);
    // First which panels there are, so each row's panels have their room; then the lists, which
    // set each row's height; then the charts, which fill it.
    const has = shown(d), was = {};
    for (const [id, on] of Object.entries(has)) { const b = $(id).closest(".box"); was[id] = !b.hidden; b.hidden = !on; }
    drawTiles(d); drawNotes(d, has);
    if (has.heat) drawHeat(d);
    if (has.ends) drawEnds(d);
    if (has.tokkinds) drawKinds(d);
    if (has.effort) drawEffort(d);
    if (has.projects) drawProjects(d);
    if (has.topsess) drawTop(d);
    if (has.tasks) drawTasks(d);
    if (has.needs) drawNeeds(d);
    if (has.tokdays) drawTok(d);
    if (has.conc) drawConc(d);
    if (has.plan) drawPlan(d);
    // A range change: the charts with time on their axis grow again, and a panel that wasn't there fades in.
    if (moving) for (const b of [$("tiles"), ...["needs", "tokdays", "conc"].filter((id) => has[id]).map((id) => $(id).closest(".box"))]) {
      b.classList.remove("regrow"); void b.offsetWidth; b.classList.add("regrow");
      if (still.matches) for (const el of b.querySelectorAll("svg")) fadeIn(el, 160);
      clearTimeout(b.regrowT); b.regrowT = setTimeout(() => b.classList.remove("regrow"), 500);
    }
    if (moving) for (const [id, on] of Object.entries(has)) if (on && !was[id]) { const b = $(id).closest(".box"); b.classList.remove("fresh"); void b.offsetWidth; b.classList.add("fresh"); if (still.matches) fadeIn(b, 160); }
    moving = false;
    if (how !== "range") requestAnimationFrame(() => requestAnimationFrame(() => ROOT.classList.remove("instant")));
    ROOT.dataset.range = j.range;
  }
  // What a reply shows, without the clock: a refresh that changes nothing draws nothing.
  const keyOf = (j) => JSON.stringify({ ...j, now: 0, from: 0, to: 0, blocks: { ...j.blocks, starts: [] } }); // the blocks' starts move with the clock too

  let seq = 0, timer = 0, isOpen = false, drawnW = 0;
  async function load(how) {
    const my = ++seq, want = range;
    if (how !== "values") ROOT.dataset.settled = "false";
    let j = null;
    try { const r = await fetch(`/api/insights?range=${want}`, { cache: "no-store" }); j = r.ok ? await r.json() : null; } catch {}
    if (my !== seq || !isOpen) return; // a later read won, or the view closed
    if (j && j.range === want) {
      const k = keyOf(j);
      if (how !== "values" || k !== lastKey) { drawnW = ROOT.clientWidth; draw(j, how); }
      last = j; lastKey = k;
      if (how === "enter") entrance();
    }
    if (!ROOT.classList.contains("entering")) ROOT.dataset.settled = "true";
    schedule();
  }
  // Every 60 s while open and shown; every 5 s while the tokens fill in.
  function schedule() {
    clearTimeout(timer);
    if (!isOpen || document.hidden) return;
    timer = setTimeout(() => load("values"), last?.tokens?.filling ? 5000 : 60000);
  }

  // Reduce Motion stops every animation (the design system's base), so there the entrance and a
  // range change fade in by a transition instead: only fades.
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  function fadeIn(el, ms) {
    el.style.transition = "none"; el.style.opacity = "0";
    void el.offsetWidth;
    el.style.transition = `opacity ${ms}ms ease-out`; el.style.opacity = "";
    clearTimeout(el.fadeT); el.fadeT = setTimeout(() => { el.style.transition = ""; }, ms + 60);
  }

  // ---------- the entrance: once, the first time the view opens per page load ----------
  let entered = false, enterT = 0;
  function entrance() {
    if (entered) return;
    entered = true;
    [...ROOT.querySelectorAll(".tile, .in-row > .box:not([hidden]), .in-notes")].forEach((el, i) => el.style.setProperty("--i", i));
    void ROOT.offsetWidth;
    ROOT.classList.add("entering");
    if (still.matches) fadeIn(ROOT.querySelector(".in-main"), 240);
    // Nothing to wait for when nothing animates (Reduce Motion's fade aside), as when motion is turned off.
    const moves = getComputedStyle(ROOT.querySelector(".tile")).animationName !== "none";
    enterT = setTimeout(endEntrance, still.matches ? 300 : moves ? 1400 : 0);
  }
  function endEntrance() {
    clearTimeout(enterT);
    if (!ROOT.classList.contains("entering")) return;
    ROOT.classList.remove("entering");
    if (last) ROOT.dataset.settled = "true";
  }

  // A resize draws again at once, from the reply on screen, when the width changed.
  if ("ResizeObserver" in window) new ResizeObserver(() => {
    if (!isOpen || !last || ROOT.clientWidth === drawnW || !ROOT.clientWidth) return;
    drawnW = ROOT.clientWidth;
    draw(last, "size");
  }).observe(ROOT);
  document.addEventListener("visibilitychange", () => { if (isOpen && !document.hidden) load("values"); else clearTimeout(timer); });

  window.CsmInsights = {
    open() {
      if (isOpen) return;
      isOpen = true;
      if (!ROOT.querySelector(".in-main")) frame();
      load(last ? "values" : "enter");
    },
    close() {
      isOpen = false;
      seq++; // a read still on its way is dropped
      clearTimeout(timer);
      endEntrance();
      const tip = $("tip");
      if (tip) tip.style.display = "none";
    },
  };
  // Opened before this file loaded (the app's csm.setView("insights") at startup): open now.
  if (!ROOT.hidden) window.CsmInsights.open();
})();
