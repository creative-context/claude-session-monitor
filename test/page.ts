// The page in WebKit (the engine of the app's window), on the demo's made-up data (with its edge
// cases): where a view or the count popover scrolls out of sight it fades into its surface, only
// at an end with more past it, clicks go through the fade to the card under it, and nothing
// spills sideways. A question's answers on its card: each button clicked and sent at once,
// the ones that open the session, ⌘↩, sent and picked up, refused, and not sent, with the
// card's height unchanged and nothing spilling. Dictating an answer on a card, with a stand-in
// for the app: the mic opens a composer anchored to it (below, or above in the last row,
// inside the window, following its card as the list scrolls), listening with the words and
// the level, stopped and editable, sending, sent, refused, each error, the moved-on note,
// Esc, Cancel and Close every time, Tab kept inside, the card under it unchanged, and one
// card at a time; no mic in a plain browser. A permission on its card: what it asks on one
// line in mono, Allow and Deny POSTing the decision, Allowing…, Allowed, Denied, not sent
// (needs you again), ⌘↩ opening the session, and a card with no plugin as before. The advisor:
// its chip after the model's tags, each tag's letters moved by the ink table and up by the
// screen pixels the height table says for the scale (1×, 2×, and 1× zoomed 1.25), and the
// order the tags give way in as a card narrows, in a wide, short 1568 × 324 window at 1× and 2×.
// The app's page key (window.__csmKey, put in every page the way the app does): a button's answer and
// Allow or Deny send it; a page without it, in a plain browser, only looks: its answers open
// the session and no permission shows Allow or Deny.
// Cloud sessions from the demo's made-up Claude app cache: their cards, foot, tooltip and opening.
// Insights: each range, the picker kept, a range change, hover on each chart and on a figure's
// small bars, the header's four views; the figures on the window from the left, the rows of panels
// with Activity by hour first, panels with nothing hidden and named in the notes; a brand-new
// install (a second server on an empty folder, port 4752), tokens off, filling in and a short
// history (the demo's replies changed in the test), 1000 px between the breakpoints, Reduce Motion.
// A card's plan bar: each step where it is, the step it's on taller, out of order, on an amber card.
// In each window size the page has a layout for,
// in a browser and inside the app (?embed). Opening a session is caught, never sent.
// Screenshots of each state go in the folder given.
//
//   bun test/page.ts [out folder]    (port 4751; Playwright from ../mac-app-design)
//
// Playwright comes from the design system's clone next to this folder, as its compare tool does.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEMO_PAGE_KEY, demoKeyHash, pluginFetch } from "./keys.ts";

const PW = join(import.meta.dir, "..", "..", "mac-app-design", "node_modules", "playwright", "index.mjs");
const { webkit } = await import(PW).catch(() => {
  console.error(`Playwright not found at ${PW}: clone creative-context/mac-app-design next to this folder and run bun install there.`);
  process.exit(2);
});
const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "csm-page-"));
mkdirSync(OUT, { recursive: true });

let fails = 0;
const ok = (cond: boolean, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) fails++; };

const PORT = 4751;
// An answer no mod takes counts as not sent after 1.5 s, not 20 s, and a session that got one
// asks again 1.5 s into its turn, not 8 s.
const demo = Bun.spawn(["bun", join(import.meta.dir, "demo.ts"), String(PORT), "--edge"], {
  // A permission decided while no mod holds its ask counts as not sent after 1.5 s, and the
  // demo's sessions run the tool 3 s after a click, so Allowed and Denied stay long enough to see.
  // The server checks the page key by its hash, the way the app gives it.
  stdout: "pipe", stderr: "ignore", env: { ...process.env, CSM_ANSWER_GIVE_UP_MS: "1500", CSM_DEMO_TURN_MS: "1500", CSM_PERMIT_GIVE_UP_MS: "1500", CSM_DEMO_PERMIT_MS: "3000", CSM_PAGE_KEY_SHA256: demoKeyHash(DEMO_PAGE_KEY) },
});
// The demo says where its folder is (its plugin.key is there), and its output is read to the end.
let demoDir = "";
void (async () => {
  let seen = "";
  for await (const chunk of demo.stdout as ReadableStream<Uint8Array>) {
    if (demoDir) continue;
    seen += new TextDecoder().decode(chunk);
    demoDir = seen.match(/Demo data in (\S+?)\. Open /)?.[1] ?? "";
  }
})().catch(() => {});
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 80 && !demoDir; i++) await Bun.sleep(100);
for (let i = 0; i < 80; i++) { try { if ((await fetch(base + "/api/state")).ok) break; } catch {} await Bun.sleep(100); }

const SIZES = [
  { name: "tall", width: 1280, height: 900 },
  { name: "short", width: 1280, height: 560 },
  { name: "narrow", width: 600, height: 900 },
  { name: "strip", width: 280, height: 800 },
];

// What a scroller's fades show, and whether it has more past each end.
const read = (sel: string) => (page: any) => page.evaluate((sel: string) => {
  const box = document.querySelector(sel) as HTMLElement;
  const up = box.querySelector(":scope > .scroll-fade.up") as HTMLElement, down = box.querySelector(":scope > .scroll-fade.down") as HTMLElement;
  const shown = (b: HTMLElement) => b.classList.contains("on") && getComputedStyle(b).opacity !== "0";
  const r = box.getBoundingClientRect(), ur = up.getBoundingClientRect(), dr = down.getBoundingClientRect();
  return {
    up: shown(up), down: shown(down),
    above: box.scrollTop > 1, below: box.scrollTop + box.clientHeight < box.scrollHeight - 1,
    // Each band sits on its edge of the visible box.
    upAt: Math.round(ur.top - r.top), downAt: Math.round(r.bottom - dr.bottom),
    // Near the end the band stays at the end of the content, and only the box's empty padding
    // shows below it: that much gap is fine, more would be a hard edge.
    gap: Math.max(0, parseFloat(getComputedStyle(box).paddingBottom) - (box.scrollHeight - box.clientHeight - box.scrollTop)),
    clicks: getComputedStyle(up).pointerEvents + "/" + getComputedStyle(down).pointerEvents,
    sideways: document.documentElement.scrollWidth > innerWidth + 1,
  };
}, sel);
const content = read("#content"), pop = read("#pop");
const settle = (page: any) => page.waitForTimeout(250); // the 120 ms fade

// The sessions the page asked to open (the server would open the Claude app): caught here.
const opened: string[] = [];
const catchOpens = (page: any) => page.route("**/api/open/**", (r: any) => {
  opened.push(decodeURIComponent(new URL(r.request().url()).pathname.split("/").pop()!));
  return r.fulfill({ status: 204 });
});
const opensFor = async (page: any, sid: string, act: () => Promise<unknown>) => {
  const n = opened.length;
  await act();
  for (let i = 0; i < 20 && opened.length === n; i++) await page.waitForTimeout(50);
  return opened.slice(n).includes(sid);
};

// The demo's sessions with answers, by title.
const SEND = "Release notes for 2.4"; // its mod is there: answers go from the card
const APP = "Fix the login redirect loop"; // its first answer is the app's (Commit)
const NOMOD = "Rename the image folders"; // no mod: its answers open the session
const LONG = "Migrate the billing exports to the new storage layout"; // 40-character answers
// The demo's sessions waiting on a permission, by title.
const PERMIT = "Upgrade the payments SDK"; // its plugin holds the ask: a short command
const LONGCMD = "Clean up the downloads folder"; // a very long command
const LONGPATH = "Add tests for the identity check step"; // a long path to write
const NOPERMIT = "Tag the release candidate"; // no plugin: the card as before
const permitOf = async (sid: string) => ((await (await fetch(`${base}/api/state`)).json()) as any).sessions.find((x: any) => x.sid === sid)?.permit;
// The ask's line under the wait: one line in mono, inside the card, the whole text in its tooltip;
// and the wait's line above it, one line too.
const askOf = (c: any) => c.evaluate((el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  const lines = [...el.querySelectorAll(":scope > .detail > .line")] as HTMLElement[];
  const line = el.querySelector(":scope > .detail > .line[data-what]") as HTMLElement | null;
  const txt = line?.querySelector(".txt") as HTMLElement | null;
  const lh = parseFloat(getComputedStyle(el.querySelector(".detail")!).lineHeight);
  const one = (e: HTMLElement) => e.getBoundingClientRect().height <= lh * 1.4;
  const b = txt?.getBoundingClientRect();
  return {
    has: !!line, title: line?.getAttribute("title") ?? "", text: txt?.textContent ?? "",
    one: !!txt && lines.every(one), mono: !!txt && /mono|SF Mono|Menlo/i.test(getComputedStyle(txt).fontFamily),
    inside: !!b && b.right <= r.right - parseFloat(getComputedStyle(el).paddingRight) + 0.5 && b.left >= r.left,
    cut: !!txt && txt.scrollWidth > txt.clientWidth + 1,
    buttons: [...el.querySelectorAll("[data-permit]")].map((x) => x.textContent!.trim() + "|" + x.getAttribute("title")),
    tag: el.querySelector(".top .tag")?.textContent?.trim() ?? "", aria: el.getAttribute("aria-label") ?? "",
  };
});
// The demo's permission sessions run the tool after a click, then ask again: wait for all of
// them to be held, so Active isn't moving under a measurement.
const permitsHeld = async (page: any) => { for (const t of [PERMIT, LONGCMD, LONGPATH]) await footIs(page, t, ".ans.permit .pri"); };
const card = (page: any, title: string) => page.locator("#week .card", { has: page.locator(".title", { hasText: title }) });
const sidOf = (c: any) => c.getAttribute("data-sid");
// A card's size and its foot: the same height as a card without answers, the foot inside its
// padding, and no button or word past the card's edge.
const measure = (c: any) => c.evaluate((el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  const foot = el.querySelector(":scope > .ans, :scope > .sentline") as HTMLElement | null;
  const f = foot?.getBoundingClientRect();
  const gridCard = getComputedStyle(el).display !== "grid"; // a row of free height under 640 pt
  const want = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--csm-card-h"));
  const parts = [...el.querySelectorAll(".a-b, .say, .count")] as HTMLElement[];
  return {
    h: Math.round(r.height), sized: !gridCard || Math.round(r.height) === Math.round(want),
    footIn: !!f && f.bottom <= r.bottom - parseFloat(getComputedStyle(el).paddingBottom) + 2.5,
    spill: parts.some((p) => { const b = p.getBoundingClientRect(); return b.right > r.right - 4 || b.left < r.left; })
      || (!!foot && foot.scrollWidth > foot.clientWidth + 1),
    cls: el.className, foot: foot?.textContent?.trim() ?? "",
  };
});
// The model, effort, ultracode and fast mode beside a card's time: which parts show, and that they fit
// in the top row (inside the padding, clear of the state's tag, not clipped), with the card's
// height unchanged. A row of the compact view has no tag to clear.
const metaOf = (c: any) => c.evaluate((el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  const time = el.querySelector(":scope > .top > .time") as HTMLElement;
  const meta = time.querySelector(".meta") as HTMLElement | null;
  const visible = (e: Element | null | undefined) => !!e && (e as HTMLElement).getClientRects().length > 0 && (e as HTMLElement).getBoundingClientRect().width > 0;
  const shown = (sel: string) => visible(meta) && visible(meta!.querySelector(sel));
  const isCard = getComputedStyle(el).display !== "grid";
  const want = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--csm-card-h"));
  const t = time.getBoundingClientRect(), g = (el.querySelector(":scope > .top > .tag") as HTMLElement).getBoundingClientRect();
  return {
    w: Math.round(r.width), h: Math.round(r.height), sized: !isCard || Math.round(r.height) === Math.round(want), isCard,
    model: shown(".mdl"), effort: shown(".eff"), ultra: shown(".uc"), fast: shown(".fast"), advisor: shown(".advr"), pm: shown(".pmode"), any: visible(meta),
    cls: meta?.className ?? "", timeShown: visible(time),
    text: visible(meta) ? meta!.innerText.replace(/\s+/g, " ").trim() : "",
    fits: t.right <= r.right - parseFloat(getComputedStyle(el).paddingRight) + 0.5 && (!isCard || g.right <= t.left + 0.5)
      && (!meta || meta.scrollWidth <= meta.clientWidth + 1),
    tip: time.getAttribute("title") ?? "", aria: el.getAttribute("aria-label") ?? "",
  };
});
// Waits for a state on a card's foot, then for any fade or slide to end before measuring.
const footIs = async (page: any, title: string, sel: string) => {
  await card(page, title).locator(sel).first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(350);
};

const browser = await webkit.launch();
// Every page has the key the app's page has: a read-only window.__csmKey, there from the start.
// rawNewPage is a page without it, as in a plain browser.
const rawNewPage = browser.newPage.bind(browser);
browser.newPage = async (o?: any) => {
  const page = await rawNewPage(o);
  await page.addInitScript((k: string) => Object.defineProperty(window, "__csmKey", { value: k, writable: false }), DEMO_PAGE_KEY);
  return page;
};
try {
  for (const size of SIZES) for (const mode of ["", "?embed"]) {
    const tag = `${size.name}${mode ? " in the app" : ""}`;
    const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
    await catchOpens(page);
    await page.goto(base + "/" + mode);
    await page.waitForSelector("#week .card");
    await permitsHeld(page);
    await settle(page);
    const shot = (what: string) => page.screenshot({ path: join(OUT, `${size.name}${mode ? "-app" : ""}-${what}.png`) });

    // A question no one can answer from the card (it came with no answers, and with no key here
    // nothing takes words): its foot says Open to answer, and a click opens its session.
    {
      const c = card(page, "Go through every open issue");
      const btn = c.locator(".ans [data-open-sid]", { hasText: "Open to answer" });
      const sid = await btn.getAttribute("data-open-sid").catch(() => "");
      ok((await btn.count()) === 1 && !!sid && (await opensFor(page, sid, () => btn.click())), `${tag}: a question no one can answer from the card says Open to answer, and a click opens its session`);
    }

    for (const view of ["week", "history", "scheduled", "insights"]) {
      if (view !== "week") {
        // The app has the view switch in its toolbar; the page's is hidden there.
        await page.evaluate((v: string) => (document.querySelector(`[data-view="${v}"]`) as HTMLElement).click(), view);
        await page.waitForSelector(`#${view}:not([hidden])`);
        if (view === "insights") await page.waitForSelector('#insights[data-settled="true"]'); // drawn, its entrance over
      }
      await page.evaluate(() => document.getElementById("content")!.scrollTo({ top: 0 }));
      await settle(page);
      let s = await content(page);
      ok(!s.up && s.down === s.below, `${tag}, ${view}, at the top: no fade above, one below only if there's more (${s.below})`);
      ok(s.clicks === "none/none", `${tag}, ${view}: the fades let clicks through`);
      ok(!s.sideways, `${tag}, ${view}: nothing spills sideways`);
      await shot(`${view}-top`);
      if (!s.below) continue;

      await page.evaluate(() => { const c = document.getElementById("content")!; c.scrollTo({ top: Math.round((c.scrollHeight - c.clientHeight) / 2) }); });
      await settle(page);
      s = await content(page);
      ok(s.up && s.down && s.upAt === 0 && Math.abs(s.downAt - Math.round(s.gap)) <= 1, `${tag}, ${view}, halfway: a fade on each edge (${s.upAt}, ${s.downAt})`);
      await shot(`${view}-middle`);

      // A card under the bottom fade still takes the pointer.
      const hit = await page.evaluate(() => {
        const c = document.getElementById("content")!.getBoundingClientRect();
        for (let x = c.left + 24; x < c.right - 24; x += 16) {
          const el = document.elementFromPoint(x, c.bottom - 12);
          const row = el?.closest(".card, .hrow, .trow, button");
          if (row) return { x, y: c.bottom - 12, row: row.className };
        }
        return null;
      });
      if (hit) {
        await page.mouse.move(hit.x, hit.y);
        const hovered = await page.evaluate(({ x, y }: { x: number; y: number }) => !!document.elementFromPoint(x, y)?.closest(":hover"), hit);
        ok(hovered, `${tag}, ${view}: the pointer reaches the row under the fade (${hit.row})`);
        await page.mouse.move(1, 1);
      }

      await page.evaluate(() => { const c = document.getElementById("content")!; c.scrollTo({ top: c.scrollHeight }); });
      await settle(page);
      s = await content(page);
      ok(s.up && !s.down, `${tag}, ${view}, at the end: a fade above, none below`);
      await shot(`${view}-end`);
    }

    // The count popover: in a short window its list scrolls, and fades into its raised surface.
    await page.evaluate(() => (document.querySelector('[data-view="week"]') as HTMLElement).click());
    await page.evaluate(() => document.getElementById("content")!.scrollTo({ top: 0 }));
    // The last count that shows: with the view switch and the search in the header, a narrow
    // window keeps only the first counts.
    const count = page.locator("#counts [data-pop]:visible").last();
    if (await count.isVisible()) {
      await count.click();
      await page.waitForSelector("#pop.open");
      await settle(page);
      let p = await pop(page);
      ok(!p.up && p.down === p.below, `${tag}, popover at the top: a fade below only if there's more (${p.below})`);
      if (p.below) {
        await page.evaluate(() => { const b = document.getElementById("pop")!; b.scrollTo({ top: b.scrollHeight }); });
        await settle(page);
        p = await pop(page);
        ok(p.up && !p.down, `${tag}, popover at the end: a fade above, none below`);
      }
      const color = await page.evaluate(() => getComputedStyle(document.querySelector("#pop > .scroll-fade.down")!).backgroundImage);
      ok(color.includes("gradient"), `${tag}, popover: its fade is drawn`);
      await shot("popover");
      await page.keyboard.press("Escape");
    }

    // A question's answers, on the cards in Last 7 Days.
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.getElementById("pop")?.classList.remove("open"));
    await page.evaluate(() => document.getElementById("content")!.scrollTo({ top: 0 }));
    await footIs(page, SEND, ".ans .pri");
    for (const t of [SEND, APP, NOMOD, LONG]) {
      const m = await measure(card(page, t));
      ok(m.sized && m.footIn && !m.spill, `${tag}, "${t}": its answers fit, the card keeps its height (${m.h})`);
    }
    // The long answers: the first keeps most of the row, the second gives way.
    const long = await card(page, LONG).evaluate((el: HTMLElement) =>
      [...el.querySelectorAll(".a-b > span")].map((s) => (s as HTMLElement).scrollWidth > (s as HTMLElement).clientWidth + 1));
    if (size.width >= 640) ok(long[1] === true, `${tag}: a long second answer gives way (${long})`);
    const marks = await page.evaluate((t: string[]) => t.map((x) => [...document.querySelectorAll("#week .card")]
      .find((c) => c.querySelector(".title")?.textContent === x)!.querySelectorAll(".a-b.opens").length), [SEND, APP, NOMOD]);
    ok(marks.join() === "0,1,2", `${tag}: only answers that open the session carry the open mark (${marks})`);
    await card(page, SEND).scrollIntoViewIfNeeded();
    await shot("answers");

    // Sent from the card at once: blue, Working, what you answered, and no way back.
    const send = card(page, SEND);
    const sendSid = await sidOf(send);
    const before = await measure(send);
    // Pressing an answer presses the answer, not the card; pressing the card's body presses the card.
    // Each press ends away from the card, so nothing is clicked.
    const pressAt = async (sel: string) => {
      const b = (await send.locator(sel).first().boundingBox())!;
      await page.mouse.move(b.x + Math.min(10, b.width / 2), b.y + b.height / 2, { steps: 3 });
      await page.mouse.down();
      await page.waitForTimeout(200);
      const got = await send.evaluate((el: HTMLElement, sel: string) => ({ card: getComputedStyle(el).transform, own: getComputedStyle(el.querySelector(sel)!).transform }), sel);
      await page.mouse.move(2, 2, { steps: 3 });
      await page.mouse.up();
      return got;
    };
    const onAnswer = await pressAt(".ans .pri");
    ok(onAnswer.card === "none" && onAnswer.own !== "none", `${tag}: pressing an answer presses the answer, not the card (${onAnswer.card}, ${onAnswer.own})`);
    const onBody = await pressAt(".title");
    ok(onBody.card !== "none", `${tag}: pressing the card's body presses the card (${onBody.card})`);
    await send.locator(".ans .pri").click();
    await footIs(page, SEND, ".sentline");
    let m = await measure(send);
    ok(/\bsent\b/.test(m.cls) && /\bworking\b/.test(m.cls) && m.foot.startsWith("Sent. The session is working on it") && !(await send.locator("[data-undo]").count()),
      `${tag}: a click sends it at once, with no Undo ("${m.foot}")`);
    ok((await send.locator(".top .tag").textContent())?.includes("Working") && (await send.locator(".detail").textContent())?.includes("You answered “Publish now”"),
      `${tag}: the sent card says Working and what you answered`);
    ok(m.h === before.h && m.footIn && !m.spill, `${tag}: the sent card keeps its height (${before.h} → ${m.h})`);
    ok(!opened.includes(sendSid), `${tag}: sending doesn't open the session`);
    await shot("answer-sent");
    await footIs(page, SEND, ".ans .pri");
    m = await measure(send);
    ok(/\basks\b/.test(m.cls) && m.h === before.h, `${tag}: its turn over, it asks again (${m.h})`);

    // Answers that can't go from here open the session instead.
    const app = card(page, APP);
    ok(await opensFor(page, await sidOf(app), () => app.locator(".ans .pri").click()), `${tag}: the app's own answer (Commit) opens the session`);
    ok((await app.locator(".ans .pri").getAttribute("title")) === "Only the Claude app can do this", `${tag}: its tip says only the app can do it`);
    const nomod = card(page, NOMOD);
    ok(await opensFor(page, await sidOf(nomod), () => nomod.locator(".ans .sec").click()), `${tag}: with no mod, an answer opens the session`);
    ok((await nomod.locator(".ans .sec").getAttribute("title")) === "Opens the session: answer there", `${tag}: its tip says answer there`);
    ok(!(await page.locator("#week .card.sent").count()), `${tag}: nothing was sent by those`);

    // A permission on its card: what it asks under the wait, one line in mono, with Allow and Deny.
    await page.evaluate(() => document.getElementById("content")!.scrollTo({ top: 0 }));
    for (const t of [PERMIT, LONGCMD, LONGPATH]) {
      await footIs(page, t, ".ans.permit .pri");
      const c = card(page, t);
      const p = await permitOf(await sidOf(c));
      const m = await measure(c), a = await askOf(c);
      ok(m.sized && m.footIn && !m.spill && a.one && a.inside && a.mono && a.title === p.what && a.text === p.what,
        `permit: ${tag}, "${t}": what it asks on one line in mono, inside the card, the whole of it in the tooltip; Allow and Deny fit, the card keeps its height (${m.h}${a.cut ? ", cut with an ellipsis" : ""})`);
      if (t !== PERMIT && size.width >= 600) ok(a.cut, `permit: ${tag}, "${t}": the long ask is cut at the card's width`);
      ok(a.buttons.join() === `Allow|Allow ${p.tool} (the session runs it),Deny|Deny ${p.tool} (the session doesn't run it)` && a.tag === "Needs you"
        && a.aria.includes("Answers: Allow, Deny") && a.aria.includes("Command-Return opens the session"),
        `permit: ${tag}, "${t}": Allow and Deny with their tips, Needs you, and VoiceOver says them`);
    }
    await card(page, PERMIT).scrollIntoViewIfNeeded();
    await shot("permit-held");
    await card(page, LONGCMD).scrollIntoViewIfNeeded();
    await shot("permit-long");
    // No plugin in its session: the card as before, the folder in the foot, and a click opens it.
    const none = card(page, NOPERMIT);
    const na = await askOf(none);
    ok(!na.has && !na.buttons.length && !(await none.locator(".ans, .sentline").count()) && (size.width < 300 || (await none.locator(".tags .tag.name").count()) === 1),
      `permit: ${tag}: with no plugin, the permission's card is as before`);
    ok(await opensFor(page, await sidOf(none), () => none.locator(".title").click()), `permit: ${tag}: and a click on it opens the session`);
    await none.scrollIntoViewIfNeeded();
    await shot("permit-none");

    // Allow: the decision goes at once with the ask's ID, the card turns blue, Working, Allowed.
    for (const [t, allow] of [[PERMIT, true], [LONGCMD, false]] as const) {
      const c = card(page, t);
      const sid = await sidOf(c);
      await footIs(page, t, ".ans.permit .pri");
      const p = await permitOf(sid);
      const before = await measure(c);
      const req = page.waitForRequest((r: any) => r.url().endsWith(`/api/permission/${sid}/decide`) && r.method() === "POST");
      await c.locator(allow ? ".ans.permit .pri" : ".ans.permit .sec").click();
      const sent = await req;
      const body = sent.postDataJSON();
      ok(body.id === p.id && body.allow === allow && Object.keys(body).length === 2 && sent.headers()["x-csm"] === "1" && sent.headers()["x-csm-key"] === DEMO_PAGE_KEY,
        `permit: ${tag}: ${allow ? "Allow" : "Deny"} POSTs {"id": "${p.id}", "allow": ${allow}} with x-csm and the page key`);
      await footIs(page, t, ".sentline");
      const m = await measure(c), a = await askOf(c);
      const word = allow ? "Allowed" : "Denied";
      ok(/\bsent\b/.test(m.cls) && /\bworking\b/.test(m.cls) && m.foot === word && a.tag.includes("Working") && a.has && a.one
        && (await c.locator(".detail").textContent())!.includes(allow ? "You allowed it" : "You denied it") && m.h === before.h && m.footIn && !m.spill,
        `permit: ${tag}: the card says ${word}, in blue, Working, what you decided above what it asked (${before.h} → ${m.h})`);
      ok(!opened.includes(sid), `permit: ${tag}: ${allow ? "allowing" : "denying"} doesn't open the session`);
      await c.scrollIntoViewIfNeeded();
      await shot(allow ? "permit-allowed" : "permit-denied");
    }
    await page.close();
  }

  // A wide, short window: Active's first two rows beside the week's
  // usage, with a permission held.
  {
    const page = await browser.newPage({ viewport: { width: 1570, height: 330 }, deviceScaleFactor: 2 });
    await page.goto(base + "/?embed");
    await permitsHeld(page);
    await page.evaluate(() => document.getElementById("content")!.scrollTo({ top: 0 }));
    await settle(page);
    const m = await measure(card(page, PERMIT)), a = await askOf(card(page, PERMIT));
    ok(m.sized && m.footIn && !m.spill && a.one && a.inside, `permit: wide and short (1570×330): the held card fits, its height as its neighbors' (${m.h})`);
    await page.screenshot({ path: join(OUT, "frame-wide-short-permit.png") });
    await page.close();
  }

  // The model beside the time, in every window size: whole in a wide card, the model gone
  // from a narrow one and then the effort's square, the time always there and nothing spilling; only
  // the tooltip in the compact view's rows. The demo's release notes run on Opus 5.5 at
  // Extra effort with ultracode; its email copy ran in a terminal, so only the model is known.
  for (const size of SIZES) {
    const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
    await page.goto(base + "/?embed");
    await page.waitForSelector("#week .card");
    await settle(page);
    const tag = `${size.name}, the model`;
    const ultra = card(page, SEND);
    const m = await metaOf(ultra);
    ok(m.tip.startsWith("Opus 5.5 · Extra effort · Ultracode · Advised by Fable 5.2 · Asks before acting\n"), `${tag}: the time's tooltip says it in words, its permission mode last (${JSON.stringify(m.tip)})`);
    ok(m.aria.includes("Opus 5.5. Extra effort. Ultracode. Advised by Fable 5.2. Asks before acting"), `${tag}: VoiceOver says it too`);
    // The permission mode: a word in a 1 px box, last, only on a card whose mode isn't the one
    // most sessions use (the demo's: Ask). The tooltip and VoiceOver always say it.
    ok(!m.pm, `${tag}: a session in the usual mode shows no mode`);
    for (const [title, word, words] of [["Fix the login redirect loop", "Edits", "Accepts edits on its own"], ["Fix the flaky checkout test", "Auto", "Auto mode"], ["Rename the image folders", "Bypass", "Bypasses permissions"]]) {
      const c = card(page, title), f = await metaOf(c);
      const box = await c.locator(".pmode").evaluate((el: HTMLElement) => {
        const cs = getComputedStyle(el);
        return { text: el.textContent, last: !el.nextElementSibling, line: cs.borderTopWidth === "1px" && cs.borderTopStyle === "solid", h: el.getBoundingClientRect().height, sameColor: cs.borderTopColor === cs.color };
      });
      // A row of the compact view hides the model's line; its tooltip still says the mode.
      if (f.isCard) ok(f.pm && box.text === word && box.last && box.line && box.h === 16 && box.sameColor, `${tag}: "${title}" shows ${word} in a 1 px box, 16 px tall, last (${JSON.stringify(box)})`);
      // The image folders' session has no model yet: the mode alone, and only the mode in its tooltip.
      const first = f.tip.split("\n")[0];
      ok((title === "Rename the image folders" ? first === words && (!f.isCard || f.text === word) : first.endsWith(` · ${words}`)) && f.aria.includes(words),
        `${tag}: "${title}" says "${words}" in its tooltip and to VoiceOver (${JSON.stringify(first)})`);
    }
    ok((await page.locator("#week .card .pmode").count()) === 4, `${tag}: only the four sessions in another mode show one (${await page.locator("#week .card .pmode").count()})`);
    const uc = await ultra.locator(".uc").evaluate((el: HTMLElement) => ({ text: el.textContent, svg: !!el.querySelector("svg"), line: getComputedStyle(el).borderTopWidth === "1px" && getComputedStyle(el).borderTopStyle === "solid" }));
    ok(uc.text === "UC" && !uc.svg && uc.line, `${tag}: ultracode is UC in a tag drawn in a line (${JSON.stringify(uc)})`);
    ok((await ultra.locator(".msep").evaluate((el) => el.textContent)) === "", `${tag}: no dot between the model and the time`);
    const term = await metaOf(card(page, "Onboarding email copy"));
    ok(term.tip.startsWith("Sonnet 5.5") && !term.tip.includes("effort") && !term.tip.includes("Ultracode"), `${tag}: a terminal session's tooltip has no effort or ultracode`);
    // With --edge, "Rename the billing helpers" has every tag and its last reply ran in fast mode.
    const fast = await metaOf(card(page, "Rename the billing helpers"));
    ok(fast.tip.split("\n")[0] === "Opus 5.5 · Fast mode · High effort · Ultracode · Advised by Fable 5.2 · Asks before acting" && fast.aria.includes("Opus 5.5. Fast mode. High effort"), `${tag}: fast mode in the tooltip and for VoiceOver, after the model (${JSON.stringify(fast.tip.split("\n")[0])})`);
    ok(!m.tip.includes("Fast mode") && !term.tip.includes("Fast mode"), `${tag}: no fast mode where the replies don't say it`);
    const none = await metaOf(card(page, "Upgrade the payments SDK"));
    ok(!none.any && !none.tip.includes("Opus"), `${tag}: a session with no known model shows none`);
    if (!m.isCard) {
      ok(!m.any && !term.any, `${tag}: a compact row keeps it to the tooltip`);
    } else {
      ok(m.effort && m.ultra && m.model === m.w >= 284 && m.fits && m.sized,
        `${tag}: a ${m.w} px card shows "${m.text}", the model only from 284 px, fitting, ${m.h} px high`);
      ok(m.text.includes("X") && !m.text.includes("Extra"), `${tag}: the effort is its square, X for Extra ("${m.text}")`);
      ok(term.model && !term.effort && !term.ultra && !term.fast && term.fits && term.sized, `${tag}: a terminal session shows "${term.text}"`);
      const ff = await card(page, "Rename the billing helpers").locator(".fast").evaluate((el: HTMLElement) => {
        const r = el.getBoundingClientRect(), cs = getComputedStyle(el), svg = el.querySelector("svg")!.getBoundingClientRect();
        return { w: r.width, h: r.height, noLine: cs.borderTopStyle === "none" || cs.borderTopWidth === "0px", text: el.textContent, paths: el.querySelectorAll("svg path").length,
          centered: Math.abs((svg.left + svg.right) / 2 - (r.left + r.right) / 2) < 0.6 && Math.abs((svg.top + svg.bottom) / 2 - (r.top + r.bottom) / 2) < 0.6 };
      });
      ok(fast.fast && fast.fits && fast.sized && ff.w === 13 && ff.h === 16 && ff.noLine && ff.text === "" && ff.paths === 1 && ff.centered,
        `${tag}: fast mode is fast forward with no box ("${fast.text}", ${JSON.stringify(ff)})`);
      // The spaces by eye (index.html says why): the mark 4 px from the model, the next tag 5.8 px
      // from its tip, as from the model when there's no mark; the advisor's circle 3 px after a box.
      // Box edges, each tag moved left by under a pixel to land on a whole one.
      if (fast.model && fast.effort) {
        const g = await card(page, "Rename the billing helpers").locator(".meta").evaluate((m: HTMLElement) => {
          const r = (s: string) => m.querySelector(s)!.getBoundingClientRect();
          const mdl = r(".mdl"), mark = r(".fast svg"), eff = r(".eff"), uc = r(".uc"), adv = r(".advr");
          const order = [...m.children].map((c) => c.className.split(" ")[0]).join(" ");
          return { model: +(mark.left - mdl.right).toFixed(2), tip: +(eff.left - mark.right).toFixed(2), circle: +(adv.left - uc.right).toFixed(2), order };
        });
        ok(g.order === "mdl fast eff uc advr" && Math.abs(g.model - 4) <= 1.05 && Math.abs(g.tip - 5.8) <= 1.05 && Math.abs(g.circle - 3) <= 1.05,
          `${tag}: the mark 4 px from the model, the next tag 5.8 px from its tip, the circle 3 px after UC (${JSON.stringify(g)})`);
      }
      const all = await page.locator("#week .card").evaluateAll((els: HTMLElement[]) => els.length);
      let spills = 0;
      for (let i = 0; i < all; i++) if (!(await metaOf(page.locator("#week .card").nth(i))).fits) spills++;
      ok(spills === 0, `${tag}: no card's top row spills (${all} cards)`);
      await page.screenshot({ path: join(OUT, `${size.name}-model.png`) });
      // The same card made narrower: the model goes under 284 px, the effort under 224, and
      // sooner when its tag leaves no room for them; ultracode and the time stay.
      for (const w of [360, 300, 284, 283, 250, 224, 223, 200]) {
        await ultra.evaluate((el: HTMLElement, w: number) => { el.style.width = `${w}px`; }, w);
        await page.waitForTimeout(80);
        const f = await metaOf(ultra);
        const want = (w >= 300 ? f.model && f.effort : true) && (w < 284 ? !f.model : true) && (w < 224 ? !f.effort : true);
        ok(f.w === w && want && f.ultra && f.fits && f.sized,
          `${tag}: at ${w} px, "${f.text}"${f.fits ? "" : " spills"} (${f.h} px high)`);
        if (size.name === "tall" && [360, 283, 223].includes(w)) await ultra.screenshot({ path: join(OUT, `model-${w}.png`) });
      }
      await ultra.evaluate((el: HTMLElement) => { el.style.width = ""; });
    }
    if (!m.isCard) await page.screenshot({ path: join(OUT, `${size.name}-model.png`) });
    await page.close();
  }

  // The advisor (/advisor) on a session's card: a round chip with its initial after the model's
  // tags and "Advised by …" in the tooltip. Every tag's letters sit on their ink by a fixed
  // table across, and go up by the whole screen pixels a second table says for the scale they
  // are drawn at (its zoom times the screen's); the expected raises are written out again
  // here and checked on the computed transform. A wide, short 1568 × 324 window, at 1×, at 2×
  // and at 1× with --csm-scale 1.25 (a 125% zoom). As a card narrows, the model's name goes first,
  // then the effort, then the advisor, then all of it. The demo: the release notes have the
  // full row (Opus 5.5 X UC F), the checkout fix has its F, and the pricing FAQ (with --edge) ran in a terminal: its model and an O only.
  {
    const INK: Record<string, number> = { "eff L": 0.5, "eff M": 0.25, "eff H": 0.25, "eff X": 0.25, "eff MAX": 0.5, "uc UC": 0.5, "advr F": 0.5, "advr O": 0.25, "advr S": 0.25, "advr H": 0.25 };
    // Screen pixels each letter goes up, by the scale (the table's rounding, written out).
    const UP: Record<string, Record<string, number>> = {
      "1": { "uc UC": 1, "advr O": 1, "advr S": 1, "advr H": 1 },
      "2": { "eff L": 1, "eff M": 1, "eff H": 1, "eff X": 1, "eff MAX": 1 },
      "1.25": {},
    };
    const FAQ = "Sketch the pricing page FAQ";
    const letters = (page: any) => page.evaluate(() => [...document.querySelectorAll("#week .card > .top > .time > .meta > :is(.eff, .uc, .advr) > i")]
      .filter((i) => (i as HTMLElement).getClientRects().length)
      .map((i) => { const m = new DOMMatrixReadOnly(getComputedStyle(i).transform === "none" ? undefined : getComputedStyle(i).transform); return { key: `${i.parentElement!.classList[0]} ${i.textContent}`, x: m.e, y: m.f }; }));
    const parts = (c: any) => c.evaluate((el: HTMLElement) => [...el.querySelectorAll(":scope > .top > .time > .meta > *")].map((x) => `${x.className}:${x.textContent}`));
    const chipOf = (c: any) => c.locator(".advr").evaluate((el: HTMLElement) => {
      const cs = getComputedStyle(el), uc = el.parentElement!.querySelector(".uc, .mdl") as HTMLElement, r = el.getBoundingClientRect();
      return { w: r.width, h: r.height, border: `${cs.borderTopWidth} ${cs.borderTopStyle}`, round: cs.borderTopLeftRadius === "50%" || parseFloat(cs.borderTopLeftRadius) >= 8,
        size: cs.fontSize, weight: cs.fontWeight, sameColor: cs.color === getComputedStyle(uc).color, inI: el.firstElementChild?.tagName === "I" };
    });
    for (const [scale, zoom] of [[1, 1], [2, 1], [1, 1.25]] as const) {
      const page = await browser.newPage({ viewport: { width: 1568, height: 324 }, deviceScaleFactor: scale });
      await catchOpens(page);
      await page.goto(base + "/?embed");
      await page.waitForSelector("#week .card .advr");
      // The app sets --csm-scale (zoom × backing) on a zoom change; the page redraws the letters.
      if (zoom !== 1) await page.evaluate((k: number) => document.documentElement.style.setProperty("--csm-scale", String(k)), scale * zoom);
      await settle(page);
      const drawn = scale * zoom;
      const tag = `advisor at ${zoom !== 1 ? `${scale}× zoomed ${zoom}` : `${scale}×`}, 1568 × 324`;
      const full = card(page, SEND);
      ok(JSON.stringify(await parts(full)) === JSON.stringify(["mdl:Opus 5.5", "eff:X", "uc:UC", "advr:F"]), `${tag}: the release notes' row is the model, X, UC, then the advisor's F (${JSON.stringify(await parts(full))})`);
      const chip = await chipOf(full);
      ok(chip.w === 16 && chip.h === 16 && chip.border === "1px solid" && chip.round && chip.size === "9.5px" && chip.weight === "700" && chip.sameColor && chip.inI,
        `${tag}: the chip is a 16 × 16 circle in a 1 px line, 9.5 px bold, the tags' color (${JSON.stringify(chip)})`);
      const m = await metaOf(full);
      ok(m.tip.includes("Advised by Fable 5.2") && m.aria.includes("Advised by Fable 5.2"), `${tag}: the tooltip and VoiceOver say "Advised by Fable 5.2"`);
      const all = await page.locator("#week .card").evaluateAll((els: HTMLElement[]) => els.length);
      let spills = 0;
      for (let i = 0; i < all; i++) { const f = await metaOf(page.locator("#week .card").nth(i)); if (f.isCard && !f.fits) spills++; }
      ok(spills === 0, `${tag}: no card's top row spills (${all} cards)`);
      // Each letter on the page moved by the tables: right by the ink's, up by the height's.
      const upOf = (key: string) => -(UP[String(drawn)][key] ?? 0) / drawn;
      const seen = await letters(page);
      const wrong = seen.filter((l: any) => Math.abs(l.x - (INK[l.key] ?? 0)) > 0.01 || Math.abs(l.y - upOf(l.key)) > 0.01);
      const keys = [...new Set(seen.map((l: any) => l.key))].sort();
      ok(seen.length > 0 && wrong.length === 0, `${tag}: every tag's letters moved by the table (${keys.join(", ")})${wrong.length ? ` wrong: ${JSON.stringify(wrong)}` : ""}`);
      for (const k of ["eff L", "eff M", "eff H", "eff X", "uc UC", "advr F", "advr O"]) ok(keys.includes(k), `${tag}: the demo shows ${k}`);
      const yOf = (k: string) => seen.find((l: any) => l.key === k)?.y;
      const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < 0.01;
      if (drawn === 1) ok(["uc UC", "advr O"].every((k) => near(yOf(k), -1)) && ["eff L", "eff M", "eff X", "advr F"].every((k) => near(yOf(k), 0)), `${tag}: UC and O go up 1 px, the effort's letters and F do not`);
      if (drawn === 2) ok(["eff L", "eff M", "eff H", "eff X"].every((k) => near(yOf(k), -0.5)) && ["uc UC", "advr O", "advr F"].every((k) => near(yOf(k), 0)), `${tag}: the effort's letters go up 0.5 CSS px, UC, O and F do not`);
      if (drawn === 1.25) ok(seen.every((l: any) => near(l.y, 0)), `${tag}: nothing goes up`);
      const sx = (n: string) => join(OUT, `advisor-${scale}x${zoom !== 1 ? `-zoom${zoom}` : ""}-${n}.png`);
      await page.screenshot({ path: sx("frame") });
      await full.screenshot({ path: sx("full-row") });

      // A model and the chip only: the pricing FAQ, in a terminal, advised by Opus 5.5.
      const faq = card(page, FAQ);
      ok(JSON.stringify(await parts(faq)) === JSON.stringify(["mdl:Haiku 4.5", "advr:O"]), `${tag}: a terminal session shows its model and the chip only (${JSON.stringify(await parts(faq))})`);
      { const tp = (await metaOf(faq)).tip; ok(tp.split("\n")[0] === "Haiku 4.5 · Advised by Opus 5.5 · Asks before acting", `${tag}: its tooltip says "Haiku 4.5 · Advised by Opus 5.5 · Asks before acting" (${JSON.stringify(tp)})`); }
      await faq.screenshot({ path: sx("model-only") });

      if (scale === 1 && zoom === 1) {
        // Giving way, card by card narrower: what shows is always the end of the order
        // model, effort, advisor, UC (the model's name goes first, all of it last), the time
        // stays, nothing spills, and once a part has gone it doesn't come back.
        for (const [title, order] of [[SEND, ["model", "effort", "advisor", "ultra"]], ["Fix the login redirect loop", ["model", "effort", "advisor", "pm"]], [FAQ, ["model", "advisor"]]] as const) {
          const c = card(page, title);
          const steps: string[] = [];
          let last = 99, bad = "", narrowest = 0;
          for (let w = 400; w >= 150; w -= 2) {
            await c.evaluate((el: HTMLElement, w: number) => { el.style.width = `${w}px`; }, w);
            await page.waitForTimeout(40);
            const f: any = await metaOf(c);
            if (!f.isCard) break;
            narrowest = w;
            const shown = order.map((k) => !!f[k]);
            const n = shown.filter(Boolean).length;
            const suffix = shown.every((x, i) => !x || shown.slice(i).every(Boolean));
            if (!suffix || n > last || !f.fits || !f.timeShown || !f.sized) bad ||= `${w} px: ${JSON.stringify(order.filter((k) => f[k]))}${f.fits ? "" : " spills"}${f.sized ? "" : ` ${f.h} px high`}`;
            if (n !== last) {
              steps.push(`${w}: ${order.filter((k) => f[k]).join(" ") || "time only"}${/no-/.test(f.cls) ? ` (${f.cls.replace("meta", "").trim()})` : ""}`);
              const short = title === SEND ? "full" : title === FAQ ? "faq" : "login";
              if (scale === 1) await c.screenshot({ path: sx(`narrow-${short}-${w}`) });
              last = n;
            }
          }
          ok(!bad && steps.length === order.length + 1, `${tag}: "${title}" gives way in order down to ${narrowest} px: ${steps.join(" · ")}${bad ? ` · wrong at ${bad}` : ""}`);
          await c.evaluate((el: HTMLElement) => { el.style.width = ""; });
        }
      }
      await page.close();
    }
  }

  // Pins. The demo pins the release notes. A pin at the end of a card's top row and of a row:
  // filled and in the card's ink when pinned, faint at rest and an outline on hover;
  // a click or Return pins without opening anything or moving the card. The Pinned toggle
  // before the view tabs, with its count, filters Last 7 Days and All Sessions (kept for next
  // time), with a quiet line when nothing is pinned. In the app, the toggle is the toolbar's:
  // the page tells it the filter and the count, and takes its pinnedOnly and togglePin.
  {
    const pinApi = (sid: string, pinned: boolean) => fetch(`${base}/api/pin/${sid}`, { method: "POST", headers: { "x-csm": "1", "content-type": "application/json" }, body: JSON.stringify({ pinned }) });
    const pinOf = (c: any) => c.evaluate((el: HTMLElement) => {
      const p = el.querySelector("[data-pin]") as HTMLElement | null, r = el.getBoundingClientRect();
      if (!p) return null;
      const b = p.getBoundingClientRect(), i = p.querySelector("svg")!.getBoundingClientRect(), cs = getComputedStyle(p), title = el.querySelector(".title, .htitle") as HTMLElement;
      return { on: p.classList.contains("on"), pressed: p.getAttribute("aria-pressed"), label: p.getAttribute("aria-label"), tip: p.title, opacity: Number(cs.opacity),
        // Its icon ends within the content edge; its box (which may overhang that edge) within the border box.
        inside: i.right <= r.right - parseFloat(getComputedStyle(el).paddingRight) + 0.5 && b.right <= r.right && b.left >= r.left && b.top >= r.top && b.bottom <= r.bottom && b.width > 0,
        filled: getComputedStyle(p.querySelector("svg")!).fill, color: cs.color, ink: getComputedStyle(title).color, aria: el.getAttribute("aria-label") ?? "" };
    });
    const posted: any[] = [];
    for (const size of [SIZES[0], SIZES[2], SIZES[3]]) {
      const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
      await catchOpens(page);
      page.on("request", (r: any) => { if (r.url().includes("/api/pin/")) posted.push({ body: r.postDataJSON(), csm: r.headers()["x-csm"] }); });
      await page.goto(base + "/");
      await page.evaluate(() => { try { localStorage.removeItem("csm-pinned-only"); } catch {} });
      await page.reload();
      await page.waitForSelector("#week .card .pin-b.on");
      await settle(page);
      const tag = `pins, ${size.name}`;
      const shot = (what: string) => page.screenshot({ path: join(OUT, `${size.name}-pins-${what}.png`) });
      const send = card(page, SEND), other = card(page, NOPERMIT);
      const sendSid = await sidOf(send);
      let p = await pinOf(send);
      ok(!!p && p.on && p.pressed === "true" && p.label === "Unpin" && p.tip === "Unpin" && p.opacity === 1 && p.inside && p.filled !== "none" && p.color === p.ink && p.aria.includes("Pinned"),
        `${tag}: a pinned card shows its pin filled, in its ink, inside the card, with Unpin (${JSON.stringify(p)})`);
      await page.mouse.move(1, 1);
      await settle(page);
      p = await pinOf(other);
      ok(!!p && !p.on && p.pressed === "false" && p.tip === "Pin" && !p.aria.includes("Pinned"), `${tag}: an unpinned card's pin says Pin`);
      // At rest, faint: one neutral gray on every dark card, whatever its tint; the dark ink at 45% on an amber one.
      const rest = await page.evaluate(() => {
        const one = (sel: string) => {
          const c = [...document.querySelectorAll(sel)].find((c) => c.querySelector(".pin-b:not(.on):not(.gap)") && (c as HTMLElement).getClientRects().length);
          if (!c) return null;
          const cs = getComputedStyle(c.querySelector(".pin-b")!);
          return { color: cs.color, opacity: Number(cs.opacity), ink: getComputedStyle(c.querySelector(".title")!).color };
        };
        return { dark: one("#week .card:not(.waiting, .asks, .needs), #week .card.stale"), amber: one("#week .card:is(.waiting, .asks, .needs):not(.stale)") };
      });
      ok(rest.dark?.color === "rgb(102, 106, 115)" && rest.dark.opacity === 1 && !!rest.amber && rest.amber.color === rest.amber.ink && Math.abs(rest.amber.opacity - 0.45) < 0.01,
        `${tag}: an unpinned pin shows faint until you point at its card: #666A73 on a dark card, the ink at 45% on amber (${JSON.stringify(rest)})`);
      await other.scrollIntoViewIfNeeded();
      const box = (await other.boundingBox())!;
      await page.mouse.move(box.x + 40, box.y + 40, { steps: 3 });
      await settle(page);
      p = await pinOf(other);
      ok(p.opacity === 1 && p.inside && p.filled === "none", `${tag}: pointing at a card shows its pin as an outline (${p.opacity})`);
      await shot("hover");
      // A click pins it: no session opens, the card stays where it was, the count goes up.
      const before = (await other.boundingBox())!;
      const sid = await sidOf(other);
      const n = posted.length;
      ok(!(await opensFor(page, sid, () => other.locator("[data-pin]").click())), `${tag}: a click on the pin opens nothing`);
      await other.locator(".pin-b.on").waitFor({ timeout: 5000 });
      await page.waitForTimeout(500);
      const after = (await other.boundingBox())!;
      ok(posted.length > n && posted.at(-1).body?.pinned === true && posted.at(-1).csm === "1", `${tag}: the click posts {"pinned": true} with x-csm`);
      ok(Math.abs(after.x - before.x) < 1 && Math.abs(after.y - before.y) < 1, `${tag}: the card stays where it is`);
      ok((await page.locator("#pinf .n").textContent()) === "2", `${tag}: the toggle counts 2`);
      // From the keyboard: Space takes it off again, nothing opens, the pin keeps the focus.
      await other.locator("[data-pin]").focus();
      ok(!(await opensFor(page, sid, () => page.keyboard.press(" "))), `${tag}: Space on the pin opens nothing`);
      await other.locator(".pin-b:not(.on)").waitFor({ timeout: 5000 });
      ok(await page.evaluate(() => !!document.activeElement?.matches("[data-pin]")), `${tag}: the pin keeps the keyboard`);
      await page.keyboard.press("Enter");
      await other.locator(".pin-b.on").waitFor({ timeout: 5000 });
      await page.mouse.move(1, 1);
      await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
      await settle(page);
      await shot("cards");
      // The filter: only pinned sessions; group heads count what shows; the week's usage stays.
      await page.click("#pinf");
      await page.waitForTimeout(700);
      const week = await page.evaluate(() => {
        const shown = (e: Element) => (e as HTMLElement).getClientRects().length > 0 && !(e as HTMLElement).closest("[data-leaving]");
        const items = [...document.querySelectorAll("#week .card, #week .hrow")].filter(shown);
        const heads = [...document.querySelectorAll("#week .group")].filter(shown).map((g) => ({ n: g.querySelector(".count")!.textContent, k: [...g.querySelectorAll(".card, .hrow")].filter(shown).length }));
        return { all: items.length, pinned: items.filter((e) => e.querySelector(".pin-b.on")).length, heads, usage: shown(document.querySelector("#week .meter")!) || shown(document.querySelector("#week .wstrip")!),
          pressed: document.getElementById("pinf")!.getAttribute("aria-pressed"), sideways: document.documentElement.scrollWidth > innerWidth + 1 };
      });
      ok(week.pressed === "true" && week.all === 2 && week.pinned === 2 && week.heads.every((h) => h.k === 0 ? h.n === "" : Number(h.n) === h.k) && week.usage && !week.sideways,
        `${tag}: the filter shows the 2 pinned, each group counting what shows, the week's usage still there (${JSON.stringify(week)})`);
      await shot("filter");
      await page.reload();
      await page.waitForSelector("#week .card .pin-b.on");
      ok((await page.getAttribute("#pinf", "aria-pressed")) === "true" && (await page.locator("#week .card:visible").count()) === 2, `${tag}: the filter is kept for next time`);
      // All Sessions: only the pinned ones, from the server.
      await page.evaluate(() => (document.querySelector('[data-view="history"]') as HTMLElement).click());
      await page.waitForSelector("#history .hrow");
      await page.waitForTimeout(500);
      const rows = await page.evaluate(() => [...document.querySelectorAll("#history .hrow")].map((r) => !!r.querySelector(".pin-b.on")));
      ok(rows.length === 2 && rows.every(Boolean), `${tag}: All Sessions shows the 2 pinned rows (${rows})`);
      p = await pinOf(page.locator("#history .hrow").first());
      ok(p.inside && p.opacity === 1, `${tag}: a row's pin sits inside it`);
      ok(!(await content(page)).sideways, `${tag}: All Sessions with the filter: nothing spills sideways`);
      await shot("history-filter");
      // Nothing pinned: a quiet line in Last 7 Days and in All Sessions.
      await pinApi(sendSid, false);
      await pinApi(sid, false);
      await page.waitForTimeout(800);
      ok((await page.locator("#history .empty-state h3").textContent()) === "No pinned sessions", `${tag}: All Sessions says there are no pinned sessions`);
      await shot("history-empty");
      await page.evaluate(() => (document.querySelector('[data-view="week"]') as HTMLElement).click());
      await page.waitForTimeout(800);
      ok((await page.locator("#week .quiet.pinq").textContent()) === "No pinned sessions. Pin one from its card." && (await page.locator("#pinf .n").textContent()) === "",
        `${tag}: Last 7 Days says so, and the toggle has no count`);
      ok(!(await content(page)).sideways, `${tag}: nothing pinned: nothing spills sideways`);
      await shot("empty");
      await page.click("#pinf");
      await page.evaluate(() => { try { localStorage.removeItem("csm-pinned-only"); } catch {} });
      await page.close();
      await pinApi(sendSid, true); // back as the demo had it: the release notes pinned
    }

    // In the app: no toggle in the page; the toolbar's is told, and drives it.
    {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await catchOpens(page);
      await page.addInitScript(() => {
        (window as any).__sent = [];
        (window as any).webkit = { messageHandlers: { strip: { postMessage: (m: any) => (window as any).__sent.push(JSON.parse(JSON.stringify(m))) } } };
      });
      await page.goto(base + "/?embed");
      await page.waitForSelector("#week .card .pin-b.on");
      await settle(page);
      const sent = () => page.evaluate(() => (window as any).__sent.filter((m: any) => m.pinned || m.menu));
      ok(!(await page.locator("#pinf").isVisible()), "pins, in the app: no toggle in the page");
      let got = await sent();
      ok(got.some((m: any) => m.pinned && m.pinned.on === false && m.pinned.count === 0) && got.some((m: any) => m.pinned && m.pinned.count === 1),
        `pins, in the app: the page tells the app the filter and the count, on load and when it changes (${JSON.stringify(got)})`);
      await page.evaluate(() => (window as any).csm.pinnedOnly(true));
      await page.waitForTimeout(700);
      ok((await page.locator("#week .card:visible").count()) === 1 && (await sent()).at(-1)?.pinned?.on === true, "pins, in the app: pinnedOnly(true) filters, and the page says so");
      await page.evaluate(() => (window as any).csm.pinnedOnly(false));
      const other = card(page, NOPERMIT);
      const sid = await sidOf(other);
      await page.evaluate((sid: string) => (window as any).csm.togglePin(sid), sid);
      await other.locator(".pin-b.on").waitFor({ timeout: 5000 });
      ok((await sent()).at(-1)?.pinned?.count === 2, "pins, in the app: togglePin pins a session from the app's menu");
      await other.click({ button: "right" });
      const menu = (await sent()).filter((m: any) => m.menu).at(-1)?.menu;
      ok(menu?.sid === sid && menu?.pinned === true, `pins, in the app: the card's menu says it's pinned (${JSON.stringify(menu)})`);
      await page.evaluate((sid: string) => (window as any).csm.togglePin(sid), sid);
      await other.locator(".pin-b:not(.on)").waitFor({ timeout: 5000 });
      await page.screenshot({ path: join(OUT, "app-pins.png") });
      await page.close();
    }
  }

  // Most active. The toggle after Pinned, one filter at a time: on, Last 7 Days keeps its usual
  // view (Active's cards beside the week's usage, the days' rows) with only the 10 sessions
  // Claude worked in most, most first in each part, each with its time working beside its state
  // (the working mark's color, the amber card's ink on amber); All Sessions the same, by day.
  // Kept for next time. Nothing counted yet: a quiet line. An amber row's icons are in its ink.
  // In the app the toolbar has it: the page says {active: {on}} and takes activeOnly().
  {
    const minutes = (t: string) => { const h = /(\d+)h/.exec(t), m = /(\d+)m/.exec(t); return t.startsWith("<") ? 0 : (h ? 60 * Number(h[1]) : 0) + (m ? Number(m[1]) : 0); };
    // Relative luminance contrast of two computed colors.
    const contrastJs = `(a, b) => { const L = (c) => { const v = c.match(/[\\d.]+/g).slice(0, 3).map(Number).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }; const [x, y] = [L(a), L(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }`;
    for (const size of [SIZES[0], SIZES[2], SIZES[3]]) {
      const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
      await catchOpens(page);
      await page.goto(base + "/");
      await page.evaluate(() => { try { localStorage.removeItem("csm-active-only"); localStorage.removeItem("csm-pinned-only"); } catch {} });
      await page.reload();
      await page.waitForSelector("#week .card");
      await settle(page);
      const tag = `most active, ${size.name}`;
      const shot = (what: string) => page.screenshot({ path: join(OUT, `${size.name}-most-${what}.png`) });
      ok(await page.locator("#maf").isVisible() && (await page.getAttribute("#maf", "aria-pressed")) === "false" && (await page.locator("#week .ma-b").count()) === 0,
        `${tag}: the toggle is there, off, and no card shows its time`);
      await shot("off");
      await page.click("#maf");
      await page.waitForTimeout(800);
      await page.mouse.move(1, 1);
      await settle(page);
      const week = await page.evaluate((contrast: string) => {
        const ratio = eval(contrast);
        const shown = (e: Element) => (e as HTMLElement).getClientRects().length > 0 && !(e as HTMLElement).closest("[data-leaving]");
        const cards = [...document.querySelectorAll("#week .card")].filter(shown) as HTMLElement[];
        const rows = [...document.querySelectorAll("#week .hrow")].filter(shown) as HTMLElement[];
        const groups = [...document.querySelectorAll("#week .group")].filter(shown);
        const ma = (c: Element) => [...c.querySelectorAll(".ma-b")].find(shown) as HTMLElement;
        const meets = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
        const bgOf = (el: HTMLElement) => { for (let e: HTMLElement | null = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c && !/rgba\(.*, 0\)$/.test(c) && c !== "transparent") return c; } return "rgb(0, 0, 0)"; };
        return {
          n: cards.length + rows.length, cards: cards.length,
          times: groups.map((g) => [...g.querySelectorAll(".card, .hrow")].filter(shown).map((c) => ma(c)?.textContent ?? "")),
          heads: groups.map((g) => [g.querySelector(".group-head > span")!.textContent, g.querySelector(".group-head .count")!.textContent, [...g.querySelectorAll(".card, .hrow")].filter(shown).length]),
          rowsInside: rows.every((c) => { const b = ma(c).getBoundingClientRect(), r = c.getBoundingClientRect(); return b.right <= r.right && b.left >= r.left; }),
          usage: shown(document.querySelector("#week .meter")!) || shown(document.querySelector("#week .wstrip")!),
          // One time per card, inside it, over neither its title, its words nor anything else on its top line.
          inside: cards.every((c) => {
            const b = ma(c)?.getBoundingClientRect(), r = c.getBoundingClientRect();
            if (!b || c.querySelectorAll(".ma-b").length !== 2 || [...c.querySelectorAll(".ma-b")].filter(shown).length !== 1) return false;
            const others = [...c.querySelectorAll(".title, .detail, .top > .tag, .time > :not(.ma-b), .pin-b")].filter(shown).map((e) => e.getBoundingClientRect());
            return b.right <= r.right && b.left >= r.left && others.every((o) => !meets(b, o));
          }),
          ink: cards.filter((c) => c.matches(".waiting, .asks, .needs")).map((c) => getComputedStyle(ma(c)).color === getComputedStyle(c.querySelector(".title")!).color),
          contrast: Math.min(...cards.map((c) => ratio(getComputedStyle(ma(c)).color, bgOf(c)))),
          // Pointed at or selected (a card keeps .selected with the keyboard), on its hover step.
          selContrast: Math.min(...cards.map((c) => { c.classList.add("selected"); const r = ratio(getComputedStyle(ma(c)).color, bgOf(c)); c.classList.remove("selected"); return r; })),
          icon: cards.every((c) => !!ma(c)?.querySelector("svg")),
          tip: (cards[0] && ma(cards[0])?.getAttribute("title")) ?? "", aria: cards[0]?.getAttribute("aria-label") ?? "",
          pressed: [document.getElementById("maf")!.getAttribute("aria-pressed"), document.getElementById("pinf")!.getAttribute("aria-pressed")],
          sideways: document.documentElement.scrollWidth > innerWidth + 1,
          counts: (() => { const c = document.getElementById("counts")!; return c.scrollWidth <= c.clientWidth + 1; })(), // the header's counts aren't cut by the two toggles
        };
      }, contrastJs);
      const desc = (ts: string[]) => ts.map(minutes).every((m, i, a) => m > 0 && (i === 0 || a[i - 1] >= m));
      ok(week.pressed.join() === "true,false" && week.n === 10 && week.cards > 0 && week.heads[0]?.[0] === "Active" && week.heads.every((h: any[]) => Number(h[1]) === h[2] || (h[2] === 0 && h[1] === "")),
        `${tag}: the usual view, Active first, with only 10 sessions, each group counting what shows (${JSON.stringify([week.n, week.heads, week.pressed])})`);
      ok(week.times.every(desc) && week.icon, `${tag}: each with its time and the activity icon, most first in each group (${JSON.stringify(week.times)})`);
      ok(week.usage && week.inside && week.rowsInside && !week.sideways && week.counts, `${tag}: the week's usage stays; each time fits its card's top row; nothing spills sideways (${JSON.stringify([week.usage, week.inside, week.sideways])})`);
      ok(week.ink.length > 0 && week.ink.every(Boolean), `${tag}: on an amber card, the time is in the card's ink (${week.ink})`);
      ok(week.contrast >= 4.5, `${tag}: the time reaches 4.5:1 on every card (${week.contrast.toFixed(2)})`);
      ok(week.selContrast >= 4.5, `${tag}: the time reaches 4.5:1 on every card's hover step too (${week.selContrast.toFixed(2)})`);
      ok(/working in the last 7 days$/.test(week.tip) && /working in the last 7 days/.test(week.aria), `${tag}: the tip and the card's label say it in words (${week.tip})`);
      await shot("cards");
      // One filter at a time.
      await page.click("#pinf");
      await page.waitForTimeout(700);
      const both = [await page.getAttribute("#pinf", "aria-pressed"), await page.getAttribute("#maf", "aria-pressed"), await page.locator("#week .ma-b:visible").count()];
      ok(both.join() === "true,false,0", `${tag}: Pinned turns Most active off (${both})`);
      await page.click("#maf");
      await page.waitForTimeout(700);
      ok((await page.getAttribute("#pinf", "aria-pressed")) === "false" && (await page.getAttribute("#maf", "aria-pressed")) === "true", `${tag}: and Most active turns Pinned off`);
      await page.reload();
      await page.locator("#week .card .ma-b:visible").first().waitFor();
      ok((await page.getAttribute("#maf", "aria-pressed")) === "true" && (await page.locator("#week .card:visible, #week .hrow:visible").count()) === 10, `${tag}: the filter is kept for next time`);
      // All Sessions: the same 10 as rows, most first, from the server.
      await page.evaluate(() => (document.querySelector('[data-view="history"]') as HTMLElement).click());
      await page.waitForSelector("#history .hrow .ma-b");
      await page.waitForTimeout(500);
      const rows = await page.evaluate(() => {
        const amber = [...document.querySelectorAll("#history .hrow.live:is(.s-waiting, .s-asks)")];
        const ink = (e: Element) => getComputedStyle(e).color;
        return {
          n: document.querySelectorAll("#history .hrow").length,
          times: [...document.querySelectorAll("#history .group")].map((g) => [...g.querySelectorAll(".hrow")].map((r) => r.querySelector(".ma-b")?.textContent ?? "")),
          heads: [...document.querySelectorAll("#history .group-head > span:not(.count)")].map((h) => h.textContent),
          inside: [...document.querySelectorAll("#history .hrow")].every((r) => { const b = r.querySelector(".ma-b")!.getBoundingClientRect(), x = r.getBoundingClientRect(); return b.right <= x.right && b.left >= x.left; }),
          // An amber row: its scheduled-run icon, its time working and its other icons in its ink, never the plain rows' gray.
          amber: amber.map((r) => [...r.querySelectorAll(".hsched, .ma-b, .hicon, .tag.name svg.i")].map((e) => [ink(e), [ink(r.querySelector(".htitle")!), ink(r.querySelector(".htime")!)].includes(ink(e))])),
          hsched: amber.some((r) => r.querySelector(".hsched")),
        };
      });
      ok(rows.n === 10 && rows.times.every(desc) && rows.inside && !rows.heads.includes("Most active"),
        `${tag}: All Sessions shows the 10 as its usual rows by day, most first in each, each with its time (${JSON.stringify(rows.times)})`);
      ok(rows.hsched && rows.amber.flat().every((x: any) => x[1]), `${tag}: an amber row's icons are in its ink (${JSON.stringify(rows.amber)})`);
      ok(!(await content(page)).sideways, `${tag}: All Sessions with the filter: nothing spills sideways`);
      await shot("history");
      await page.evaluate(() => (document.querySelector('[data-view="week"]') as HTMLElement).click());
      await page.click("#maf");
      await page.waitForTimeout(500);
      ok((await page.locator("#week .ma-b:visible").count()) === 0 && (await page.locator("#week .card:visible, #week .hrow:visible").count()) > 10,
        `${tag}: off again, every session is back and no time shows`);
      await page.close();
    }

    // Nothing counted yet: the stream and History serve the demo's state without any time.
    {
      const plain = await (await fetch(`${base}/api/state`)).json();
      for (const x of plain.sessions) delete x.worked;
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
      await catchOpens(page);
      await page.route("**/api/stream", (r: any) => r.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: `retry: 600000\ndata: ${JSON.stringify(plain)}\n\n` }));
      await page.route("**/api/history**", (r: any) => r.request().url().includes("active=1") ? r.fulfill({ json: { total: 0, sessions: [] } }) : r.continue());
      await page.addInitScript(() => { try { localStorage.setItem("csm-active-only", "1"); } catch {} });
      await page.goto(base + "/");
      await page.waitForSelector("#week .quiet.maq");
      ok((await page.locator("#week .quiet.maq").textContent()) === "Nothing counted yet. Sessions show here once Claude has worked in them." && (await page.locator("#week .card:visible, #week .hrow:visible").count()) === 0,
        "most active, nothing counted: Last 7 Days says so in a quiet line");
      await page.screenshot({ path: join(OUT, "tall-most-empty.png") });
      await page.evaluate(() => (document.querySelector('[data-view="history"]') as HTMLElement).click());
      await page.waitForSelector("#history .empty-state h3");
      ok((await page.locator("#history .empty-state h3").textContent()) === "Nothing counted yet", "most active, nothing counted: All Sessions says so");
      await page.screenshot({ path: join(OUT, "tall-most-history-empty.png") });
      await page.evaluate(() => { try { localStorage.removeItem("csm-active-only"); } catch {} });
      await page.close();
    }

    // The week at its reset: the old week drains into the new one as ONE level on one clock
    // (--ease-inertial, about 1.4 s for 74 points), in the tile and in the compact view's strip.
    // Every frame: at most one day part full, none filled above it, the figure going down with
    // the level, the column in place. A reading of the new week mid-roll only moves where it
    // lands. Reduce Motion: no travel. A stand-in for the stream stays connected (a served one ends,
    // and the page's Offline banner would move the column) and hands the page the week before, then after.
    {
      const demo = await (await fetch(`${base}/api/state`)).json();
      const T = Date.now(), NEW = T - 60_000 + 7 * 864e5; // the new week began a minute ago
      const state = (pct: number, resets: number, rolled = false) => ({ ...demo, now: Date.now(), usage: { ...demo.usage, week: { pct, resets, samples: [], ...(rolled ? { rolled: true } : {}) } } });
      const run = async (tag: string, viewport: any, o: { still?: boolean; reading?: boolean } = {}) => {
        const page = await browser.newPage({ viewport, deviceScaleFactor: 2, reducedMotion: o.still ? "reduce" : "no-preference" });
        await catchOpens(page);
        const send = (s: object) => page.evaluate((d: string) => (window as any).__es.onmessage({ data: d }), JSON.stringify(s));
        // Every frame: which of the two shows, each day's share filled, the figure, the days' box.
        await page.addInitScript(() => {
          (window as any).EventSource = function () { const e = { close() {}, addEventListener() {} }; (window as any).__es = e; return e; };
          const f: any[] = ((window as any).__f = []);
          const tick = (t: number) => {
            const el = [document.querySelector("#week .meter"), document.querySelector("#week .wstrip")].find((x: any) => x && !x.hidden && x.offsetParent !== null) as HTMLElement | undefined;
            if (!el) f.push({ t, none: true });
            else {
              const tall = el.classList.contains("meter");
              const len = (x: Element | null) => x ? (tall ? x.getBoundingClientRect().height : x.getBoundingClientRect().width) : 0;
              const fills = [...el.querySelectorAll(tall ? ".m-seg" : ".ws-seg")].map((seg) => Math.round(((len(seg.querySelector("b")) + len(seg.querySelector("i"))) / len(seg)) * 1000) / 1000);
              const days = el.querySelector(tall ? ".m-week" : ".ws-days")!.getBoundingClientRect();
              f.push({ t, tall, rolling: el.classList.contains("rolling"), line: !!el.querySelector(".week-roll-now"), fig: Number(el.querySelector(tall ? ".m-pct" : ".ws-fig")!.textContent!.replace(/\D/g, "")), fills, box: [days.left, days.top, days.width, days.height].map(Math.round).join() });
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        await page.goto(base + "/");
        await page.waitForFunction(() => (window as any).__es?.onmessage);
        await page.evaluate(() => (window as any).__es.onopen?.());
        await send(state(74, T + 30 * 60_000));
        const target = viewport.width < 640 ? "#week .wstrip" : "#week .meter";
        await page.waitForSelector(target);
        await page.waitForTimeout(1600); // the first fill in, done
        await send(state(0, NEW, true));
        if (o.reading) { await page.waitForTimeout(300); await send(state(1, NEW, true)); }
        if (o.still) await page.waitForFunction(() => (window as any).__f.some((x: any) => x.fig === 0), null, { timeout: 8000 });
        else {
          await page.waitForFunction(() => (window as any).__f.some((x: any) => x.rolling), null, { timeout: 8000 });
          await page.waitForTimeout(450);
          await page.locator(target).screenshot({ path: join(OUT, `${tag.replace(/\W+/g, "-")}-mid.png`) });
          await page.waitForFunction(() => { const f = (window as any).__f, i = f.findIndex((x: any) => x.rolling); return i >= 0 && f.slice(i).some((x: any) => x.rolling === false); }, null, { timeout: 8000 });
        }
        await page.waitForTimeout(800);
        await page.locator(target).screenshot({ path: join(OUT, `${tag.replace(/\W+/g, "-")}-landed.png`) });
        const f = await page.evaluate(() => (window as any).__f);
        const first = f.findIndex((x: any) => x.rolling), lastRoll = f.findLastIndex((x: any) => x.rolling);
        const before = f.filter((x: any) => !x.none && x.fig === 74 && !x.rolling).at(-1);
        const end = f.at(-1);
        const after = await page.evaluate((sel: string) => { const el = document.querySelector(sel)!; return { now: !!el.querySelector(".m-now, .ws-now"), words: el.querySelector(".m-reset, .ws-say")?.textContent ?? "" }; }, target);
        const landsAt = o.reading ? 1 : 0;
        if (o.still) {
          ok(first === -1 && end.fig === 0 && !!before && end.box.split(",").slice(0, 2).join() === before.box.split(",").slice(0, 2).join() && f.slice(f.findIndex((x: any) => !x.none)).every((x: any) => !x.none) && after.now && after.words.includes("Resets"),
            `${tag}: the new week is drawn at once, nothing travels, the column stays put (${JSON.stringify({ first, fig: end.fig, box: [before?.box, end.box], after })})`);
          await page.close();
          return;
        }
        const r = f.slice(first, lastRoll + 1);
        const T0 = r[0].t, ms = r.at(-1).t - T0;
        const dropAt = (q: number) => { const x = r.find((y: any) => y.t - T0 >= q * ms); return x ? (74 - x.fig) / (74 - landsAt) : null; };
        const oneLevel = r.every((x: any) => x.fills.filter((v: number) => v > 0.03 && v < 0.97).length <= 1 && x.fills.every((v: number, d: number) => d === 0 || v <= x.fills[d - 1] + 0.03));
        const tracks = r.every((x: any) => Math.abs((x.fills.reduce((a: number, b: number) => a + b, 0) / 7) * 100 - x.fig) <= 3);
        const later = f.slice(first);
        const downOnly = later.filter((x: any) => !x.none).every((x: any, i: number, a: any[]) => i === 0 || x.fig <= a[i - 1].fig);
        ok(r.length > 20 && r.every((x: any) => x.rolling) && oneLevel && tracks,
          `${tag}: the week drains as one level: each frame at most one day part full and none filled above it, the figure reading the level (${r.length} frames)`);
        // At landing the new words may take another line (in the tile) or another width (in the
        // strip), and the days give or take that room; they keep their corner.
        const near = (a: string, b: string) => a.split(",").slice(0, 2).every((v, i) => Math.abs(Number(v) - Number(b.split(",")[i])) <= 1);
        ok(downOnly && later.every((x: any) => !x.none) && r.every((x: any) => x.box === before?.box) && near(end.box, before?.box ?? ""),
          `${tag}: the figure only goes down, the column never goes away and its days don't move (${JSON.stringify({ box: before?.box, boxes: [...new Set(later.map((x: any) => x.box))] })})`);
        ok(ms > 1150 && ms < 1650 && (dropAt(0.2) ?? 1) < 0.12 && Math.abs((dropAt(0.5) ?? 0) - 0.5) < 0.15,
          `${tag}: on the inertial curve, about 1.4 s, slow to start, half the drop at half the time (${Math.round(ms)} ms; ${JSON.stringify([dropAt(0.2), dropAt(0.5), dropAt(0.8)].map((v) => v == null ? v : Math.round(v * 100)))}% done at a fifth, a half, four fifths)`);
        ok(!end.rolling && !end.line && end.fig === landsAt && end.fills.every((v: number) => v <= (landsAt ? 0.1 : 0.01)) && after.now && after.words.includes("Resets"),
          `${tag}: it lands on the new week: ${landsAt}%, the blue line back in its day, the new words in (${JSON.stringify({ fig: end.fig, fills: end.fills, after })})`);
        await page.close();
      };
      await run("reset, tile", { width: 1280, height: 900 });
      await run("reset, tile, a reading mid-roll", { width: 1280, height: 900 }, { reading: true });
      await run("reset, strip", { width: 560, height: 900 });
      await run("reset, tile, Reduce Motion", { width: 1280, height: 900 }, { still: true });
    }

    // The week's usage: a click opens its card and leaves the focus where it was, in the tile, in
    // the compact strip and in the header's small version (another view). Before, a click focused
    // it, the focus stayed after the pointer left, and a later key (Escape) lit its ring.
    {
      for (const [tag, viewport, sel, other] of [
        ["usage, tile", { width: 1280, height: 900 }, "#week .meter", false],
        ["usage, strip", { width: 560, height: 900 }, "#week .wstrip", false],
        ["usage, header", { width: 1280, height: 900 }, "#usage", true],
      ] as const) {
        const page = await browser.newPage({ viewport });
        await catchOpens(page);
        await page.goto(base + "/");
        await page.waitForSelector("#week .card");
        if (other) { await page.evaluate(() => (document.querySelector('[data-view="history"]') as HTMLElement).click()); await page.waitForSelector("#usage:not([hidden])"); }
        await page.locator(sel).click();
        await page.waitForTimeout(150);
        const clicked = await page.evaluate((sel: string) => ({ focused: document.activeElement === document.querySelector(sel), open: document.getElementById("ucard")!.classList.contains("open") }), sel);
        await page.mouse.move(4, viewport.height - 4);
        await page.waitForTimeout(250);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(100);
        const after = await page.evaluate((sel: string) => ({ ring: document.querySelector(sel)!.matches(":focus-visible"), open: document.getElementById("ucard")!.classList.contains("open") }), sel);
        ok(!clicked.focused && clicked.open && !after.ring && !after.open,
          `${tag}: a click opens the card at once without taking the focus; off it and a key later, no ring (${JSON.stringify({ clicked, after })})`);
        await page.locator(sel).focus();
        await page.waitForTimeout(100);
        const keyed = await page.evaluate((sel: string) => ({ focused: document.activeElement === document.querySelector(sel), open: document.getElementById("ucard")!.classList.contains("open") }), sel);
        ok(keyed.focused && keyed.open, `${tag}: reached from the keyboard, it still takes the focus and opens the card (${JSON.stringify(keyed)})`);
        await page.close();
      }
    }

    // In the app: no toggle in the page; the toolbar's is told, and drives it.
    {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await catchOpens(page);
      await page.addInitScript(() => {
        (window as any).__sent = [];
        (window as any).webkit = { messageHandlers: { strip: { postMessage: (m: any) => (window as any).__sent.push(JSON.parse(JSON.stringify(m))) } } };
      });
      await page.goto(base + "/?embed");
      await page.waitForSelector("#week .card");
      await settle(page);
      const sent = () => page.evaluate(() => (window as any).__sent.filter((m: any) => m.active || m.pinned));
      ok(!(await page.locator("#maf").isVisible()), "most active, in the app: no toggle in the page");
      ok((await sent()).some((m: any) => m.active && m.active.on === false), "most active, in the app: the page tells the app the filter on load");
      await page.evaluate(() => (window as any).csm.pinnedOnly(true));
      await page.waitForTimeout(300);
      await page.evaluate(() => (window as any).csm.activeOnly(true));
      await page.waitForTimeout(800);
      const got = await sent();
      const lastPinned = got.filter((m: any) => m.pinned).at(-1)?.pinned, lastActive = got.filter((m: any) => m.active).at(-1)?.active;
      ok((await page.locator("#week .card:visible, #week .hrow:visible").count()) === 10 && lastActive?.on === true && lastPinned?.on === false,
        `most active, in the app: activeOnly(true) filters, says so, and says Pinned is off (${JSON.stringify([lastActive, lastPinned])})`);
      await page.screenshot({ path: join(OUT, "app-most.png") });
      await page.evaluate(() => (window as any).csm.activeOnly(false));
      await page.waitForTimeout(300);
      ok((await sent()).filter((m: any) => m.active).at(-1)?.active?.on === false, "most active, in the app: activeOnly(false) turns it off");
      await page.close();
    }
  }

  // Cloud sessions (with --edge the demo writes a made-up Claude app cache: three cloud sessions
  // and a local one the server leaves out). Each is a card in Active with a solid cloud after
  // its state, in the tag's ink (beside the time in the compact view, where the tag goes); the
  // cache's words under the title; the repository or No repo, the branch and "Synced 3m ago"
  // on one line in the foot, inside the card; no pin, answers, pencil, mic or Allow. The one
  // waiting on you is amber and counted in the header; the tooltip says where it runs, how it
  // acts and where it started; a click or ⌘↩ opens it in the Claude app. In every window size.
  {
    const CLOUDS = [
      { title: "Triage the flaky integration tests", words: "", repo: "", branch: "", needs: true, tip: ["Started in the mobile app"] },
      { title: "Upgrade the image pipeline to the new encoder", words: "", repo: "image-service", branch: "c/encoder-upgrade", needs: false, tip: ["acme/image-service", "Auto mode"] },
      { title: "Write the release notes for 3.1", words: "", repo: "docs-site", branch: "c/release-notes-3-1", needs: false, tip: ["acme/docs-site"] },
    ];
    const st = (await (await fetch(`${base}/api/state`)).json()) as any;
    // The words under the title are the server's, as given.
    for (const w of CLOUDS) w.words = st.sessions.find((x: any) => x.kind === "cloud" && x.title === w.title)?.cloud?.words ?? "?";
    const cloudSids = st.sessions.filter((x: any) => x.kind === "cloud").map((x: any) => x.sid);
    ok(cloudSids.length === 3 && cloudSids.every((x: string) => x.startsWith("cloud:")),
      `cloud: the demo's three cloud sessions are in the state, and not its local one (${cloudSids.length})`);
    const att = (st.attention || []).find((a: any) => cloudSids.includes(a.sid));
    ok(!!att && att.words === "Answer in the Claude app", `cloud: the one waiting on you is in the attention list (${JSON.stringify(att)})`);
    const cloudOf = (c: any) => c.evaluate((el: HTMLElement) => {
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      const pad = { l: parseFloat(cs.paddingLeft), r: parseFloat(cs.paddingRight) };
      const shown = (x: Element | null) => !!x && (x as HTMLElement).getClientRects().length > 0 && getComputedStyle(x).visibility !== "hidden";
      const tagEl = el.querySelector(".top > .tag") as HTMLElement;
      const mark = el.querySelector(".top > .tag .cloud-mark svg") as SVGElement | null;
      const at = el.querySelector(".time .cloud-at svg") as SVGElement | null;
      const vis = shown(mark) ? mark : shown(at) ? at : null;
      const tags = el.querySelector(":scope > .tags") as HTMLElement | null;
      const parts = tags && shown(tags) ? [...tags.children].filter(shown).map((x) => {
        const b = x.getBoundingClientRect();
        return { cls: (x as HTMLElement).className, text: (x as HTMLElement).innerText.trim(), mid: b.top + b.height / 2, left: b.left, right: b.right, font: getComputedStyle(x).fontFamily };
      }) : [];
      const inside = [...el.querySelectorAll("*")].filter(shown).every((x) => { const b = x.getBoundingClientRect(); return b.width === 0 || (b.right <= r.right + 0.5 && b.left >= r.left - 0.5 && b.bottom <= r.bottom + 0.5); });
      return {
        cls: el.className, tag: shown(tagEl) ? tagEl.innerText.trim() : "", mark: vis ? { fill: getComputedStyle(vis.querySelector("path")!).fill, stroke: getComputedStyle(vis.querySelector("path")!).stroke, color: getComputedStyle(vis).color, ink: getComputedStyle(shown(tagEl) ? tagEl : el.querySelector(".time")!).color, inTag: vis === mark } : null,
        detail: (el.querySelector(".detail") as HTMLElement).innerText.trim(), parts, inside, ago: (el.querySelector(".time .ago") as HTMLElement).innerText.trim(),
        contentRight: r.right - pad.r, height: r.height, bg: cs.backgroundColor,
        none: !el.querySelector("[data-pin], [data-mic], [data-type], [data-permit], [data-answer], .ans, .say-b"),
        gap: !!el.querySelector(".pin-b.gap"), tip: el.title, aria: el.getAttribute("aria-label") ?? "",
        sideways: document.documentElement.scrollWidth > innerWidth + 1,
      };
    });
    for (const size of SIZES) for (const mode of ["", "?embed"]) {
      if (mode && size.name !== "tall" && size.name !== "narrow") continue;
      const tag = `cloud, ${size.name}${mode ? " in the app" : ""}`;
      const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
      await catchOpens(page);
      await page.goto(base + "/" + mode);
      await page.waitForSelector('#week .card[data-sid^="cloud:"]');
      await settle(page);
      const wide = size.width >= 640, strip = size.width < 300;
      ok((await page.locator('#week .card[data-sid^="cloud:"]').count()) === 3, `${tag}: three cloud cards in Active`);
      // A local card's height and an amber one's color, to compare with.
      const ref = await page.evaluate(() => {
        const local = [...document.querySelectorAll("#week .grid > .card:not([data-sid^='cloud:'])")] as HTMLElement[];
        const amber = local.find((c) => c.matches(".asks:not(.stale)"));
        return { h: local[0]?.getBoundingClientRect().height ?? 0, amber: amber ? getComputedStyle(amber).backgroundColor : "" };
      });
      for (const want of CLOUDS) {
        const c = card(page, want.title);
        await c.scrollIntoViewIfNeeded();
        await page.mouse.move(1, 1);
        await settle(page);
        const g = await cloudOf(c);
        const name = `${tag}, "${want.title}"`;
        ok(!!g.mark && g.mark.fill !== "none" && g.mark.stroke === "none" && g.mark.color === g.mark.ink && g.mark.inTag === wide,
          `${name}: a solid cloud in the ${wide ? "state tag" : "time"}, in its ink (${JSON.stringify(g.mark)})`);
        if (wide) ok(g.tag === (want.needs ? "Needs you" : want.title.startsWith("Upgrade") ? "Working" : "Done"), `${name}: its state's words before the cloud (${g.tag})`);
        ok(g.detail === want.words, `${name}: the cache's words under the title (${g.detail})`);
        // Its time: how long it has waited on you, or when the cache saw it change.
        ok(want.needs ? /^\d+m$/.test(g.ago) : want.title.startsWith("Upgrade") ? /^updated \d+m ago$/.test(g.ago) : /^\d+m ago$/.test(g.ago), `${name}: its time says ${g.ago}`);
        ok(g.none && g.gap, `${name}: no pin, answers, pencil, mic or Allow; the pin's place kept`);
        ok(g.inside && !g.sideways, `${name}: everything inside the card, nothing sideways`);
        if (wide) ok(Math.abs(g.height - ref.h) < 1, `${name}: a local card's height (${g.height}, ${ref.h})`);
        ok(want.needs ? g.cls.includes("asks") && !g.cls.includes("stale") && (!ref.amber || g.bg === ref.amber) : !g.cls.includes("asks"),
          `${name}: ${want.needs ? "amber, as a local card that needs you" : "not amber"} (${g.cls}, ${g.bg})`);
        ok(g.tip.startsWith("A cloud session") && g.tip.endsWith("Opens in the Claude app") && want.tip.every((w) => g.tip.includes(w)), `${name}: the tooltip (${JSON.stringify(g.tip)})`);
        ok(g.aria.includes("Cloud session") && g.aria.includes(want.words.split(" · ")[0]), `${name}: VoiceOver hears a cloud session and its words`);
        if (strip) { ok(g.parts.length === 0, `${name}: no foot in a strip`); continue; }
        const texts = g.parts.map((p: any) => p.text);
        const asof = g.parts.at(-1);
        ok(JSON.stringify(texts.slice(0, -1)) === JSON.stringify(want.repo ? [want.repo, want.branch] : ["No repo"]) && /^Synced (just now|\d+m ago)$/.test(asof?.text ?? ""),
          `${name}: the foot says ${want.repo ? "its repository and branch" : "No repo"}, then when it synced (${JSON.stringify(texts)})`);
        ok(g.parts.every((p: any) => Math.abs(p.mid - g.parts[0].mid) <= 1.5) && Math.abs(asof.right - g.contentRight) <= 1 && g.parts.every((p: any, i: number) => i === 0 || p.left >= g.parts[i - 1].right),
          `${name}: the foot on one line, the sync time at the right edge (${JSON.stringify(g.parts.map((p: any) => [Math.round(p.mid), Math.round(p.left), Math.round(p.right)]))}, ${Math.round(g.contentRight)})`);
        if (want.repo) ok(/mono/i.test(g.parts[0].font) && /mono/i.test(g.parts[1].font), `${name}: the repository and branch in monospace`);
      }
      await page.screenshot({ path: join(OUT, `${size.name}${mode ? "-app" : ""}-cloud.png`) });
      // The header counts the one waiting on you with the rest.
      const n = (await (await fetch(`${base}/api/state`)).json() as any).needs;
      const head = await page.locator('#counts [data-pop="needs"]').getAttribute("aria-label");
      ok(head === `${n} ${n === 1 ? "needs you" : "need you"}`, `${tag}: the header's count includes it (${head}, ${n})`);
      // A click, and ⌘↩ on a focused card, open it in the Claude app.
      const up = card(page, CLOUDS[1].title), sid = await sidOf(up);
      ok(await opensFor(page, sid, () => up.click()), `${tag}: a click opens the cloud session (${sid})`);
      await up.focus();
      ok(await opensFor(page, sid, () => page.keyboard.press("Meta+Enter")), `${tag}: ⌘↩ opens it`);
      await page.close();
    }
    // A cloud session older than Active's window is a row of the rest of the week: its solid
    // cloud beside its time, its repository, no pin. The page gets the demo's state with the
    // release notes three hours older, through a stand-in for its stream.
    for (const size of [SIZES[0], SIZES[3]]) {
      const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
      await catchOpens(page);
      await page.addInitScript(() => { (window as any).EventSource = function () { const e = { close() {}, addEventListener() {} }; (window as any).__es = e; return e; }; });
      await page.goto(base + "/");
      await page.waitForFunction(() => (window as any).__es?.onmessage);
      await page.evaluate(() => (window as any).__es.onopen?.());
      const now = (await (await fetch(`${base}/api/state`)).json()) as any;
      const old = now.sessions.find((x: any) => x.kind === "cloud" && x.title === CLOUDS[2].title);
      old.last = old.since = Date.now() - 3 * 36e5;
      await page.evaluate((d: string) => (window as any).__es.onmessage({ data: d }), JSON.stringify({ ...now, now: Date.now() }));
      const row = page.locator("#week .hrow", { has: page.locator(".htitle", { hasText: CLOUDS[2].title }) });
      await row.waitFor();
      await row.scrollIntoViewIfNeeded();
      await settle(page);
      const r = await row.evaluate((el: HTMLElement) => {
        const m = el.querySelector(".htime .hcloud svg") as SVGElement | null, t = el.querySelector(".htime .ht") as HTMLElement;
        const mb = m?.getBoundingClientRect(), tb = t.getBoundingClientRect();
        return { mark: m && mb!.width > 0 ? getComputedStyle(m.querySelector("path")!).fill : "none", beside: !!mb && mb.right <= tb.left + 0.5 && Math.abs((mb.top + mb.bottom) / 2 - (tb.top + tb.bottom) / 2) <= 2,
          pin: !!el.querySelector("[data-pin]"), tip: el.title, aria: el.getAttribute("aria-label") ?? "", folder: (el.querySelector(".tag.name") as HTMLElement | null)?.innerText.trim() ?? "" };
      });
      ok(r.mark !== "none" && r.beside && !r.pin && r.tip.startsWith("A cloud session in acme/docs-site") && r.aria.includes("Cloud session") && (size.width < 300 || r.folder === "docs-site"),
        `cloud, a row in ${size.name}: a solid cloud beside its time, its repository, no pin (${JSON.stringify(r)})`);
      await page.screenshot({ path: join(OUT, `${size.name}-cloud-row.png`) });
      await page.close();
    }
    // A working cloud session that won't open a draft PR has no words under its title: its card
    // keeps a local card's height, its top line and foot, with nothing out of place. The page gets
    // the demo's state with that setting gone, through the stand-in stream, in every window size.
    for (const size of SIZES) {
      const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
      await catchOpens(page);
      await page.addInitScript(() => { (window as any).EventSource = function () { const e = { close() {}, addEventListener() {} }; (window as any).__es = e; return e; }; });
      await page.goto(base + "/");
      await page.waitForFunction(() => (window as any).__es?.onmessage);
      await page.evaluate(() => (window as any).__es.onopen?.());
      const now = (await (await fetch(`${base}/api/state`)).json()) as any;
      const up = now.sessions.find((x: any) => x.kind === "cloud" && x.title === CLOUDS[1].title);
      up.cloud = { ...up.cloud, draftPr: false, words: "" };
      await page.evaluate((d: string) => (window as any).__es.onmessage({ data: d }), JSON.stringify({ ...now, now: Date.now() }));
      const c = card(page, CLOUDS[1].title);
      await c.waitFor();
      await c.scrollIntoViewIfNeeded();
      await page.mouse.move(1, 1);
      await settle(page);
      const h = await page.evaluate(() => {
        const local = document.querySelector("#week .grid > .card:not([data-sid^='cloud:'])") as HTMLElement | null;
        return local?.getBoundingClientRect().height ?? 0;
      });
      const g = await cloudOf(c);
      const name = `cloud, ${size.name}, working with no draft PR`;
      ok(g.detail === "", `${name}: nothing under the title (${JSON.stringify(g.detail)})`);
      ok(/^updated \d+m ago$/.test(g.ago) && !!g.mark, `${name}: its time and its cloud as before (${g.ago})`);
      ok(g.inside && !g.sideways, `${name}: everything inside the card, nothing sideways`);
      if (size.width >= 640) ok(Math.abs(g.height - h) < 1, `${name}: a local card's height (${g.height}, ${h})`);
      if (size.width >= 300) ok(g.parts.length === 3 && /^Synced /.test(g.parts.at(-1).text), `${name}: its foot as before (${JSON.stringify(g.parts.map((p: any) => p.text))})`);
      await c.screenshot({ path: join(OUT, `${size.name}-cloud-no-pr.png`) });
      await page.close();
    }
  }

  // The rest changes the demo's sessions for good, so it runs once, in the app's window and
  // in the compact view.
  for (const size of [{ name: "wide", width: 1280, height: 900 }, { name: "compact", width: 600, height: 900 }]) {
    const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
    await catchOpens(page);
    await page.goto(base + "/?embed");
    const tag = size.name;
    const shot = (what: string) => page.screenshot({ path: join(OUT, `${size.name}-app-${what}.png`) });
    await footIs(page, SEND, ".ans .pri");
    const send = card(page, SEND);
    const sid = await sidOf(send);
    const h = (await measure(send)).h;

    // ⌘↩ on the focused card gives its first answer, at once.
    await send.focus();
    const n = opened.length;
    await page.keyboard.press("Meta+Enter");
    await footIs(page, SEND, ".sentline");
    ok(opened.length === n && (await send.locator(".detail").textContent())!.includes("Publish now"), `${tag}: ⌘↩ sends the first answer`);
    await footIs(page, SEND, ".ans .pri");
    ok((await measure(send)).h === h, `${tag}: its turn over, it asks again, the same height`);

    // A 409 (its mod went away in the meantime) opens the session instead.
    await page.route("**/api/answer/*", (r: any) => r.fulfill({ status: 409 }), { times: 1 });
    ok(await opensFor(page, sid, () => send.locator(".ans .sec").click()), `${tag}: an answer the server refuses opens the session`);
    ok(!(await send.locator(".sentline").count()), `${tag}: and the card still asks`);

    if (size.name === "wide") {
      // Sent and picked up: the mod takes it at once, and the session starts working.
      await send.locator(".ans .sec").click();
      await footIs(page, SEND, ".sentline");
      await page.waitForFunction((t: string) => [...document.querySelectorAll("#week .card")]
        .find((c) => c.querySelector(".title")?.textContent === t)?.querySelector(".sentline")?.textContent?.includes("working on it")
        || [...document.querySelectorAll("#week .card.working:not(.sent)")].some((c) => c.querySelector(".title")?.textContent === t), SEND, { timeout: 10_000 });
      await shot("answer-going");
      await page.waitForSelector(`#week .card.working:not(.sent)[data-sid="${sid}"]`, { timeout: 10_000 });
      ok(true, `${tag}: the session picks it up and works on it`);
      await shot("answer-picked-up");
    }

    // ⌘↩ on a permission's card opens the session; no key allows.
    {
      const pc = card(page, PERMIT);
      const psid = await sidOf(pc);
      await footIs(page, PERMIT, ".ans.permit .pri");
      let posted = 0;
      const count = (r: any) => { if (r.url().includes("/api/permission/")) posted++; };
      page.on("request", count);
      await pc.focus();
      ok(await opensFor(page, psid, () => page.keyboard.press("Meta+Enter")), `permit: ${tag}: ⌘↩ on a permission's card opens the session`);
      await page.waitForTimeout(300);
      page.off("request", count);
      ok(posted === 0 && (await pc.locator(".ans.permit").count()) === 1, `permit: ${tag}: and allows nothing`);
      // Refused (settled in the meantime): the click opens the session instead.
      await page.route("**/api/permission/*/decide", (r: any) => r.fulfill({ status: 409 }), { times: 1 });
      ok(await opensFor(page, psid, () => pc.locator(".ans.permit .pri").click()), `permit: ${tag}: a decision the server refuses opens the session`);
      ok((await pc.locator(".ans.permit").count()) === 1, `permit: ${tag}: and the card still asks`);
    }
    // Not sent: the plugin asked once, then went away between two rounds, so your Allow waits
    // (Allowing…), then nothing took it: the card says so and needs you again.
    {
      const nc = card(page, NOPERMIT);
      const nsid = await sidOf(nc);
      if (size.name === "wide") {
        const nh = (await measure(nc)).h;
        await pluginFetch(`${base}/api/permission/${nsid}`, demoDir, { method: "POST", body: JSON.stringify({ id: "page-1", tool: "Bash", what: "git tag -a v3.1.0-rc.1 -m 'Release candidate 1'" }), signal: AbortSignal.timeout(300) }).catch(() => {});
        await footIs(page, NOPERMIT, ".ans.permit .pri");
        await nc.locator(".ans.permit .pri").click();
        await footIs(page, NOPERMIT, ".sentline:not(.failed)");
        const g = await measure(nc);
        ok(g.foot === "Allowing…" && /\bsent\b/.test(g.cls) && g.h === nh, `permit: ${tag}: while no mod has taken it, the card says Allowing… ("${g.foot}", ${g.h})`);
        await nc.scrollIntoViewIfNeeded();
        await shot("permit-sending");
        await footIs(page, NOPERMIT, ".sentline.failed");
        const f = await measure(nc), a = await askOf(nc);
        const st = (await (await fetch(`${base}/api/state`)).json()) as any;
        const ss = st.sessions.find((x: any) => x.sid === nsid);
        ok(/\bwaiting\b/.test(f.cls) && !/\bsent\b/.test(f.cls) && f.foot.startsWith("Couldn't send") && a.tag === "Needs you" && a.has && f.h === nh && !f.spill
          && ss.needsYou === true && a.aria.includes("Couldn't send your answer"),
          `permit: ${tag}: a decision nothing took says so, Needs you again ("${f.foot}", ${f.h})`);
        await shot("permit-failed");
        ok(await opensFor(page, nsid, () => nc.locator(".sentline [data-open-sid]").click()), `permit: ${tag}: its Open opens the session`);
        ok(await opensFor(page, nsid, () => nc.locator(".title").click()), `permit: ${tag}: and so does a click on the card`);
      } else {
        await footIs(page, NOPERMIT, ".sentline.failed");
        const f = await measure(nc);
        ok(f.footIn && !f.spill, `permit: ${tag}: the not-sent row fits`);
        await nc.scrollIntoViewIfNeeded();
        await shot("permit-failed");
      }
    }

    // Not sent: its mod asked once and went away, so nothing took it. The card needs you again.
    const nomod = card(page, NOMOD);
    const nsid = await sidOf(nomod);
    if (size.name === "wide") {
      await pluginFetch(`${base}/api/answer/${nsid}/next`, demoDir, { signal: AbortSignal.timeout(300) }).catch(() => {});
      await page.waitForFunction((s: string) => !document.querySelector(`#week .card[data-sid="${s}"] .a-b.opens`), nsid, { timeout: 10_000 });
      const nh = (await measure(nomod)).h;
      await nomod.locator(".ans .pri").click();
      await footIs(page, NOMOD, ".sentline:not(.failed)");
      ok((await nomod.locator(".sentline").textContent())?.trim() === "Sending…", `${tag}: while no mod has taken it, the card says Sending…`);
      await footIs(page, NOMOD, ".sentline.failed");
      const f = await measure(nomod);
      ok(/\basks\b/.test(f.cls) && !/\bsent\b/.test(f.cls) && f.foot.startsWith("Couldn't send") && f.h === nh && !f.spill,
        `${tag}: an answer nothing took says so, Needs you again ("${f.foot}", ${f.h})`);
      await shot("answer-failed");
      ok(await opensFor(page, nsid, () => nomod.locator(".sentline [data-open-sid]").click()), `${tag}: its Open opens the session`);
    } else {
      // The compact view's rows with the not-sent card, its sent card and the answers.
      await footIs(page, NOMOD, ".sentline.failed");
      const f = await measure(nomod);
      ok(f.footIn && !f.spill, `${tag}: the not-sent row fits`);
      await nomod.scrollIntoViewIfNeeded();
      await shot("answer-failed");
      const app = card(page, APP);
      const ah = (await measure(app)).h;
      await app.locator(".ans .sec").click();
      await footIs(page, APP, ".sentline");
      ok((await measure(app)).h === ah, `${tag}: a sent row keeps its height (${ah})`);
      await app.scrollIntoViewIfNeeded();
      await shot("answer-sent");
      await footIs(page, APP, ".ans .pri");
    }
    await page.close();
  }

  // The week's usage doesn't move while Active's cards scroll by, and leaves with Active.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 560 }, deviceScaleFactor: 2 });
    await page.goto(base + "/?embed");
    await page.waitForSelector("#week .card");
    await page.waitForSelector(".abody > .meter:not([hidden])");
    await settle(page);
    const at = () => page.evaluate(() => {
      const c = document.getElementById("content")!, m = document.querySelector(".abody > .meter") as HTMLElement;
      const body = m.parentElement!.getBoundingClientRect();
      return { top: Math.round(m.getBoundingClientRect().top - c.getBoundingClientRect().top), body: Math.round(body.bottom - c.getBoundingClientRect().top),
        h: Math.round(m.getBoundingClientRect().height), scrolled: Math.round(c.scrollTop) };
    });
    const start = await at();
    // Flush with the cards, the tile a box as tall as two cards: "This week"'s own line starts on
    // the first row's top edge and its last line's (the 5-hour window in the demo, then the reset
    // without it) ends on the second row's bottom edge, the letters inside, with the room the
    // line keeps over its capitals and under its baseline, like a card's text.
    const flush = await page.evaluate(() => {
      const m = document.querySelector(".abody > .meter") as HTMLElement;
      const rows = [...m.parentElement!.querySelectorAll(".grid > .card")].map((c) => c.getBoundingClientRect());
      const second = rows.find((r) => r.top > rows[0].bottom)!;
      // A baseline: an empty inline block sits its bottom on it. A capital's height: 1cap.
      const probe = (el: Element, h = "0") => {
        const p = document.createElement("span");
        p.style.cssText = `display:inline-block;width:0;height:${h};vertical-align:baseline`;
        el.append(p);
        const r = p.getBoundingClientRect();
        p.remove();
        return r;
      };
      // Where the line's box ends against the edge, and how far under the letters' baseline.
      const line = (box: Element, text: Element) => ({ bottom: box.getBoundingClientRect().bottom - second.bottom,
        under: box.getBoundingClientRect().bottom - probe(text).bottom });
      const five = m.querySelector(".m-five")!, reset = m.querySelector(".m-reset")!;
      const withFive = line(five, five.firstElementChild!), last = m.lastElementChild!.className;
      // The line above the 5-hour window, halfway between the reset's baseline and its capitals.
      const rule = five.getBoundingClientRect().top, caps = probe(five.firstElementChild!, "1cap").top;
      const half = { above: rule - probe(reset).bottom, below: caps - rule };
      const next = five.nextSibling;
      five.remove();
      m.getBoundingClientRect();
      const without = line(reset, reset);
      m.insertBefore(five, next);
      const lbl = m.querySelector(".m-lbl")!;
      const trim = (el: Element) => getComputedStyle(el).getPropertyValue("text-box-trim") || "none";
      return { top: lbl.getBoundingClientRect().top - rows[0].top, over: probe(lbl, "1cap").top - lbl.getBoundingClientRect().top,
        last, withFive, without, half, trim: [lbl, reset, five.firstElementChild!].map(trim).join(" ") };
    });
    const sits = (l: { bottom: number; under: number }) => Math.abs(l.bottom) < 0.5 && l.under > 2.5 && l.under < 4;
    ok(Math.abs(flush.top) < 0.5 && flush.over > 2.5 && flush.over < 4 && flush.last === "m-five" && sits(flush.withFive) && sits(flush.without) && flush.trim === "none none none",
      `the week's usage spans the first two rows: This week's line on their top (${flush.top.toFixed(1)}), its capitals ${flush.over.toFixed(1)} px inside; the last line's box on the second's bottom, its letters ${flush.withFive.under.toFixed(1)} px inside: the 5-hour line (${flush.withFive.bottom.toFixed(1)}), the reset without it (${flush.without.bottom.toFixed(1)}, ${flush.without.under.toFixed(1)} px)`);
    ok(Math.abs(flush.half.above - flush.half.below) < 0.6,
      `the line above the 5-hour window, halfway between the reset's baseline and its capitals (${flush.half.above.toFixed(1)}, ${flush.half.below.toFixed(1)})`);
    const room = start.body - start.top - start.h; // how far Active's cards go on below it
    ok(room > 60, `the demo's Active is taller than the usage tile (${room} px more)`);
    await page.evaluate((y: number) => document.getElementById("content")!.scrollTo({ top: y }), Math.min(room, 200));
    await settle(page);
    const mid = await at();
    ok(mid.top === start.top && mid.scrolled > 0, `scrolled ${mid.scrolled} px, the usage tile stays where it started (${start.top} → ${mid.top})`);
    await page.screenshot({ path: join(OUT, "meter-sticky.png") });
    const band = await page.evaluate(() => getComputedStyle(document.getElementById("content")!).overscrollBehaviorY);
    ok(band === "none", `the list doesn't rubber-band at its ends, so a flick to the top leaves the tile still (${band})`);
    await page.evaluate(() => document.getElementById("content")!.scrollTo({ top: 100_000 }));
    await settle(page);
    const end = await at();
    ok(end.top + end.h <= end.body + 1, `past Active, it goes with it (${end.top + end.h} ≤ ${end.body})`);
    await page.close();
  }

  // A window so short the count popover's list scrolls (it takes the height below its count):
  // its fades sit on its edges.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 260 }, deviceScaleFactor: 2 });
    await page.goto(base + "/?embed");
    await page.waitForSelector("#week .card");
    await page.locator("#counts [data-pop]").first().click();
    await page.waitForSelector("#pop.open");
    await settle(page);
    let p = await pop(page);
    ok(p.below && !p.up && p.down && p.downAt === 0, `a short window: the popover scrolls, a fade on its bottom edge (${p.downAt})`);
    await page.screenshot({ path: join(OUT, "popover-scrolls-top.png") });
    await page.evaluate(() => { const b = document.getElementById("pop")!; b.scrollTo({ top: Math.round((b.scrollHeight - b.clientHeight) / 2) }); });
    await settle(page);
    p = await pop(page);
    ok(p.up && p.down && p.upAt === 0 && Math.abs(p.downAt - Math.round(p.gap)) <= 1, `a short window, popover halfway: a fade on each edge (${p.upAt}, ${p.downAt})`);
    await page.screenshot({ path: join(OUT, "popover-scrolls-middle.png") });
    await page.evaluate(() => { const b = document.getElementById("pop")!; b.scrollTo({ top: b.scrollHeight }); });
    await settle(page);
    p = await pop(page);
    ok(p.up && !p.down, "a short window, popover at the end: a fade above, none below");
    await page.close();
  }

  // The header's counts are menus, as in a menu bar: a click opens one and closes it, it stays
  // open while the pointer goes elsewhere, pointing at the next count opens that one while one
  // is open, a click outside or Escape closes it, and "Show these cards" at its foot goes to those
  // cards. It takes the height the window has below its count, grows out of its count on a click
  // (at once from the keyboard), doesn't repeat its count, and its rows carry the cards' marks, on
  // one line. A wide, short 1568 × 324 window, then a narrow one where the counts are bare numbers.
  {
    const page = await browser.newPage({ viewport: { width: 1568, height: 324 } });
    await page.goto(base + "/?embed");
    await page.waitForSelector("#counts [data-pop]");
    const menu = () => page.evaluate(() => {
      const p = document.getElementById("pop")!, r = p.getBoundingClientRect(), a = document.querySelector("#counts [aria-expanded=true]") as HTMLElement | null;
      return { open: p.classList.contains("open"), kind: a?.dataset.pop ?? null, bottom: r.bottom, room: innerHeight - 8, fits: p.scrollHeight <= p.clientHeight + 1, found: document.querySelectorAll(".found").length,
        focus: (document.activeElement as HTMLElement)?.matches?.(".prow[data-all]") ? "all" : (document.activeElement as HTMLElement)?.matches?.(".prow") ? "row" : (document.activeElement as HTMLElement)?.dataset?.pop ?? "" };
    });
    const at = async (k: string) => { const b = (await page.locator(`#counts [data-pop="${k}"]`).boundingBox())!; return [b.x + b.width - 6, b.y + b.height / 2] as const; };
    const [nx, ny] = await at("needs"), [wx, wy] = await at("week");
    await page.mouse.move(nx, ny);
    await page.waitForTimeout(400);
    ok(!(await menu()).open, "counts: pointing at a count opens nothing");
    await page.mouse.click(nx, ny);
    await page.waitForTimeout(30);
    const grow = await page.evaluate(() => {
      const p = document.getElementById("pop")!, a = document.querySelector('#counts [data-pop="needs"]')!.getBoundingClientRect();
      return { moving: getComputedStyle(p).transform !== "none", enter: p.classList.contains("enter"), ox: parseFloat(p.style.left) + parseFloat(getComputedStyle(p).transformOrigin), from: a.left, to: a.right };
    });
    ok(grow.moving && grow.enter, "counts: a click grows the menu and brings its rows in");
    ok(grow.ox >= grow.from && grow.ox <= grow.to, `counts: it grows out of its count (${Math.round(grow.ox)} in ${Math.round(grow.from)}–${Math.round(grow.to)})`);
    await page.waitForTimeout(200);
    let m = await menu();
    ok(m.open && m.kind === "needs", "counts: a click opens its menu");
    const look = await page.evaluate(() => {
      const p = document.getElementById("pop")!, head = p.querySelector(".pop-head") as HTMLElement | null, c = document.querySelector('#counts [data-pop="needs"]')!;
      const marks = [...p.querySelectorAll(".prow[data-sid] .pi")].map((pi) => pi.firstElementChild as Element);
      const xs = marks.map((k) => { const q = k.getBoundingClientRect(); return q.left + q.width / 2; });
      return { head: !!head && getComputedStyle(head).display !== "none", tooltip: c.hasAttribute("title"), dots: marks.filter((k) => k.matches(".pdot")).length, spread: Math.max(...xs) - Math.min(...xs),
        foot: !!p.querySelector(".pop-foot .prow[data-all]"), gray: [...p.querySelectorAll(".prow .ps")].every((e) => getComputedStyle(e).color === getComputedStyle(p.querySelector(".prow .ps")!).color) };
    });
    ok(!look.head && !look.tooltip, "counts: the menu doesn't repeat its count: no head, no tooltip");
    ok(look.dots > 0, `counts: the rows that need you carry the card's beating dot (${look.dots})`);
    ok(look.spread <= 0.5, `counts: every mark sits on one line (${look.spread.toFixed(2)} px apart)`);
    ok(look.foot, "counts: Show these cards sits at the menu's foot");
    ok(look.gray, "counts: every row's second line is the same gray, whatever its state");
    ok(m.bottom <= m.room + 1, `counts: the menu stays inside the window (${Math.round(m.bottom)} ≤ ${m.room})`);
    await page.screenshot({ path: join(OUT, "counts-menu.png") });
    await page.mouse.move(700, 290, { steps: 6 });
    await page.waitForTimeout(400);
    ok((await menu()).open, "counts: the menu stays open when the pointer goes elsewhere");
    const [kx, ky] = await at("working");
    await page.mouse.move(kx, ky, { steps: 6 });
    await page.waitForTimeout(150);
    m = await menu();
    const calm = await page.evaluate(() => [...document.querySelectorAll("#pop .prow[data-sid] .pi")].filter((pi) => pi.firstElementChild?.matches(".calm")).length);
    ok(m.open && m.kind === "working", "counts: with a menu open, pointing at the next count opens that one");
    ok(calm > 0, `counts: the working rows carry the card's three dots (${calm})`);
    ok(!(await page.evaluate(() => document.getElementById("pop")!.classList.contains("enter"))), "counts: moving to the next count brings no rows in");
    await page.mouse.move(wx, wy, { steps: 6 });
    await page.waitForTimeout(150);
    m = await menu();
    ok(m.fits || Math.abs(m.bottom - m.room) <= 1, `counts: the 7 days menu takes the room below its count, to the window's edge (${Math.round(m.bottom)}, ${m.room})`);
    await page.mouse.click(wx, wy);
    await page.waitForTimeout(200);
    ok(!(await menu()).open, "counts: a second click closes it");
    await page.mouse.click(wx, wy);
    await page.waitForTimeout(150);
    await page.mouse.click(4, 4); // the window's corner: nothing there to open
    await page.waitForTimeout(200);
    ok(!(await menu()).open, "counts: a click outside closes it");
    await page.mouse.click(nx, ny);
    await page.waitForTimeout(150);
    await page.locator("#pop .prow[data-all]").click();
    await page.waitForTimeout(300);
    m = await menu();
    ok(!m.open && m.found > 1, `counts: "Show these cards" closes the menu and rings them (${m.found})`);
    await page.locator('#counts [data-pop="needs"]').focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(30);
    m = await menu();
    ok(m.open && m.focus === "row", "counts: Enter opens the menu on its first row");
    ok(await page.evaluate(() => getComputedStyle(document.getElementById("pop")!).transform === "none"), "counts: from the keyboard it opens at once, with no motion");
    await page.keyboard.press("ArrowDown");
    ok((await menu()).focus === "row", "counts: the down arrow moves to the next row");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    m = await menu();
    ok(!m.open && m.focus === "needs", "counts: Escape closes it and focus goes back to its count");
    // A narrow window: the counts are bare numbers, so the menu's head says what it is.
    await page.setViewportSize({ width: 560, height: 500 });
    await page.waitForTimeout(300);
    await page.locator('#counts [data-pop="needs"]').click();
    await page.waitForTimeout(250);
    ok(await page.evaluate(() => getComputedStyle(document.querySelector("#pop .pop-head")!).display !== "none"), "counts: where a count is a bare number, its menu's head says what it is");
    await page.close();
  }

  // The family spotlight follows the real pointer only. Leaving the window ends it, and a replay
  // of the last pointer position (WebKit sends one when the layout changes, without moving)
  // never lights it: not while the pointer is out, and not right after it comes back in
  // somewhere else.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(base + "/?embed");
    await page.waitForSelector("#week .card");
    await settle(page);
    const lit = async () => { await page.waitForTimeout(350); return page.evaluate(() => document.getElementById("content")!.classList.contains("family")); };
    const family = page.locator("#week .card", { hasText: "Fix the flaky checkout test" }).first();
    const loner = page.locator("#week .card", { hasText: "Upgrade the payments SDK" }).first();
    const replay = () => family.evaluate((el) => {
      el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, movementX: 0, movementY: 0 }));
    });
    await page.evaluate(() => (window as any).csm.pointer(true));
    await page.mouse.move(5, 5);
    await family.hover();
    await page.waitForTimeout(130);
    const soon = await page.evaluate(() => document.getElementById("content")!.classList.contains("family"));
    ok(soon, "the family lights up after a short pause (80 ms)");
    ok(await lit(), "the family lights up under the real pointer");
    await page.evaluate(() => (window as any).csm.pointer(false));
    ok(!(await lit()), "it goes when the pointer leaves the window");
    await replay();
    ok(!(await lit()), "a replay of the last position while the pointer is out lights nothing");
    await page.evaluate(() => (window as any).csm.pointer(true));
    await replay();
    ok(!(await lit()), "coming back in, a replay of where it left lights nothing");
    await loner.hover();
    ok(!(await lit()), "the pointer back in, over a card with no relatives: nothing lit");
    await family.hover();
    ok(await lit(), "and over the family again, it lights up");
    await page.close();
  }

  // Dictation, as in the app: a stand-in for the app's bridge records what the page asks
  // (start, stop, cancel), and the test plays the app's side through window.csm.dictation.
  // The composer is one popover in the list, outside the card, anchored to the card's mic.
  const SAY = "Write the cart race regression test"; // a Done card whose mod listens
  const LONGSAY = "Yes, go ahead and merge the regression test, then run the whole checkout suite twice on staging and tell me if the race shows up again before we ship the fix to everyone tomorrow.";
  const WORDS120 = "Yes, go ahead and merge the regression test, then run the checkout suite twice and tell me if the race shows up again.";
  for (const size of SIZES) {
    const tag = `${size.name}, dictation`;
    const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
    await catchOpens(page);
    await page.addInitScript(() => {
      (window as any).__said = [];
      const RealES = (window as any).EventSource; // keeps the last state, to replay a changed one
      (window as any).EventSource = function (u: string) { const e = new RealES(u); (window as any).__es = e; e.addEventListener("message", (m: any) => ((window as any).__last = m.data)); return e; };
      (window as any).webkit = { messageHandlers: { dictate: { postMessage: (m: any) => (window as any).__said.push(m) } } };
    });
    await page.goto(base + "/?embed");
    await page.waitForSelector("#week .card");
    const shot = async (what: string) => { await page.waitForTimeout(200); await page.screenshot({ path: join(OUT, `${size.name}-dictation-${what}.png`) }); }; // after the composer's fade in
    const said = () => page.evaluate(() => (window as any).__said.splice(0));
    const app = (m: object) => page.evaluate((m: object) => (window as any).csm.dictation(m), m);
    const replay = () => page.evaluate(() => (window as any).__es.onmessage({ data: (window as any).__last })); // the same state again, from the server
    // Pointing at a card holds Last 7 Days still: the server's order changes and nothing moves;
    // off the cards, a moment later, they glide where they belong. Then the real order comes back.
    {
      const order = () => page.evaluate(() => [...document.querySelectorAll("#week .grid > .card")]
        .filter((x) => !("leaving" in (x as HTMLElement).dataset)).map((x) => (x as HTMLElement).dataset.sid));
      const held = await sidOf(card(page, SAY));
      const orig = await page.evaluate(() => (window as any).__last);
      await card(page, SAY).scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      const hb = (await card(page, SAY).boundingBox())!;
      await page.mouse.move(hb.x + 30, hb.y + 30, { steps: 5 }); // a real move: the page in the app ignores a pointer that doesn't move
      const o0 = await order();
      await page.evaluate((sid: string) => {
        const w = window as any, st = JSON.parse(w.__last);
        const i = st.sessions.findIndex((x: any) => x.sid === sid);
        const [m] = st.sessions.splice(i, 1);
        st.sessions.push(m);
        w.__es.onmessage({ data: JSON.stringify(st) });
      }, held);
      await page.waitForTimeout(700);
      ok((await order()).join() === o0.join(), `${tag}: with the pointer on a card, the cards hold still when the order changes`);
      await page.mouse.move(1, 1, { steps: 3 });
      // Meanwhile the week's usage beside the cards stays where it is while they glide.
      const drift = await page.evaluate(async () => {
        const m = document.querySelector(".abody > .meter") as HTMLElement | null;
        if (!m || m.hidden || !m.getClientRects().length) return null;
        const y0 = m.getBoundingClientRect().top;
        let most = 0;
        const t0 = performance.now();
        while (performance.now() - t0 < 1300) { await new Promise((r) => requestAnimationFrame(r)); most = Math.max(most, Math.abs(m.getBoundingClientRect().top - y0)); }
        return most;
      });
      if (drift !== null) ok(drift <= 1, `${tag}: the week's usage holds still while the cards glide (${drift.toFixed(1)} px)`);
      else await page.waitForTimeout(1300);
      const o2 = await order();
      ok(o2[o2.length - 1] === held, `${tag}: off the cards, they go where they belong (${o2.indexOf(held) + 1} of ${o2.length})`);
      // Back to the real order: while the cards glide, nothing in a card's top line or foot moves
      // inside its card. The layout motion holds each element where it was and lets loose icons
      // and words flow, so a loose one after an element used to slide under the model.
      const shifts = await page.evaluate(async (st: string) => {
        const w = window as any;
        const all = () => [...document.querySelectorAll("#week .grid > .card")] as HTMLElement[];
        // Only what's drawn: a part hidden in this layout (display: none) has no place to keep.
        const parts = (c: Element) => ([...c.querySelectorAll(".top > .tag > *, .top .time > *, .ans > *, .ans .a-b > *, .tags > *")] as HTMLElement[]).filter((t) => t.getClientRects().length > 0);
        const at = new Map<Element, number>();
        for (const c of all()) { const cr = c.getBoundingClientRect(); for (const t of parts(c)) at.set(t, t.getBoundingClientRect().left - cr.left); }
        const out = new Set<string>();
        const t0 = performance.now();
        w.__es.onmessage({ data: st });
        while (performance.now() - t0 < 900) {
          await new Promise((r) => requestAnimationFrame(r));
          for (const c of all()) {
            const cr = c.getBoundingClientRect();
            for (const t of parts(c)) {
              const x0 = at.get(t);
              const x = t.getBoundingClientRect().left - cr.left;
              if (x0 !== undefined && Math.abs(x - x0) > 1.5) out.add(`${(c.querySelector(".title")?.textContent ?? "").slice(0, 24)}: ${t.getAttribute("class") || t.tagName} ${x0.toFixed(0)} → ${x.toFixed(0)}`);
            }
          }
        }
        return [...out];
      }, orig);
      ok(!shifts.length, `${tag}: while the cards glide, nothing inside them moves${shifts.length ? ` (${shifts.slice(0, 4).join("; ")})` : ""}`);
    }
    const c = card(page, SAY);
    const mic = c.locator("[data-mic]");
    const D = page.locator("#dict");
    await mic.waitFor({ timeout: 15_000 });
    await c.scrollIntoViewIfNeeded();
    await settle(page);
    const sid = await sidOf(c);
    const phase = () => page.evaluate(() => document.getElementById("dict")?.className.match(/\b(listening|stopping|review|sending|error)\b/)?.[1] ?? "");
    // The card as it is, with the mic's on state set aside: dictating must not change it.
    const cardNow = () => c.evaluate((el: HTMLElement) => {
      const x = el.cloneNode(true) as HTMLElement;
      x.querySelector("[data-mic]")?.classList.remove("on");
      x.querySelector("[data-mic]")?.setAttribute("aria-expanded", "false");
      // The clock may tick in between ("10m ago" to "11m ago"), and Last 7 Days' layout motion
      // marks the parts it moves while it runs: neither is the card changing.
      const plain = (h: string) => String(h ?? "").replace(/(\d+[smhd]|just now)( ago)?(?=<)/g, "·").replace(/ data-layout-id="[^"]*"| style=""/g, "");
      return { html: plain(x.innerHTML), top: el.querySelector(".top")!.getClientRects().length > 0 || getComputedStyle(el).display === "grid", inner: plain((el as any)._inner) };
    });
    // Where the composer is: inside the window, its parts inside it, a drawer flush with its card's
    // edge (below it, or above when there's no room), as wide as the card. Measured where it rests,
    // without the slide it may still be in.
    const geo = () => page.evaluate((sid: string) => {
      const d = document.getElementById("dict");
      if (!d) return null;
      const r = d.getBoundingClientRect(), c = document.getElementById("content")!.getBoundingClientRect();
      const mic = document.querySelector(`#week .card[data-sid="${CSS.escape(sid)}"] [data-mic]`) as HTMLElement | null;
      const m = mic?.getBoundingClientRect();
      const parts = [...d.querySelectorAll(".d-b, .d-row, .d-head, .d-edit, .d-words")] as HTMLElement[];
      const out = parts.filter((p) => { const b = p.getBoundingClientRect(); return b.width && (b.left < r.left - 0.5 || b.right > r.right + 0.5 || b.bottom > r.bottom + 0.5); }).map((p) => p.className);
      const cut = [...d.querySelectorAll(".d-row, .d-head, .d-b")].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.className);
      const above = d.classList.contains("above");
      const ke = document.querySelector(`#week .card[data-sid="${CSS.escape(sid)}"]`) as HTMLElement | null;
      const k = ke?.getBoundingClientRect();
      const tuck = ke ? parseFloat(getComputedStyle(ke).borderBottomLeftRadius) || 0 : 0; // it starts under the card's round corners
      const ty = new DOMMatrix(getComputedStyle(d).transform).m42 || 0;
      const side = !k || (above ? Math.abs(r.bottom - ty - (k.top + tuck)) <= 1 : Math.abs(r.top - ty - (k.bottom - tuck)) <= 1);
      // It ends flush with a card's far edge in its column, on the side it opens to: the next
      // card's, or a farther one's when it needs more room. Past the last card, it's free.
      const there = !k ? [] : ([...document.querySelectorAll("#week .grid > .card")] as HTMLElement[]).map((x) => x.getBoundingClientRect())
        .filter((b) => Math.abs(b.left - k.left) <= 1 && (above ? b.bottom <= k.top + 1 : b.top >= k.bottom - 1));
      const edge = above ? r.top - ty : r.bottom - ty;
      const far = there.length ? (above ? Math.min(...there.map((b) => b.top)) : Math.max(...there.map((b) => b.bottom))) : 0;
      const cover = !there.length || there.some((b) => Math.abs(edge - (above ? b.top : b.bottom)) <= 1) || (above ? edge < far - 1 : edge > far + 1);
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, above, side, cover, out, cut, inWindow: r.left >= 0 && r.right <= innerWidth && r.right <= c.right + 8,
        flush: !k || (Math.abs(r.left - k.left) <= 1 && Math.abs(r.width - k.width) <= 1), open: d.classList.contains("open") && d.style.display !== "none",
        micOn: !!mic?.classList.contains("on") && mic?.getAttribute("aria-expanded") === "true", micTop: m?.top ?? 0, micBottom: m?.bottom ?? 0 };
    }, sid);
    const fits = async (what: string, settle = 400) => {
      await page.waitForTimeout(settle); // it grows to its new height first
      const g = await geo();
      ok(!!g && g.open && g.inWindow && g.side && g.flush && g.cover && !g.out.length && !g.cut.length,
        `${tag}: ${what}: the composer opens ${g?.above ? "above" : "below"} its card, flush and as wide, covering the next card to its edge${g && !g.cover ? " (not flush with the next card)" : ""}, inside the window${g?.out.length ? `, out: ${g.out}` : ""}${g?.cut.length ? `, cut: ${g.cut}` : ""}${g && !g.inWindow ? `, at ${Math.round(g.left)}–${Math.round(g.right)}` : ""}`);
      return g;
    };
    const unchanged = async (before: any, what: string) => {
      const now = await cardNow();
      // On a failure, where the card's markup first differs, a little either side.
      let i = 0;
      while (i < now.html.length && now.html[i] === before.html[i]) i++;
      const at = now.html === before.html ? "" : `; differs at ${i}: «${before.html.slice(Math.max(0, i - 60), i + 60)}» now «${now.html.slice(Math.max(0, i - 60), i + 60)}»`;
      ok(now.html === before.html && now.inner === before.inner && now.top, `${tag}: ${what}: the card under it is the same, its top row in sight${at}${now.inner !== before.inner ? `; inner ${before.inner} now ${now.inner}` : ""}${now.top ? "" : "; top row out of sight"}`);
    };
    const closed = async (what: string) => {
      // The drawer slides back before it goes: give it a moment.
      await D.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
      const left = await D.count(), on = await mic.evaluate((el: HTMLElement) => el.classList.contains("on"));
      ok(!left && !on, `${tag}: ${what} closes it and the mic is off${left || on ? ` (still open: ${left}, phase ${await phase()}, mic on: ${on})` : ""}`);
    };

    // Idle: the mic sits at the end of the foot.
    ok((await mic.getAttribute("aria-label")) === "Dictate an answer" && !!(await mic.getAttribute("title")) && (await mic.getAttribute("aria-haspopup")) === "dialog", `${tag}: the mic has its label, tip and popup`);
    await shot("1-mic");
    const before = await cardNow();

    // Pressed: the app is asked to listen for this card, nothing opens, the composer comes out of the mic.
    ok(!(await opensFor(page, sid, () => mic.click())), `${tag}: pressing the mic doesn't open the session`);
    ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "start", sid }]), `${tag}: the app is asked to listen for this card`);
    ok((await phase()) === "listening", `${tag}: the composer listens`);
    ok((await D.getAttribute("role")) === "dialog" && !!(await D.getAttribute("aria-label")), `${tag}: the composer is a dialog with a label`);
    ok(await page.evaluate(() => document.activeElement?.getAttribute("data-dict") === "send"), `${tag}: Send has the keyboard`);
    ok((await D.locator('[data-dict="send"]').innerText()) === "Send" && (await D.locator('[data-dict="cancel"]').innerText()) === "Cancel", `${tag}: Cancel and Send, by name`);
    ok((await D.locator('[data-dict="send"]').getAttribute("title")) === "Send what you said (Return)" && !(await D.locator('[data-dict="stop"]').count()), `${tag}: Send's tip, and no Done`);
    await settle(page);
    let g = await fits("listening");
    ok(!!g?.micOn, `${tag}: the mic shows it's on`);
    await unchanged(before, "listening");
    await shot("2-listening-empty");
    await app({ sid, state: "listening", text: WORDS120, level: 0.7, lang: "es-MX" });
    ok((await D.locator(".d-words").innerText()).includes("Yes, go ahead and merge"), `${tag}: the words show as they come`);
    ok((await D.locator(".d-wave").evaluate((el: HTMLElement) => el.style.getPropertyValue("--lvl"))) === "0.7", `${tag}: the level reaches the wave`);
    // Quiet or loud, the wave keeps its width, so Listening beside it stays put.
    const sayAt = () => D.locator(".d-say").evaluate((el: HTMLElement) => el.getBoundingClientRect().left);
    const loud = await sayAt();
    await app({ sid, state: "listening", text: WORDS120, level: 0, lang: "es-MX" });
    const hushed = await sayAt();
    ok(Math.abs(loud - hushed) < 0.5, `${tag}: Listening stays put whether you talk or not (${loud} → ${hushed})`);
    await app({ sid, state: "listening", text: WORDS120, level: 0.7, lang: "es-MX" });
    ok((await D.locator(".d-tip").innerText()) === "End with “enviar mensaje” to send" && (await D.locator(".d-tip > span").getAttribute("title")) === "End with “enviar mensaje” and stop talking to send", `${tag}: under the words, the hint says the phrase that sends, and its tooltip all of them`);
    await fits("120 characters");
    await shot("3-listening");
    await app({ sid, state: "listening", text: LONGSAY, level: 0.3, lang: "es-MX" });
    await fits("a long sentence");
    const end = await D.locator(".d-words").evaluate((el: HTMLElement) => { const t = el.firstElementChild!.getBoundingClientRect(), b = el.getBoundingClientRect(); return t.bottom <= b.bottom + 1; });
    ok(end, `${tag}: the newest words are the ones in view`);
    await shot("4-listening-long");
    // A click elsewhere doesn't lose the words.
    await page.mouse.click(4, 4);
    ok((await phase()) === "listening", `${tag}: a click outside leaves it open`);
    // Only one popover: a count's menu doesn't open over it.
    await page.locator("#counts [data-pop]").first().dispatchEvent("click");
    await page.waitForTimeout(450);
    ok(!(await page.locator("#pop.open").count()), `${tag}: the counts' details stay shut while you dictate`);
    // It follows its card when the list scrolls.
    const g0 = await geo();
    await page.evaluate(() => { document.getElementById("content")!.scrollTop += 40; });
    const g1 = await geo();
    ok(!!g0 && !!g1 && Math.abs((g1.top - g1.micBottom) - (g0.top - g0.micBottom)) < 1 && Math.abs(g1.top - g0.top) > 1, `${tag}: it moves with its card as the list scrolls`);
    await page.evaluate(() => { document.getElementById("content")!.scrollTop -= 40; });

    // Send stops and sends the final words at once (the server holds a moment, then refuses).
    await page.route(`**/api/answer/${sid}`, async (r: any) => { await Bun.sleep(700); await r.fulfill({ status: 409 }); });
    await D.locator('[data-dict="send"]').click();
    ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "stop" }]), `${tag}: Send asks the app to stop`);
    ok((await phase()) === "stopping" && (await D.locator(".d-head").innerText()).includes("Sending…")
      && (await D.locator('[data-dict="send"]').getAttribute("aria-disabled")) === "true", `${tag}: while it stops it says Sending… and Send is off`);
    await fits("stopping");
    await shot("5-stopping");
    let early = false;
    const spy = (r: any) => { if (r.url().endsWith(`/api/answer/${sid}`)) early = true; };
    page.on("request", spy);
    await page.keyboard.press("Enter"); // a second press while it stops
    await D.locator('[data-dict="send"]').click({ force: true });
    await page.waitForTimeout(100);
    page.off("request", spy);
    ok(!early && (await phase()) === "stopping" && !(await said()).length, `${tag}: a second Send or Return while it stops does nothing`);
    const req1 = page.waitForRequest((r: any) => r.url().endsWith(`/api/answer/${sid}`) && r.method() === "POST");
    await app({ sid, state: "done", text: "  Yes, go ahead   and merge the test  ", lang: "es-MX" });
    const sent1 = await req1;
    ok(sent1.headers()["x-csm"] === "1" && sent1.headers()["x-csm-key"] === DEMO_PAGE_KEY, `${tag}: dictated words go with x-csm and the page key`);
    const body1 = JSON.parse(sent1.postData() ?? "{}");
    ok(body1.text === "Yes, go ahead and merge the test" && typeof body1.since === "number", `${tag}: the final words go straight to the session, folded to one line (${body1.text})`);
    ok((await phase()) === "sending" && (await D.locator('[data-dict="send"]').innerText()) === "Sending…", `${tag}: from listening it goes straight to sending`);
    ok(!(await said()).length, `${tag}: the app isn't asked for anything more`);
    await fits("sending from listening");
    await unchanged(before, "sending from listening");
    await shot("6-sending");
    // Refused: the words wait in the text box, with a note, to fix and send again.
    const box = D.locator("textarea");
    await D.locator(".d-say.note").waitFor({ timeout: 3000 });
    early = false;
    page.on("request", spy);
    await page.keyboard.press("Enter"); // a Return right after it came back
    await page.waitForTimeout(100);
    page.off("request", spy);
    await page.unroute(`**/api/answer/${sid}`);
    ok((await phase()) === "review" && (await box.inputValue()) === "Yes, go ahead and merge the test", `${tag}: a refused send keeps the words in the text box`);
    ok((await D.locator(".d-head").innerText()).includes("Couldn't send"), `${tag}: it says it couldn't send`);
    ok(await box.evaluate((el) => el === document.activeElement), `${tag}: the text box has the keyboard`);
    ok(!early && (await phase()) === "review", `${tag}: a Return right after the refusal doesn't send again`);
    await fits("send refused");
    await shot("7-send-refused");
    await page.waitForTimeout(600);
    ok(!(await opensFor(page, sid, async () => { await box.click(); await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length)); await page.keyboard.type(" now"); await page.keyboard.press("Space"); await page.keyboard.press("ArrowLeft"); })), `${tag}: clicking and typing in the box opens nothing`);
    ok((await box.inputValue()) === "Yes, go ahead and merge the test now ", `${tag}: what you type goes in the box (${await box.inputValue()})`);
    await fits("review");
    await unchanged(before, "review");
    // The server's order shifts while you dictate: the cards hold still, and the composer stays on its card.
    const at = () => c.evaluate((el: HTMLElement) => { const r = el.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)}`; });
    const at0 = await at();
    for (const to of ["end", "start"]) {
      await page.evaluate(({ sid, to }) => {
        const w = window as any, st = JSON.parse(w.__last);
        const i = st.sessions.findIndex((x: any) => x.sid === sid);
        if (i >= 0) { const [m] = st.sessions.splice(i, 1); to === "end" ? st.sessions.push(m) : st.sessions.unshift(m); }
        w.__last = JSON.stringify(st);
        w.__es.onmessage({ data: w.__last });
      }, { sid, to });
      await page.waitForTimeout(900);
      const gm = await geo();
      const at1 = await at();
      ok(!!gm && gm.open && gm.side && gm.flush && at1 === at0, `${tag}: the order puts the card at the ${to} of Active: while you dictate it holds its place, the composer on it (${at0} → ${at1}, side ${gm?.side}, flush ${gm?.flush})`);
    }
    await shot("7-review-edited");
    // Tab stays in the composer.
    for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
    ok(await page.evaluate(() => !!document.getElementById("dict")?.contains(document.activeElement)), `${tag}: Tab stays in the composer`);
    // A state update and a view change leave what you typed and where.
    await box.focus();
    await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3));
    await replay();
    await page.evaluate(() => (window as any).csm.setView("week"));
    ok((await box.inputValue()).endsWith("now ") && await box.evaluate((el: HTMLTextAreaElement) => el === document.activeElement && el.selectionStart === 3), `${tag}: an update keeps the words, the focus and the caret`);
    await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));

    // Return sends again: one line, to the session (held a moment, to see Sending…); then the card says it's on its way.
    await page.route(`**/api/answer/${sid}`, async (r: any) => { await Bun.sleep(700); await r.continue(); });
    const req = page.waitForRequest((r: any) => r.url().endsWith(`/api/answer/${sid}`) && r.method() === "POST");
    await box.focus();
    await page.keyboard.press("Enter");
    const sent = await req;
    ok((await phase()) === "sending" && (await D.locator('[data-dict="send"]').innerText()) === "Sending…", `${tag}: it says it's sending`);
    await fits("sending again");
    await shot("8-sending-again");
    const body = JSON.parse(sent.postData() ?? "{}");
    const status = (await sent.response())?.status();
    await page.unroute(`**/api/answer/${sid}`);
    ok(body.text === "Yes, go ahead and merge the test now" && status === 204, `${tag}: Return sends the words, folded to one line (${body.text}, ${status})`);
    await c.locator(".sentline").waitFor({ timeout: 5000 });
    ok(!(await D.count()), `${tag}: the composer goes once it's sent`);
    await shot("8-sent");

    // Back to Done (the demo's session works a moment, then ends its turn): the errors.
    await mic.waitFor({ timeout: 15_000 });
    await settle(page);
    for (const [err, words] of [["denied", "System Settings"], ["unavailable", "Download it"], ["failed", "Try again"], ["silent", "no sound"]]) {
      // Just before, once the card has settled from its last turn: its time may move on between rounds.
      let before2 = await cardNow();
      for (let i = 0; i < 10; i++) { await page.waitForTimeout(400); const again = await cardNow(); if (again.html === before2.html) break; before2 = again; }
      await mic.click();
      await said();
      await app({ sid, state: "error", error: err });
      const text = await D.locator(".d-words").innerText();
      ok((await phase()) === "error" && text.includes(words), `${tag}: ${err} says what to do (${text})`);
      await fits(`the ${err} message`);
      await unchanged(before2, err);
      await shot(`9-error-${err}`);
      await D.locator('[data-dict="cancel"]').click();
      await closed(`Close on ${err}`);
    }
    // Try again from an error listens again.
    await mic.click();
    await app({ sid, state: "error", error: "failed" });
    await said();
    await D.locator('[data-dict="retry"]').click();
    ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "start", sid }]) && (await phase()) === "listening", `${tag}: Try again listens again`);
    // Send with nothing heard: it says so, and nothing goes.
    await D.locator('[data-dict="send"]').click();
    await said();
    await app({ sid, state: "done", text: "   " });
    ok((await phase()) === "error" && (await D.locator(".d-words").innerText()).includes("No words"), `${tag}: no words heard says so`);
    await shot("10-error-empty");
    await page.keyboard.press("Escape");
    await closed("Esc on an error");

    // A second press on the mic closes it, as Cancel does, and tells the app.
    await mic.click();
    await said();
    ok(await mic.evaluate((el: HTMLElement) => el.classList.contains("on") && el.getAttribute("aria-expanded") === "true"), `${tag}: while it's open the mic is on`);
    await mic.click();
    ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "cancel" }]) && !(await D.count()), `${tag}: a second press on the mic closes it and tells the app`);
    await page.waitForTimeout(250);
    // The app says its language as the page loads (no card): the next composer shows it from its first frame.
    await app({ lang: "es-MX", phrases: ["enviar mensaje"], keep: false });
    await mic.click();
    await said();
    ok((await D.locator(".d-lang").innerText()) === "ES", `${tag}: the language the app said on load shows from the start (ES)`);
    await mic.click();
    await said();
    await page.waitForTimeout(250);
    await app({ lang: "en-US", phrases: ["send message"], keep: false });
    // Esc while listening, right after a word and a language change: the app is told, the mic has the keyboard.
    await mic.click();
    await said();
    await app({ sid, state: "listening", text: "Never mind", level: 0.2, lang: "en-US" });
    ok((await D.locator(".d-lang").innerText()) === "EN", `${tag}: the language shows as a hint (EN)`);
    await page.keyboard.press("Escape");
    const out = await page.evaluate(() => { const l = document.querySelector(".dict:not(#dict)") as HTMLElement | null; return { there: !!l, open: !!l?.classList.contains("open"), inert: !!l?.inert }; });
    ok(out.there && !out.open && out.inert, `${tag}: Esc slides it back under its card (${JSON.stringify(out)})`);
    ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "cancel" }]), `${tag}: Esc drops it and tells the app`);
    await page.waitForTimeout(350);
    ok(!(await page.locator(".dict").count()), `${tag}: and then it's gone`);
    await closed("Esc while listening");
    ok(await mic.evaluate((el) => el === document.activeElement), `${tag}: after Esc the mic has the keyboard`);
    // Cancel while listening, right after an update from the app and one from the server, every time.
    for (let i = 0; i < 3; i++) {
      await mic.click();
      await said();
      await app({ sid, state: "listening", text: `Try ${i}`, level: 0.5, lang: i % 2 ? "es-MX" : "en-US" });
      await replay();
      await D.locator('[data-dict="cancel"]').click();
      ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "cancel" }]), `${tag}: Cancel right after updates tells the app (${i + 1})`);
      await closed(`Cancel right after updates (${i + 1})`);
    }
    // Esc right after a server update, with the focus moved off the composer.
    await mic.click();
    await replay();
    await page.locator("#week .card").first().focus();
    await page.keyboard.press("Escape");
    await closed("Esc with the focus elsewhere");
    await said();
    // Return while listening, wherever the focus is, sends; refused, Cancel in the text box drops it.
    await page.route(`**/api/answer/${sid}`, (r: any) => r.fulfill({ status: 409 }));
    await mic.click();
    await said();
    await page.locator("#week .card").first().focus();
    await page.keyboard.press("Enter");
    ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "stop" }]) && (await phase()) === "stopping", `${tag}: Return while listening sends`);
    await app({ sid, state: "done", text: "Drop this one" });
    await D.locator(".d-say.note").waitFor({ timeout: 3000 });
    // Scrolled to reach Cancel, a redraw keeps the composer on its side of the card, so Cancel
    // stays under the pointer. It used to choose its side again from the scrolled list and jump
    // to the card's other side mid-press, and the click was lost.
    const sideOf = () => D.evaluate((d: HTMLElement) => d.classList.contains("above"));
    const wasAbove = await sideOf();
    await D.locator('[data-dict="cancel"]').scrollIntoViewIfNeeded();
    await replay();
    await page.waitForTimeout(700); // past the placing that follows a redraw
    const kept = await geo();
    ok((await sideOf()) === wasAbove && !!kept?.side,
      `${tag}: scrolled to reach Cancel, a redraw keeps the composer ${wasAbove ? "above" : "below"} its card, against it`);
    await D.locator('[data-dict="cancel"]').click();
    await closed("Cancel in review");
    await page.unroute(`**/api/answer/${sid}`);
    // Esc and Cancel while it stops and while it sends: the app is told only while it still listens.
    for (const [when, how] of [["stopping", "Escape"], ["stopping", "Cancel"], ["sending", "Escape"], ["sending", "Cancel"]]) {
      await page.route(`**/api/answer/${sid}`, async (r: any) => { await Bun.sleep(500); await r.fulfill({ status: 409 }).catch(() => {}); });
      await mic.click();
      await said();
      await D.locator('[data-dict="send"]').click();
      await said();
      if (when === "sending") { await app({ sid, state: "done", text: "Not this time" }); const ph = await phase(); ok(ph === "sending", `${tag}: sending, to drop it (${ph}, ${await D.locator(".d-head").innerText()})`); }
      if (how === "Escape") await page.keyboard.press("Escape"); else await D.locator('[data-dict="cancel"]').click();
      const told = await said();
      ok(JSON.stringify(told) === JSON.stringify(when === "stopping" ? [{ cmd: "cancel" }] : []), `${tag}: ${how} while ${when} (${JSON.stringify(told)})`);
      await closed(`${how} while ${when}`);
      await page.waitForTimeout(600);
      ok(!(await D.count()), `${tag}: ${how} while ${when} stays closed`);
      await page.unroute(`**/api/answer/${sid}`);
    }
    // The app ends it when another card starts (one at a time).
    await mic.click();
    await said();
    await app({ sid, state: "canceled" });
    await closed("the app canceling");
    // From the keyboard: focus the mic, Return starts.
    await mic.focus();
    await page.keyboard.press("Enter");
    ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "start", sid }]) && (await phase()) === "listening", `${tag}: Return on the mic starts`);
    await page.keyboard.press("Escape");
    await said();

    // The closing phrase: said as the last words, then 1.2 s, it sends as Send does, without the phrase.
    // The server refuses each send, so the session stays as it is; Cancel then drops the words.
    const armed = () => D.locator(".d-tip.armed").count().then((n: number) => n > 0);
    const tipText = () => D.locator(".d-tip").innerText();
    let posted = 0;
    const count = (r: any) => { if (r.url().endsWith(`/api/answer/${sid}`)) posted++; };
    page.on("request", count);
    await page.route(`**/api/answer/${sid}`, (r: any) => r.fulfill({ status: 409 }));
    // own: the phrases set in Settings, as the app sends them with each message.
    const viaPhrase = async (words: string, final: string, lang: string, want: string, what: string, shotAs = "", own: object = {}) => {
      await mic.click();
      await said();
      ok(/^End with “.+” to send$/.test(await tipText()), `${tag}: ${what}: the hint says the phrase (${await tipText()})`);
      if (shotAs) await page.waitForTimeout(400); // grown, before the phrase starts its 1.2 s
      await app({ sid, state: "listening", text: words, level: 0.4, lang, ...own });
      ok(await armed(), `${tag}: ${what}: saying the phrase last arms it`);
      ok((await D.locator(".d-head .d-say").innerText()) === "Sending…" && (await tipText()) === "Keep talking or press Esc to stop" && (await D.locator(".d-tip .d-bar").count()) === 1, `${tag}: ${what}: the cue says Sending…, how to stop, and its bar fills`);
      const cut = await D.locator(".d-tip > *").evaluateAll((els: HTMLElement[]) => els.filter((x) => x.scrollWidth > x.clientWidth + 1 || x.getBoundingClientRect().right > x.parentElement!.getBoundingClientRect().right + 0.5).map((x) => x.className || x.tagName));
      ok(!cut.length, `${tag}: ${what}: the cue isn't cut (${cut})`);
      if (shotAs) { await fits("armed", 0); await shot(shotAs); } // grown already, and the 1.2 s is running
      await page.waitForTimeout(800);
      ok(!(await said()).length && (await phase()) === "listening", `${tag}: ${what}: nothing goes before 1.2 s`);
      await page.waitForTimeout(600);
      ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "stop" }]) && (await phase()) === "stopping", `${tag}: ${what}: after the pause it stops, as Send does`);
      // A Return and a Send press right after: no second send.
      await page.keyboard.press("Enter");
      await D.locator('[data-dict="send"]').click({ force: true });
      await page.waitForTimeout(100);
      ok(!(await said()).length && (await phase()) === "stopping", `${tag}: ${what}: a Return or Send after it adds nothing`);
      if (want === "") {
        await app({ sid, state: "done", text: final, lang });
        ok((await phase()) === "error" && (await D.locator(".d-words").innerText()).includes("No words"), `${tag}: ${what}: nothing left says no words heard`);
        await D.locator('[data-dict="cancel"]').click();
        return;
      }
      const n0 = posted;
      const req = page.waitForRequest((r: any) => r.url().endsWith(`/api/answer/${sid}`) && r.method() === "POST");
      await app({ sid, state: "done", text: final, lang, ...own });
      const body = JSON.parse((await req).postData() ?? "{}");
      ok(body.text === want, `${tag}: ${what}: the words go without the phrase (“${body.text}”)`);
      await D.locator(".d-say.note").waitFor({ timeout: 3000 });
      ok(posted === n0 + 1, `${tag}: ${what}: one send only (${posted - n0})`);
      await D.locator('[data-dict="cancel"]').click();
      await closed(`${what}: Cancel after the refused send`);
    };
    await viaPhrase("Sí, súbelo enviar mensaje", "Sí, súbelo, enviar mensaje.", "es-MX", "Sí, súbelo", "the phrase at the end", "13-armed");
    await viaPhrase("Mándalo ya. Enviar mensaje.", "Mándalo ya. Enviar mensaje.", "es-MX", "Mándalo ya", "the phrase with a stop");
    await viaPhrase("Ship it, send message", "Ship it, send message.", "en-US", "Ship it", "in English");
    await viaPhrase("Enviar mensaje", "Enviar mensaje.", "es-MX", "", "the phrase alone");
    // Your own phrases, from Settings: kept in the answer when Settings say so, or not.
    const mine = { phrases: ["listo", "va que va"], keep: true };
    await viaPhrase("Sí, listo", "Sí, listo.", "es-MX", "Sí, listo.", "a phrase of your own stays in the answer", "", mine);
    await viaPhrase("Va que va", "Va que va.", "es-MX", "Va que va.", "a phrase of your own alone is the answer", "", mine);
    await viaPhrase("Ya quedó, listo", "Ya quedó, listo.", "es-MX", "Ya quedó", "a phrase of your own goes when Settings don't keep it", "", { phrases: ["listo"], keep: false });
    await viaPhrase("Sí, súbelo enviar mensaje", "Sí, súbelo, enviar mensaje.", "es-MX", "Sí, súbelo", "the default phrase is back when Settings have none", "", { phrases: ["enviar mensaje"], keep: false });
    // Never inside a sentence: the phrase with more words after it, or its words apart.
    const n1 = posted;
    for (const words of ["Enviar mensaje a Tomás con el resumen", "Hay que enviar el mensaje a Tomás", "Send message to the team", "Hay que enviar el mensaje", "Listo el reporte, pero falta la gráfica", "Listo, pero primero corre las pruebas"]) {
      await mic.click();
      await said();
      const en = words.startsWith("Send");
      await app({ sid, state: "listening", text: words, level: 0.4, lang: en ? "en-US" : "es-MX", phrases: en ? ["send message"] : ["enviar mensaje", "listo"], keep: !en });
      ok(!(await armed()), `${tag}: “${words}” doesn't arm`);
      await page.waitForTimeout(1400);
      ok(!(await said()).length && (await phase()) === "listening", `${tag}: “${words}” sends nothing`);
      await page.keyboard.press("Escape");
      await said();
    }
    // English listens for its own phrase only.
    await mic.click();
    await said();
    await app({ sid, state: "listening", text: "Looks good, enviar mensaje", level: 0.4, lang: "en-US" });
    ok(!(await armed()) && (await tipText()) === "End with “send message” to send", `${tag}: in English the hint and the phrase are “send message”`);
    // Talking on after it armed disarms it.
    await app({ sid, state: "listening", text: "Looks good, send message", level: 0.4, lang: "en-US" });
    ok(await armed(), `${tag}: armed, to talk on`);
    await app({ sid, state: "listening", text: "Looks good, send message and the notes", level: 0.4, lang: "en-US" });
    ok(!(await armed()) && (await tipText()).startsWith("End with") && (await D.locator(".d-head .d-say").innerText()) === "Listening", `${tag}: talking on disarms it, the head says Listening and the hint comes back`);
    await page.waitForTimeout(1400);
    ok(!(await said()).length && (await phase()) === "listening", `${tag}: talking on sends nothing`);
    // Send while armed sends at once, without the phrase.
    await app({ sid, state: "listening", text: "Looks good, send message", level: 0.4, lang: "en-US" });
    ok(await armed(), `${tag}: armed again`);
    await D.locator('[data-dict="send"]').click();
    ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "stop" }]), `${tag}: Send while armed stops at once`);
    const reqS = page.waitForRequest((r: any) => r.url().endsWith(`/api/answer/${sid}`) && r.method() === "POST");
    await app({ sid, state: "done", text: "Looks good, send message.", lang: "en-US" });
    ok(JSON.parse((await reqS).postData() ?? "{}").text === "Looks good", `${tag}: Send while armed sends without the phrase`);
    await D.locator(".d-say.note").waitFor({ timeout: 3000 });
    await page.waitForTimeout(1400);
    ok(!(await said()).length && posted === n1 + 1, `${tag}: and the timer doesn't send again (${posted - n1})`);
    await D.locator('[data-dict="cancel"]').click();
    // Esc while armed drops it: the app is told, nothing is sent.
    await mic.click();
    await said();
    await app({ sid, state: "listening", text: "Sí, enviar mensaje", level: 0.4, lang: "es-MX" });
    ok(await armed(), `${tag}: armed, to press Esc`);
    const n2 = posted;
    await page.keyboard.press("Escape");
    ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "cancel" }]), `${tag}: Esc while armed drops it and tells the app`);
    await closed("Esc while armed");
    await page.waitForTimeout(1400);
    ok(!(await said()).length && posted === n2, `${tag}: Esc while armed sends nothing`);
    // Cancel while armed, the same.
    await mic.click();
    await said();
    await app({ sid, state: "listening", text: "Sí, enviar mensaje", level: 0.4, lang: "es-MX" });
    await D.locator('[data-dict="cancel"]').click();
    await page.waitForTimeout(1400);
    ok(JSON.stringify(await said()) === JSON.stringify([{ cmd: "cancel" }]) && posted === n2 && !(await D.count()), `${tag}: Cancel while armed drops it, nothing sent`);
    page.off("request", count);
    await page.unroute(`**/api/answer/${sid}`);

    // The risk frames: the card in the list's last visible row opens it upward.
    // When the list can't scroll that far, the window gets shorter until it does.
    await c.evaluate((el: HTMLElement) => el.scrollIntoView({ block: "end" }));
    await settle(page);
    const spare = await c.evaluate((el: HTMLElement) => document.getElementById("content")!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom);
    if (spare > 60) {
      await page.setViewportSize({ width: size.width, height: Math.round(size.height - spare + 40) });
      await c.evaluate((el: HTMLElement) => el.scrollIntoView({ block: "end" }));
      await settle(page);
    }
    await mic.click();
    await app({ sid, state: "listening", text: WORDS120, level: 0.5, lang: "es-MX" });
    await settle(page);
    g = await fits("in the last row");
    ok(!!g?.above, `${tag}: in the last row it opens upward`);
    await shot("11-last-row");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: size.width, height: size.height });
    await c.scrollIntoViewIfNeeded();
    await settle(page);

    // The session does a whole turn while the page can't draw (hidden): the words aren't sent, and it says so.
    await mic.click();
    await app({ sid, state: "listening", text: "For the old turn", level: 0.1, lang: "es-MX" });
    await page.evaluate((sid) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      const st = JSON.parse((window as any).__last);
      for (const s of st.sessions) if (s.sid === sid) s.since += 60_000; // working, then done again: a new since
      (window as any).__es.onmessage({ data: JSON.stringify(st) });
      delete (document as any).hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    }, sid);
    const note = await D.locator(".d-words").innerText();
    ok((await phase()) === "error" && note.includes("Not sent") && note.includes("“For the old turn”"), `${tag}: a new turn while hidden says the words weren't sent, with them in quotes`);
    ok((await D.locator('[data-dict="retry"]').count()) === 0 && (await D.locator('[data-dict="cancel"]').innerText()) === "Close", `${tag}: only Close on a session that moved on`);
    await fits("the moved-on note");
    await shot("12-moved-on");
    await D.locator('[data-dict="cancel"]').click();
    await closed("Close on the moved-on note");
    await said();
    // Another card's mic takes over: this composer goes.
    await mic.click();
    const other = card(page, SEND).locator("[data-mic]");
    if (await other.count()) {
      await other.click();
      ok((await D.count()) === 1 && (await other.evaluate((el: HTMLElement) => el.classList.contains("on"))) && !(await mic.evaluate((el: HTMLElement) => el.classList.contains("on"))), `${tag}: one card at a time`);
      await page.keyboard.press("Escape");
    } else {
      await page.keyboard.press("Escape");
    }
    ok(!(await D.count()), `${tag}: nothing left dictating`);
    // Another view closes the composer and tells the app to stop listening.
    await mic.click();
    await page.evaluate(() => (window as any).csm.setView("history"));
    ok(!(await D.count()) && JSON.stringify((await said()).slice(-1)) === JSON.stringify([{ cmd: "cancel" }]), `${tag}: another view closes the composer`);
    await page.evaluate(() => (window as any).csm.setView("week"));
    await settle(page);
    ok(!(await content(page)).sideways, `${tag}: nothing spills sideways`);
    // The pencil: the same drawer, at its text box, to write the answer instead.
    {
      const pen = c.locator("[data-type]");
      const isOn = (l: any) => l.evaluate((el: HTMLElement) => el.classList.contains("on"));
      const box = () => page.evaluate(() => {
        const d = document.getElementById("dict"), ta = d?.querySelector("textarea") as HTMLTextAreaElement | null;
        return { cls: d?.className ?? "", focused: !!ta && document.activeElement === ta, value: ta?.value ?? null, ph: ta?.placeholder, label: d?.getAttribute("aria-label"), note: d?.querySelector(".d-say.note")?.textContent ?? "" };
      });
      await c.scrollIntoViewIfNeeded();
      ok((await pen.getAttribute("aria-label")) === "Write an answer" && !!(await pen.getAttribute("title")) && (await pen.getAttribute("aria-haspopup")) === "dialog", `${tag}: the pencil has its label, tip and popup`);
      const pb = (await pen.boundingBox())!, mb = (await mic.boundingBox())!;
      ok(Math.abs(mb.x - (pb.x + pb.width) - 4) <= 1 && Math.abs(pb.y - mb.y) <= 0.5 && pb.width === mb.width, `${tag}: the pencil sits 4 px before the mic, on its line, as big (${JSON.stringify({ gap: +(mb.x - pb.x - pb.width).toFixed(1), w: pb.width })})`);
      await pen.click();
      await page.waitForTimeout(250);
      const b0 = await box();
      ok(/\breview\b/.test(b0.cls) && /\btyped\b/.test(b0.cls) && b0.focused && b0.value === "" && b0.ph === "Write your answer…" && b0.label === "Write an answer" && (await isOn(pen)) && !(await isOn(mic)),
        `${tag}: the pencil opens the drawer at an empty text box, focused, the pencil on (${JSON.stringify(b0)})`);
      ok(!(await said()).length, `${tag}: writing asks the app for nothing`);
      await fits("writing");
      await shot("13-writing");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(150);
      ok((await box()).note === "Write something first.", `${tag}: Return with nothing written says to write first`);
      await page.keyboard.press("Escape");
      await D.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
      ok(!(await D.count()) && !(await isOn(pen)) && (await page.evaluate(() => document.activeElement?.hasAttribute("data-type"))), `${tag}: Esc closes it and puts the focus back on the pencil`);
      // From a dictation on the card: the words heard so far go into the box, and the app stops.
      await mic.click();
      await app({ sid, state: "listening", text: "Merge it after", level: 0.4 });
      await said();
      await pen.click();
      await page.waitForTimeout(250);
      const b1 = await box();
      ok(/\btyped\b/.test(b1.cls) && b1.value === "Merge it after" && b1.focused && JSON.stringify(await said()) === JSON.stringify([{ cmd: "cancel" }]) && (await isOn(pen)) && !(await isOn(mic)),
        `${tag}: the pencil while dictating keeps the words in the box and stops the app (${JSON.stringify(b1)})`);
      await app({ sid, state: "canceled" });
      await page.waitForTimeout(100);
      ok((await D.count()) === 1 && (await box()).value === "Merge it after", `${tag}: the app's late "canceled" leaves the box you write in`);
      await pen.click();
      await D.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
      ok(!(await D.count()), `${tag}: a second press on the pencil closes it`);
      // Written, then the mic on the same card: the written words stay, and what you say follows them.
      await pen.click();
      await page.waitForTimeout(250);
      await page.keyboard.type("Merge it");
      await mic.click();
      await said();
      await app({ sid, state: "listening", text: "after the review", level: 0.4 });
      await page.waitForTimeout(100);
      const heard = await page.evaluate(() => (document.querySelector("#dict .d-words") as HTMLElement | null)?.innerText.trim() ?? "");
      ok(heard === "Merge it after the review", `${tag}: the mic after writing keeps the written words, and what you say follows them (${heard})`);
      await app({ sid, state: "canceled" });
      await D.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
      // Written words that end with the send phrase don't send: only what you say counts.
      await pen.click();
      await page.waitForTimeout(250);
      await page.keyboard.type("Ship it, send message");
      await mic.click();
      await said();
      await app({ sid, state: "listening", text: "today", level: 0.4 });
      await page.waitForTimeout(1500);
      const sent = await said();
      ok(!sent.some((m: any) => m.cmd === "stop"), `${tag}: written words ending with the send phrase don't send it (${JSON.stringify(sent)})`);
      await app({ sid, state: "canceled" });
      await D.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
      // A retry after an error starts empty, without the words of the dictation before it.
      await mic.click();
      await app({ sid, state: "listening", text: "Old words", level: 0.4 });
      await app({ sid, state: "error", error: "failed" });
      await page.waitForTimeout(100);
      await page.locator('#dict [data-dict="retry"]').click();
      await said();
      await page.waitForTimeout(100);
      const again = await page.evaluate(() => (document.querySelector("#dict .d-words") as HTMLElement | null)?.innerText.trim() ?? "");
      ok(!again.includes("Old words"), `${tag}: a retry starts empty (${again})`);
      await app({ sid, state: "canceled" });
      await D.waitFor({ state: "detached", timeout: 2000 }).catch(() => {});
      // Written and sent with Return: the words go as an answer, on one line.
      await pen.click();
      await page.waitForTimeout(250);
      await page.keyboard.type("Ship it  after the review");
      // The server takes it (the route itself is checked above and in scenarios): earlier steps
      // replayed made-up turns, so the demo's own state can't be relied on here.
      await page.route(`**/api/answer/${sid}`, (r: any) => r.fulfill({ status: 204 }));
      const reqT = page.waitForRequest((r: any) => r.url().endsWith(`/api/answer/${sid}`) && r.method() === "POST");
      await page.keyboard.press("Enter");
      const sentT = await reqT;
      const bodyT = JSON.parse(sentT.postData() ?? "{}");
      ok(bodyT.text === "Ship it after the review" && typeof bodyT.since === "number" && sentT.headers()["x-csm-key"] === DEMO_PAGE_KEY, `${tag}: written words go with Return, on one line, with the page key (${bodyT.text})`);
      await D.waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
      ok(!(await D.count()), `${tag}: sent, the drawer goes`);
      await page.unroute(`**/api/answer/${sid}`);
    }
    await page.close();
  }

  // In a plain browser there's no app to listen: no mic anywhere.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(base + "/");
    await page.waitForSelector("#week .card");
    await page.waitForTimeout(1500);
    ok((await page.locator("[data-mic]").count()) === 0, "in a plain browser: no mic");
    await page.close();
  }

  // A page without the app's key (a plain browser): it only looks. Its answer buttons open the
  // session, no permission shows Allow or Deny, and clicking sends no answer or decision.
  {
    const page = await rawNewPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [], posts: string[] = [];
    page.on("pageerror", (e: any) => errors.push(String(e)));
    page.on("console", (m: any) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("request", (r: any) => { if (r.method() === "POST" && /\/api\/(answer|permission)\//.test(r.url())) posts.push(r.url()); });
    await catchOpens(page);
    await page.goto(base + "/");
    await page.waitForSelector("#week .card");
    await page.waitForTimeout(2500); // long enough for the plugin sides to hold their asks
    ok((await page.evaluate(() => (window as any).__csmKey)) === undefined, "no key: the page has no window.__csmKey");
    const seen = await page.evaluate((t: string[]) => t.map((x) => {
      const c = [...document.querySelectorAll("#week .card")].find((e) => e.querySelector(".title")?.textContent === x)!;
      return { buttons: c.querySelectorAll(".ans .a-b[data-answer]").length, opens: c.querySelectorAll(".ans .a-b.opens").length, tips: [...c.querySelectorAll(".ans .a-b[data-answer]")].map((b) => b.getAttribute("title")), permit: c.querySelectorAll(".ans.permit").length };
    }), [SEND, PERMIT, LONGCMD, NOPERMIT]);
    ok(seen[0].buttons >= 1 && seen[0].opens === seen[0].buttons && seen[0].tips.every((t: string) => t === "Opens the session: answer there"),
      `no key: a card whose mod is there still only opens the session: every answer carries the open mark and tip (${JSON.stringify(seen[0])})`);
    const all = await page.evaluate(() => [document.querySelectorAll("#week .ans .a-b[data-answer]").length, document.querySelectorAll("#week .ans .a-b[data-answer]:not(.opens)").length]);
    ok(all[0] >= 2 && all[1] === 0, `no key: and on every card, every answer button opens the session (${all[0]} buttons, ${all[1]} that don't)`);
    ok(seen.slice(1).every((x: any) => x.permit === 0) && (await page.locator(".ans.permit").count()) === 0 && (await page.locator('[data-permit]').count()) === 0,
      `no key: no card shows Allow or Deny, a permission is a plain wait (${seen.slice(1).map((x: any) => x.permit)})`);
    ok((await page.locator("[data-mic]").count()) === 0, "no key: no mic");
    const sid = await sidOf(card(page, SEND));
    ok(await opensFor(page, sid, () => card(page, SEND).locator(".ans .pri").click()), "no key: a click on an answer opens the session");
    await page.keyboard.press("Escape");
    await card(page, SEND).focus().catch(() => {});
    await page.keyboard.press("Meta+Enter");
    await page.waitForTimeout(500);
    ok(posts.length === 0, `no key: no answer or decision is sent (${posts.length})`);
    await page.setViewportSize({ width: 1280, height: 560 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(OUT, "no-key.png") });
    ok(errors.length === 0, `no key: nothing errors (${errors.join(" | ").slice(0, 200)})`);
    await page.close();
  }

  // Insights, the fourth view, drawn from /api/insights. In each window size: each range on the
  // demo's made-up history, the picker remembered, a range change that moves what stays and
  // grows the time charts again, hover on each chart in the accent with its tooltip, nothing cut
  // or past the window, and the header with its four views. The layout: the figures on panels of
  // their own, in one row where they fit and two to a row below 940 px (five: below 1060 px) with
  // an odd last one across the row, none overlapping; then the rows of panels, Activity by hour
  // first and across the width, a panel with nothing to show hidden, a row with none gone, and
  // one quiet line under the rows for each thing missing. Each figure's small bars, only from
  // three counted ranges. Then the states the demo doesn't have: a brand-new install (a second
  // server on an empty folder, Count tokens off, as it ships) and, from the demo's own replies
  // changed in the test, tokens off, tokens filling in and a short history; the demo and tokens
  // off again at 1000 px, between the two breakpoints. A search and a count menu from Insights,
  // the app's setView, Reduce Motion, a stale reply dropped, and no console errors.
  {
    const EMPTY_PORT = 4752, emptyBase = `http://127.0.0.1:${EMPTY_PORT}`;
    const emptyDir = mkdtempSync(join(tmpdir(), "csm-empty-"));
    mkdirSync(join(emptyDir, "app"), { recursive: true });
    const empty = Bun.spawn(["bun", join(import.meta.dir, "..", "server.ts")], {
      stdout: "ignore", stderr: "ignore",
      env: { ...process.env, CSM_PARENT_PID: String(process.pid), CSM_PORT: String(EMPTY_PORT), CSM_DIR: emptyDir, CSM_APP_SESSIONS: join(emptyDir, "app"), CSM_PROJECTS: join(emptyDir, "none"), CSM_TOKENS: "", CSM_CLOUD: "", CSM_PAGE_KEY_SHA256: demoKeyHash(DEMO_PAGE_KEY) },
    });
    for (let i = 0; i < 80; i++) { try { if ((await fetch(emptyBase + "/api/state")).ok) break; } catch {} await Bun.sleep(100); }
    try {
    // Each range: the picker's words, the block before, one small bar's length, and the needs chart's step (public/insights.js).
    const RANGES = { day: ["last 24 hours", "the 24 hours before", "24 hours", "Every 3 hours"], week: ["last 7 days", "the 7 days before", "7 days", "By day"], month: ["last 30 days", "the 30 days before", "30 days", "By day"] } as Record<string, [string, string, string, string]>;
    // The rows of panels, in order, as insights.js lays them out; the panels whose absence the notes name.
    const ROWS = [["Activity by hour"], ["Needed you", "Turn results"], ["Time by project", "Plan usage by week"], ["Sessions at once", "Effort and settings"], ["Tokens by model", "Tokens by kind", "Top sessions by tokens"], ["Scheduled tasks"]];
    const NAMED = ["Needed you", "Turn results", "Activity by hour", "Time by project", "Sessions at once", "Effort and settings"];
    const TOKEN_PANELS = ["Tokens by model", "Tokens by kind", "Top sessions by tokens"];
    const TOKENS_OFF = "Count tokens is off. Turn it on in Settings to see output tokens, tokens by model and by kind, and the sessions that used the most.";
    const FILLING = "Filling in from your transcripts…";
    const errorsOf = (page: any) => { const e: string[] = []; page.on("pageerror", (x: any) => e.push(String(x))); page.on("console", (m: any) => { if (m.type() === "error") e.push(m.text()); }); return e; };
    const openInsights = async (page: any) => {
      await page.evaluate(() => (document.querySelector('[data-view="insights"]') as HTMLElement).click());
      await page.waitForSelector('#insights:not([hidden])[data-settled="true"]');
    };
    // What Insights shows: its words, the figures and the panels where they are, what's cut, past
    // the window or overlapping, and the notes under the rows.
    const looks = (page: any) => page.evaluate(() => {
      const root = document.getElementById("insights")!, c = document.getElementById("content")!, cr = c.getBoundingClientRect();
      const text = root.innerText;
      const seen = (e: Element) => (e as HTMLElement).getClientRects().length > 0 && e.getBoundingClientRect().width > 0;
      const name = (e: Element) => (e as HTMLElement).className?.baseVal ?? (e as HTMLElement).className ?? e.tagName;
      const past = [...root.querySelectorAll(".box, .tile, .in-row, .in-notes p, .group-head, .hb, .tb, .li, .kv, .heat, svg")].filter((e) => { const r = e.getBoundingClientRect(); return seen(e) && (r.left < cr.left - 1 || r.right > cr.right + 1); }).map(name);
      const cut = [...root.querySelectorAll(".box, .tile, .tile .fr, .bh, .kv .v, .scale")].filter((e) => seen(e) && (e as HTMLElement).scrollWidth > (e as HTMLElement).clientWidth + 1).map(name);
      const bad = text.match(/1970|NaN|undefined|null|Infinity|0h 60m|\b\d{3,}m\b|answered in 0s|longest 0m/g) ?? [];
      const rect = (e: Element) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
      const overlap = (a: any, b: any) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1;
      const tiles = [...root.querySelectorAll("#in-tiles > .tile")] as HTMLElement[];
      const boxes = [...root.querySelectorAll(".in-row > .box")] as HTMLElement[];
      const shownBoxes = boxes.filter((b) => !b.hidden && seen(b));
      const title = (b: Element) => b.querySelector("h3")!.textContent!;
      const pairs = (list: Element[]) => { const out: string[] = []; list.forEach((a, i) => list.slice(i + 1).forEach((b) => { if (overlap(rect(a), rect(b))) out.push(`${(a.querySelector("h3, .l") as HTMLElement).textContent} / ${(b.querySelector("h3, .l") as HTMLElement).textContent}`); })); return out; };
      // A chart's drawing is placed absolutely in its .in-fit: it must stay inside its panel.
      const spill = [...root.querySelectorAll(".in-fit > svg")].filter((s) => { if (!seen(s)) return false; const r = rect(s), b = rect(s.closest(".box")!); return r.r > b.r + 1 || r.b > b.b + 1; }).map((s) => title(s.closest(".box")!));
      const rowsEl = root.querySelector(".in-rows")!, tilesEl = document.getElementById("in-tiles")!, notes = document.getElementById("in-notes")!;
      return {
        text, past, cut, bad, sideways: c.scrollWidth > c.clientWidth + 1,
        tiles: tiles.length, labels: tiles.map((t) => t.querySelector(".l")!.textContent), n: tilesEl.dataset.n, tileBg: tiles.length ? getComputedStyle(tiles[0]).backgroundColor : "", tileGap: parseFloat(getComputedStyle(tilesEl).columnGap) || 0,
        tileRects: tiles.map(rect), tilesBox: rect(tilesEl),
        boxes: shownBoxes.length, rows: [...root.querySelectorAll(".in-row")].filter(seen).map((r) => ([...r.querySelectorAll(":scope > .box")] as HTMLElement[]).filter((b) => !b.hidden && seen(b)).map(title)),
        // A row with no panel shown takes no room; one hidden panel takes none either.
        emptyRows: [...root.querySelectorAll(".in-row")].filter((r) => !r.querySelector(":scope > .box:not([hidden])") && getComputedStyle(r).display !== "none").length,
        hiddenSeen: boxes.filter((b) => b.hidden && seen(b)).map(title),
        hidden: boxes.filter((b) => b.hidden).map(title),
        boxRects: shownBoxes.map((b) => ({ title: title(b), ...rect(b) })), rowsBox: rect(rowsEl), rowsShown: seen(rowsEl),
        overlaps: [...pairs(tiles), ...pairs(shownBoxes)], spill,
        notes: [...notes.querySelectorAll("p")].map((p) => p.textContent!), solo: notes.classList.contains("solo"), notesShown: seen(notes),
        basis: document.getElementById("in-basis")!.textContent!,
        sparks: tiles.map((t) => t.querySelectorAll(".sp svg .col").length),
        sparkNow: tiles.map((t) => t.querySelectorAll(".sp svg .in-bar.now").length),
        changes: tiles.map((t) => t.querySelector(".d")!.textContent),
        subs: tiles.map((t) => t.querySelector(".s")!.textContent), figures: tiles.map((t) => t.querySelector(".figure")!.textContent),
      };
    });
    type Looks = Awaited<ReturnType<typeof looks>>;
    // The figures sit on the window, from the left, as many to a row as fit: each row starts at
    // the left edge, its figures 32 px apart or more, and a row breaks only where the next figure
    // wouldn't fit beside it, past the row's own gap. One to a row in the strip.
    const tileLayout = (L: Looks, vw: number) => {
      const rows: any[][] = [];
      for (const r of [...L.tileRects].sort((a, b) => a.t - b.t || a.l - b.l)) { const row = rows.find((x) => Math.abs(x[0].t - r.t) <= 1); row ? row.push(r) : rows.push([r]); }
      const left = rows.every((row) => Math.abs(row[0].l - L.tilesBox.l) <= 1);
      const apart = rows.every((row) => row.every((r, i) => i === 0 || r.l - row[i - 1].r >= 31));
      const full = vw <= 299 ? rows.every((row) => row.length === 1)
        : rows.slice(0, -1).every((row, i) => { const next = rows[i + 1][0]; return row[row.length - 1].r + L.tileGap + (next.r - next.l) > L.tilesBox.r + 1; });
      return { ok: left && apart && full, counts: rows.map((r) => r.length), left, apart, full };
    };
    // The rows a reply should show: the six rows in order, each with only its panels shown, and none empty.
    const rowsFor = (L: Looks) => ROWS.map((r) => r.filter((t) => !L.hidden.includes(t))).filter((r) => r.length);
    // The checks every state shares, in a window of width vw.
    const layoutChecks = (L: Looks, vw: number, tag: string) => {
      const t = tileLayout(L, vw);
      ok(t.ok, `${tag}: the figures from the left, as many to a row as fit, apart (${t.counts.join("+")}, left ${t.left}, apart ${t.apart}, full ${t.full})`);
      ok(!L.tiles || L.tileBg === "rgba(0, 0, 0, 0)", `${tag}: the figures sit on the window, with no panel (${L.tileBg})`);
      ok(L.n === String(L.tiles), `${tag}: the figures' row knows how many there are (${L.n})`);
      ok(!L.overlaps.length && !L.spill.length, `${tag}: no figure or panel overlaps another, no chart past its panel (${[...L.overlaps, ...L.spill].join("; ")})`);
      ok(JSON.stringify(L.rows) === JSON.stringify(rowsFor(L)) && !L.emptyRows && !L.hiddenSeen.length, `${tag}: the rows in order, only the panels with something to show, no empty row (${L.rows.map((r) => r.join(" + ")).join(" | ")})`);
      if (L.boxes) {
        const first = L.boxRects[0];
        ok(first.title === "Activity by hour" && Math.abs(first.w - L.rowsBox.w) <= 1 && first.t <= Math.min(...L.boxRects.map((b) => b.t)) + 0.5, `${tag}: Activity by hour is the first panel, across the width (${first.title}, ${Math.round(first.w)} of ${Math.round(L.rowsBox.w)})`);
        // Side by side past 980 px, the row's panels as tall as each other; one under another below it.
        const side = L.rows.every((row) => { const rs = L.boxRects.filter((b) => row.includes(b.title)); return vw > 980 ? rs.every((r) => Math.abs(r.t - rs[0].t) <= 1 && Math.abs(r.h - rs[0].h) <= 1) && Math.abs(rs.reduce((s, r) => s + r.w, 0) + (rs.length - 1) * 8 - L.rowsBox.w) <= 2 : rs.every((r) => Math.abs(r.w - L.rowsBox.w) <= 1); });
        ok(side, `${tag}: ${vw > 980 ? "a row's panels side by side, as tall as each other, sharing its width" : "below 980 px, each panel across the width"}`);
      }
      // Every panel left out for having nothing is named in the notes, and none shown is.
      const said = L.notes.join(" ");
      const named = NAMED.filter((t) => L.hidden.includes(t)), wrong = NAMED.filter((t) => !L.hidden.includes(t) && new RegExp(`for .*${t}`).test(said));
      ok((L.notes.some((p) => p.startsWith("Nothing to show yet.")) || named.every((t) => said.includes(t))) && !wrong.length, `${tag}: the notes name each panel left out and none shown (${L.notes.join(" / ") || "no notes"})`);
      ok(!L.bad.length && !L.sideways && !L.past.length && !L.cut.length, `${tag}: reads well, nothing cut or past the window (${[...L.bad, ...L.past, ...L.cut].join(" ")})`);
    };
    // Replies changed in the test, from the demo's own: tokens off, filling in, a short history.
    const doctor = (how: string) => (j: any) => {
      const zeroTok = () => { for (const k of ["out", "inp", "cacheWrite", "cacheRead"]) j.figures[k] = 0; j.blocks.out = j.blocks.out.map(() => 0); for (const t of j.time) t.tok = {}; j.top = []; for (const m of j.models) m.tok = [0, 0, 0, 0]; };
      if (how === "off") { j.tokens = { on: false, since: 0, filling: false }; zeroTok(); }
      if (how === "filling") { j.tokens = { on: true, since: 0, filling: true }; zeroTok(); }
      if (how === "short") {
        // Counting began three days ago: nothing before it, in the blocks and in the window's time.
        const since = new Date(j.now - 3 * 86_400_000).setMinutes(0, 0, 0);
        j.since = since; j.tokens.since = since;
        j.blocks.starts.forEach((t: number, i: number) => { if (t < since) for (const k of ["workMs", "needs", "waitMs", "out"]) j.blocks[k][i] = i === 7 ? j.blocks[k][i] : 0; });
        for (const t of j.time) if (t.at < since - 86_400_000) { t.needs = 0; t.waitMs = 0; t.tok = {}; }
      }
      return j;
    };
    const routeDoctored = (page: any, how: string) => page.route("**/api/insights**", async (r: any) => {
      const res = await r.fetch();
      r.fulfill({ response: res, body: JSON.stringify(doctor(how)(await res.json())) });
    });

    for (const size of SIZES) {
      const tag = `insights, ${size.name}`;
      const shot = (page: any, what: string) => page.screenshot({ path: join(OUT, `${size.name}-insights-${what}.png`) });
      const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
      const errors = errorsOf(page);
      await catchOpens(page);
      await page.goto(base + "/");
      await page.waitForSelector("#week .card");
      await page.evaluate(() => localStorage.removeItem("csm-insights-range"));
      // The header: four views, the words only past 1100 px, nothing past the window.
      const head = await page.evaluate(() => {
        const bs = [...document.querySelectorAll("header .seg [data-view]")] as HTMLElement[];
        return { n: bs.length, views: bs.map((b) => b.dataset.view).join(","), titles: bs.map((b) => b.title).join(","), words: bs.map((b) => getComputedStyle(b.querySelector("span")!).display !== "none"),
          inside: bs.every((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth && r.left >= 0; }), icon: !!bs[3].querySelector("svg.i"), wide: document.querySelector("header")!.scrollWidth <= document.querySelector("header")!.clientWidth + 1 };
      });
      ok(head.n === 4 && head.views === "week,history,scheduled,insights" && head.titles.endsWith(",Insights") && head.icon, `${tag}: the header has four views, Insights last with its icon (${head.views})`);
      ok(head.inside && head.wide, `${tag}: the four views fit the header`);
      ok(head.words.every((w) => w === size.width > 1100), `${tag}: the views' words show only past 1100 px (${head.words})`);
      await openInsights(page);
      ok(await page.evaluate(() => document.querySelector('[data-view="insights"]')!.getAttribute("aria-selected") === "true" && document.getElementById("week")!.hidden), `${tag}: its button is selected and the other views hide`);
      { const text = await page.evaluate(() => document.getElementById("insights")!.innerText); ok(text.includes("Haiku 4.5") && !/\b\d+\.\d+\.\d+\b/.test(text), `${tag}: a dated model ID reads as its name, Haiku 4.5, without its date`); }
      for (const r of ["week", "day", "month"]) {
        if (r !== "week") {
          await page.selectOption("#in-range", r);
          if (r === "day") {
            await page.waitForSelector("#insights .regrow", { timeout: 3000 }).catch(() => {});
            const morph = await page.evaluate(() => ({ regrow: [...document.querySelectorAll("#insights .regrow")].map((e) => e.id || e.querySelector("[id]")?.id), entering: document.getElementById("insights")!.classList.contains("entering") }));
            ok(morph.regrow.length >= 3 && morph.regrow.includes("in-tiles") && !morph.entering, `${tag}: a range change grows the figures' bars and the time charts again, without the entrance (${morph.regrow.join(", ")})`);
          }
          await page.waitForSelector(`#insights[data-range="${r}"][data-settled="true"]`);
          await page.waitForTimeout(400);
        }
        const L = await looks(page);
        const pick = await page.evaluate(() => [document.querySelector("#insights .pick-text")!.textContent, document.getElementById("in-needsby")!.textContent, getComputedStyle(document.querySelector("#insights .hint")!).display]);
        ok(pick[0] === RANGES[r][0] && pick[1] === RANGES[r][3] && pick[2] !== "none", `${tag}, ${r}: the picker and the needs chart say the range (${pick.join(" | ")})`);
        ok(L.basis.includes(`Changes compare with ${RANGES[r][1]}.`) && (!L.sparks.some(Boolean) || L.basis.includes(`Each small bar is ${RANGES[r][2]}, the last one in white.`)), `${tag}, ${r}: the words under the figures say what the change and the small bars mean (${L.basis})`);
        // The demo, tokens on: five figures, Output tokens fourth, Plan used last.
        ok(L.tiles === 5 && L.labels.join() === "Needed you,Waiting time,Working time,Output tokens,Plan used", `${tag}, ${r}: five figures (${L.labels.join(", ")})`);
        // Its 60 days hold all 8 blocks of a day and of a week: 8 small bars, the last in white;
        // a month's are 3 to 8, or none. Plan used has none.
        const sp = L.sparks.filter(Boolean);
        ok(L.sparks[4] === 0 && (r === "month" || sp.length >= 1) && sp.every((x) => x === sp[0]) && (r === "month" ? !sp.length || (sp[0] >= 3 && sp[0] <= 8) : sp[0] === 8) && L.sparkNow.filter(Boolean).length === sp.length, `${tag}, ${r}: small bars under the figures, one per counted range, the last in white (${L.sparks.join(",")})`);
        if (r === "week") ok(L.boxes === 11 && !L.hidden.length && !L.notes.length && !L.notesShown, `${tag}, week: all eleven panels, and no notes (${L.boxes}; ${L.notes.join(" / ")})`);
        else ok(L.boxes + L.hidden.length === 11 && L.boxes >= 8, `${tag}, ${r}: ${L.boxes} panels shown, ${L.hidden.join(", ") || "none"} left out`);
        layoutChecks(L, size.width, `${tag}, ${r}`);
        await page.evaluate(() => document.getElementById("content")!.scrollTo({ top: 0 }));
        await shot(page, r);
      }
      ok(await page.evaluate(() => localStorage.getItem("csm-insights-range")) === "month", `${tag}: the range is kept`);
      // The figures' change: beside the figure, colored by what's better, in words in its tooltip.
      const chg = await page.evaluate(() => [...document.querySelectorAll("#insights .tile .d")].filter((d) => d.textContent).map((d) => {
        const f = d.parentElement!.querySelector(".figure")!.getBoundingClientRect(), r = d.getBoundingClientRect();
        return { cls: d.className, tip: (d as HTMLElement).dataset.tip ?? "", label: d.getAttribute("aria-label") ?? "", side: r.left >= f.right, bg: getComputedStyle(d).backgroundColor, color: getComputedStyle(d).color };
      }));
      ok(chg.length >= 2 && chg.every((c) => c.side && c.tip && c.tip === c.label && /the 30 days before$/.test(c.tip) && (c.bg === "rgba(0, 0, 0, 0)" || c.bg === "transparent")), `${tag}: each change sits beside its figure, no container, in words (${chg.map((c) => c.tip).join("; ")})`);
      ok(chg.every((c) => (/good/.test(c.cls) ? c.color !== chg.find((x) => /bad/.test(x.cls))?.color : true)), `${tag}: better and worse are different colors`);

      // Hover on each chart, in the accent, with its tooltip; the figures' small bars too.
      if (size.name !== "strip") {
        await page.selectOption("#in-range", "week");
        await page.waitForSelector('#insights[data-range="week"][data-settled="true"]');
        await page.waitForTimeout(300);
        for (const [id, sel] of [["needs", ".col rect[data-tip]"], ["tokdays", ".col rect[data-tip]"], ["conc", ".col rect[data-tip]"], ["plan", ".col rect[data-tip]"], ["tiles", ".sp .col rect[data-tip]"], ["heat", ".heat i"], ["ends", ".stack span"], ["projects", ".hb"], ["topsess", ".tb"], ["tasks", ".runs i"]]) {
          const el = page.locator(`#in-${id} ${sel}`).nth(1);
          await el.scrollIntoViewIfNeeded();
          const b = (await el.boundingBox())!;
          await page.mouse.move(b.x + b.width / 2, b.y + Math.min(b.height - 2, b.height / 2 + 20));
          await page.waitForTimeout(180);
          const h = await page.evaluate((id: string) => {
            const tip = document.getElementById("in-tip")!, band = document.querySelector(`#in-${id} .col:hover .band`), xl = document.querySelector(`#in-${id} .col:hover .xl`), bar = document.querySelector(`#in-${id} .col:hover rect.in-bar`);
            return { tip: getComputedStyle(tip).display !== "none" ? tip.textContent : "", band: band ? Number(getComputedStyle(band).opacity) : null, xl: xl ? Number(getComputedStyle(xl).opacity) : null, bar: bar ? getComputedStyle(bar).fill : null,
              accent: getComputedStyle(document.documentElement).getPropertyValue("--color-text-accent").trim() };
          }, id);
          ok(!!h.tip, `${tag}: pointing at ${id} shows its tooltip (${(h.tip ?? "").replace(/\n/g, " / ")})`);
          if (id === "tiles") ok(/^\w{3} \d+ – \w{3} \d+\nNeeded you: \d+ times?$/.test(h.tip ?? ""), `${tag}: a figure's small bar says its week and its value (${(h.tip ?? "").replace(/\n/g, " / ")})`);
          if (h.band !== null) ok(h.band > 0, `${tag}: ${id}'s column lights in the accent`);
          if (h.xl !== null) ok(h.xl > 0, `${tag}: ${id} shows its guide line`);
          if (id === "needs" || id === "tiles") ok(h.bar === "rgb(168, 168, 255)" || h.bar === h.accent, `${tag}: the ${id === "tiles" ? "small bar" : "bar"} pointed at turns the accent (${h.bar})`);
          if (id === "needs" || id === "heat" || id === "tiles") await shot(page, `hover-${id}`);
        }
        await page.mouse.move(1, 1);
      }
      // Keys in Insights reach no card of a hidden view: arrows, Return and ⌘↩ open nothing.
      await page.locator("#insights .box h3").first().click();
      const before = opened.length;
      for (const k of ["ArrowDown", "ArrowRight", "End", "Enter", "Meta+Enter"]) await page.keyboard.press(k);
      ok(opened.length === before && !(await page.evaluate(() => document.activeElement?.closest("#week, #history, #scheduled"))), `${tag}: keys in Insights open nothing and move to no hidden card`);
      // A search from Insights goes to All Sessions; a count menu's "Show these cards" to Last 7 Days.
      const typed = (q: string) => page.evaluate((q: string) => { const el = document.getElementById("q") as HTMLInputElement; el.value = q; el.dispatchEvent(new Event("input")); }, q);
      await typed("checkout");
      await page.waitForSelector("#history:not([hidden])");
      ok(await page.evaluate(() => document.getElementById("insights")!.hidden && document.querySelector('[data-view="history"]')!.getAttribute("aria-selected") === "true"), `${tag}: a search from Insights goes to All Sessions`);
      await typed("");
      await openInsights(page);
      const count = page.locator("#counts [data-pop]:visible").first();
      if (await count.isVisible()) {
        await count.click();
        await page.waitForSelector("#pop.open");
        await page.locator("#pop .prow[data-all]").click();
        await page.waitForSelector("#week:not([hidden])");
        ok(await page.evaluate(() => document.getElementById("insights")!.hidden), `${tag}: a count menu's Show these cards goes to Last 7 Days`);
      }
      // Open again: no second entrance.
      await page.evaluate(() => (document.querySelector('[data-view="insights"]') as HTMLElement).click());
      ok(!(await page.evaluate(() => document.getElementById("insights")!.classList.contains("entering"))), `${tag}: opened again, no second entrance`);
      ok(errors.length === 0, `${tag}: nothing errors (${errors.join(" | ").slice(0, 200)})`);
      await page.close();

      // A brand-new install: an empty folder, Count tokens off as it ships. No panel at all: the
      // notes are the view, on a panel of their own, under four figures with their empty words.
      {
        const p = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
        const errs = errorsOf(p);
        await p.goto(emptyBase + "/");
        await p.waitForSelector('[data-view="insights"]');
        await openInsights(p);
        const L = await looks(p);
        const today = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
        ok(L.basis.includes(`Counting began ${today}.`) && !L.basis.includes("Each small bar"), `${tag}, brand-new: counting began today, and no small bars (${L.basis})`);
        ok(L.tiles === 4 && L.labels.join() === "Needed you,Waiting time,Working time,Plan used" && !L.text.includes("Output tokens"), `${tag}, brand-new: four figures, no tokens figure (${L.labels.join(", ")})`);
        ok(L.figures.join("|") === "0|None|0m|—" && L.subs.join("|") === "Nothing waited on you|No waits in this range|No sessions worked|No reading yet", `${tag}, brand-new: each figure says it has nothing yet (${L.figures.join("|")}; ${L.subs.join("|")})`);
        ok(!L.sparks.some(Boolean) && !L.changes.some(Boolean), `${tag}, brand-new: no small bars and no change`);
        ok(L.boxes === 0 && L.hidden.length === 11 && !L.rowsShown, `${tag}, brand-new: no panel at all, and the rows take no room (${L.boxes})`);
        ok(L.solo && L.notesShown && L.notes.join("\n") === ["Nothing to show yet. Insights fills in as your sessions work.", TOKENS_OFF, "No plan reading yet. The status line or the plugin saves one as you work.", "No scheduled tasks."].join("\n"),
          `${tag}, brand-new: the notes on a panel of their own, one line for each thing missing (${L.notes.join(" / ")})`);
        layoutChecks(L, size.width, `${tag}, brand-new`);
        await shot(p, "empty");
        ok(errs.length === 0, `${tag}, brand-new: nothing errors (${errs.join(" | ").slice(0, 200)})`);
        await p.close();
      }
      // The demo's replies, changed: tokens off, tokens filling in, a short history.
      for (const how of ["off", "filling", "short"]) {
        const p = await browser.newPage({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2 });
        const errs = errorsOf(p);
        await routeDoctored(p, how);
        let reads = 0;
        p.on("request", (r: any) => { if (r.url().includes("/api/insights")) reads++; });
        await p.goto(base + "/");
        await p.waitForSelector("#week .card");
        await p.evaluate(() => localStorage.setItem("csm-insights-range", "week"));
        await openInsights(p);
        const L = await looks(p);
        const tokHidden = TOKEN_PANELS.every((t) => L.hidden.includes(t));
        if (how === "off") {
          ok(L.tiles === 4 && !L.labels.includes("Output tokens") && !L.text.includes("Output tokens"), `${tag}, tokens off: no tokens figure, four in one row's worth (${L.labels.join(", ")})`);
          ok(tokHidden && !L.rows.some((r) => r.some((t) => TOKEN_PANELS.includes(t))) && L.boxes === 8, `${tag}, tokens off: the three token panels and their row are gone, eight panels left (${L.boxes})`);
          ok(L.notes.join("\n") === TOKENS_OFF && !L.solo, `${tag}, tokens off: one quiet line says so (${L.notes.join(" / ")})`);
        }
        if (how === "filling") {
          const k = L.labels.indexOf("Output tokens");
          ok(k === 3 && L.subs[k] === FILLING && L.figures[k] === "0" && !L.changes[k] && !L.sparks[k] && (L.text.match(/Filling in from your transcripts…/g) ?? []).length === 1, `${tag}, filling: the tokens figure says it's filling in, with no change and no small bars (${L.subs[k]})`);
          ok(tokHidden && L.boxes === 8 && !L.notes.some((p) => /tokens/i.test(p)), `${tag}, filling: the token panels wait, with no line about tokens (${L.boxes}; ${L.notes.join(" / ") || "no notes"})`);
          await p.waitForTimeout(5600);
          ok(reads >= 2, `${tag}, filling: read again within 5 s (${reads})`);
        }
        if (how === "short") {
          const since = await p.evaluate(() => fetch("/api/insights?range=week").then((r) => r.json()).then((j) => j.since));
          const words = `Counting began ${new Date(since).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.`;
          ok(L.basis.includes(words), `${tag}, short history: ${words} (${L.basis})`);
          ok(!L.sparks.some(Boolean) && !L.basis.includes("Each small bar"), `${tag}, short history: under three counted ranges, no small bars under the figures (${L.sparks.join(",")})`);
          const empties = await p.evaluate(() => ({ time: document.querySelectorAll("#in-needs .nobar").length, tips: [...document.querySelectorAll("#in-needs [data-tip]")].filter((e) => (e as HTMLElement).dataset.tip!.includes("Before counting began")).length }));
          ok(empties.time >= 1 && empties.tips >= 1, `${tag}, short history: days before counting began are drawn empty, not as zero (${JSON.stringify(empties)})`);
          ok(!L.changes.some(Boolean), `${tag}, short history: no change while the block before started before counting`);
        }
        layoutChecks(L, size.width, `${tag}, ${how}`);
        await p.evaluate(() => document.getElementById("content")!.scrollTo({ top: 0 }));
        await shot(p, how);
        ok(errs.length === 0, `${tag}, ${how}: nothing errors (${errs.join(" | ").slice(0, 200)})`);
        await p.close();
      }
    }

    // A middle width, 1000 px: the demo's five figures as many to a row as fit; with tokens off,
    // its four in one row.
    for (const how of ["", "off"]) {
      const tag = `insights, 1000 px${how ? ", tokens off" : ""}`;
      const p = await browser.newPage({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: 2 });
      const errs = errorsOf(p);
      if (how) await routeDoctored(p, how);
      await p.goto(base + "/");
      await p.waitForSelector("#week .card");
      await p.evaluate(() => localStorage.setItem("csm-insights-range", "week"));
      await openInsights(p);
      const L = await looks(p);
      const t = tileLayout(L, 1000);
      ok(how ? t.counts.join() === "4" : t.ok, `${tag}: the figures ${how ? "in one row" : "as many to a row as fit"} (${t.counts.join("+")})`);
      layoutChecks(L, 1000, tag);
      await p.screenshot({ path: join(OUT, `mid-insights${how ? "-off" : ""}.png`) });
      ok(errs.length === 0, `${tag}: nothing errors (${errs.join(" | ").slice(0, 200)})`);
      await p.close();
    }

    // In the app: its toolbar's setView opens Insights, the page says which view to the app, and a reply that comes
    // back after a newer one is dropped.
    {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      const errors = errorsOf(page);
      await page.addInitScript(() => { (window as any).__posts = []; (window as any).webkit = { messageHandlers: { strip: { postMessage: (m: any) => (window as any).__posts.push(m) } } }; });
      let first = true;
      await page.route("**/api/insights?range=day", async (r: any) => { const res = await r.fetch(); if (first) { first = false; await Bun.sleep(1500); } r.fulfill({ response: res }); });
      await page.goto(base + "/?embed");
      await page.waitForSelector("#week .card");
      await page.evaluate(() => (window as any).csm.setView("insights"));
      await page.waitForSelector('#insights:not([hidden])[data-settled="true"]');
      ok(await page.evaluate(() => !(window as any).__posts.some((m: any) => m.view)), "insights, in the app: the app's setView opens it without echoing back");
      await page.evaluate(() => (document.querySelector('[data-view="insights"]') as HTMLElement).click());
      await page.evaluate(() => (document.querySelector('[data-view="week"]') as HTMLElement).click());
      await page.evaluate(() => (document.querySelector('[data-view="insights"]') as HTMLElement).click());
      ok(await page.evaluate(() => (window as any).__posts.some((m: any) => m.view === "insights")), "insights, in the app: a click tells the app's toolbar");
      await page.waitForSelector('#insights[data-settled="true"]');
      await page.selectOption("#in-range", "day");
      await page.waitForTimeout(100);
      await page.selectOption("#in-range", "month");
      await page.waitForSelector('#insights[data-range="month"][data-settled="true"]');
      await page.waitForTimeout(1800);
      // A late day reply would have drawn the needs chart every 3 hours and 24-hour words under the figures.
      const st = await page.evaluate(() => [document.getElementById("insights")!.dataset.range, document.querySelector("#insights .pick-text")!.textContent, document.getElementById("in-needsby")!.textContent, document.getElementById("in-basis")!.textContent]);
      ok(st[0] === "month" && st[1] === "last 30 days" && st[2] === "By day" && st[3]!.includes("the 30 days before") && !st[3]!.includes("24 hours"), `insights: a reply that comes back after a newer one is dropped (${st.join(" | ")})`);
      ok(errors.length === 0, `insights, in the app: nothing errors (${errors.join(" | ").slice(0, 200)})`);
      await page.close();
    }
    // A working card's plan: each step where it is, all 4 px tall with 2 px corners on the same
    // middle. The step it's on is a lighter blue than a done one, breathing; under Reduce Motion
    // it rests in that blue. The
    // track is --color-fill-strong, and a step left for later looks like any step to do, with
    // the bar's tooltip naming it. The demo's --edge plans out of order: cpippp and cicpp.
    const barOf = (c: any) => c.evaluate((el: HTMLElement) => {
      const probe = (v: string) => { const p = document.createElement("span"); p.style.background = v; document.body.appendChild(p); const bg = getComputedStyle(p).backgroundColor; p.remove(); return bg; };
      return {
        cls: el.className, tip: el.querySelector(".bar")?.getAttribute("title") ?? "",
        segs: ([...el.querySelectorAll(".bar .segs span")] as HTMLElement[]).map((s) => { const cs = getComputedStyle(s), r = s.getBoundingClientRect(); return { cls: s.className, bg: cs.backgroundColor, h: cs.height, rad: cs.borderTopLeftRadius, mid: (r.top + r.bottom) / 2, anim: cs.animationName }; }),
        strong: probe("var(--color-fill-strong)"), fill: probe("var(--color-fill)"), onNeeds: probe("var(--color-on-needs)"), nowNeeds: probe("color-mix(in srgb, var(--color-on-needs) 55%, transparent)"),
      };
    });
    const PLAN = "Fix the flaky checkout test", SKIPPED = "Tidy the onboarding emails", BACK = "Speed up the image uploads";
    const want = (steps: string) => [...steps].map((m) => (m === "c" ? "on" : m === "i" ? "now" : "")).join(",");
    for (const still of [false, true]) {
      const tag = still ? "plan bar, Reduce Motion" : "plan bar";
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, reducedMotion: still ? "reduce" : "no-preference" });
      await page.goto(base + "/");
      for (const t of [PLAN, SKIPPED, BACK]) await card(page, t).locator(".bar .segs span.now").waitFor({ timeout: 10_000 });
      await settle(page);
      const m = await barOf(card(page, PLAN));
      const on = m.segs.find((s: any) => s.cls === "on")!, now = m.segs.find((s: any) => s.cls === "now")!, todo = m.segs.find((s: any) => s.cls === "")!;
      ok(/\bworking\b/.test(m.cls) && want("ccipp") === m.segs.map((s: any) => s.cls).join(","), `${tag}: the checkout plan draws done, done, on it, to do, to do (${m.segs.map((s: any) => s.cls || "plain").join(", ")})`);
      ok(now.h === "4px" && now.rad === "2px" && on.h === "4px" && todo.h === "4px" && on.rad === "2px" && Math.abs(now.mid - on.mid) <= 0.5 && Math.abs(todo.mid - on.mid) <= 0.5,
        `${tag}: every step 4 px on the same middle (${now.h}/${now.rad} against ${on.h}/${on.rad}, middles ${now.mid}, ${on.mid})`);
      ok(now.bg === "rgb(160, 181, 252)" && now.bg !== on.bg, `${tag}: the step it's on is a lighter blue than a done step (${now.bg} against ${on.bg})`);
      ok(todo.bg === m.strong && m.strong !== m.fill, `${tag}: a step to do is on the stronger track, --color-fill-strong (${todo.bg}, fill ${m.fill})`);
      ok(now.anim === (still ? "none" : "step-wide"), `${tag}: it ${still ? "rests" : "breathes"} (${now.anim})`);
      // Out of order, each step where it is.
      const sk = await barOf(card(page, SKIPPED)), bk = await barOf(card(page, BACK));
      ok(sk.segs.map((s: any) => s.cls).join(",") === want("cpippp"), `${tag}: a plan that skipped step 2 draws on, plain, now, plain, plain, plain (${sk.segs.map((s: any) => s.cls || "plain").join(", ")})`);
      ok(sk.segs[1].bg === sk.segs[3].bg && sk.segs[1].h === sk.segs[3].h && sk.segs[1].bg === m.strong, `${tag}: the step left for later looks like any step to do (${sk.segs[1].bg}, ${sk.segs[1].h})`);
      ok(sk.tip === "Plan: 1 of 6 steps done, now on step 3; step 2 left for later", `${tag}: its tooltip names the step left for later (${sk.tip})`);
      ok(bk.segs.map((s: any) => s.cls).join(",") === want("cicpp"), `${tag}: a plan that went back to step 2 draws on, now, on, plain, plain (${bk.segs.map((s: any) => s.cls || "plain").join(", ")})`);
      // Step 2 is the one it's on, so nothing is behind: no step left for later.
      ok(bk.tip === "Plan: 2 of 5 steps done, now on step 2", `${tag}: its tooltip names no step left for later, as none is (${bk.tip})`);
      ok(sk.segs[2].h === "4px" && bk.segs[1].h === "4px" && sk.segs[2].anim === now.anim && bk.segs[1].anim === now.anim, `${tag}: out of order, the step it's on keeps the same height and ${still ? "rests" : "breathes"}`);
      if (!still) for (const [t, f] of [[PLAN, "plan-bar"], [SKIPPED, "plan-bar-skipped"], [BACK, "plan-bar-back"]]) await card(page, t).screenshot({ path: join(OUT, `${f}.png`) });
      await page.close();
    }
    // On an amber card, in its ink: done steps in it, the one it's on lighter and still taller,
    // the rest a faint black. And from a changed state, through a stand-in for the stream: two
    // steps left for later named together, and a plan from a server that sends no steps, drawn
    // done ones first and then the one it's on.
    {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
      await page.addInitScript(() => { (window as any).EventSource = function () { const e = { close() {}, addEventListener() {} }; (window as any).__es = e; return e; }; });
      await page.goto(base + "/");
      await page.waitForFunction(() => (window as any).__es?.onmessage);
      await page.evaluate(() => (window as any).__es.onopen?.());
      const st = (await (await fetch(`${base}/api/state`)).json()) as any;
      const by = (t: string) => st.sessions.find((x: any) => x.title === t);
      Object.assign(by(PLAN), { status: "waiting", needsYou: true });
      by(BACK).plan = { done: 1, total: 5, current: "Test on a phone", index: 4, steps: "cppip" };
      delete by(SKIPPED).plan.steps; // done 1, on step 3: c, p, i, p, p, p
      await page.evaluate((d: string) => (window as any).__es.onmessage({ data: d }), JSON.stringify({ ...st, now: Date.now() }));
      await card(page, PLAN).locator(".bar .segs span.now").waitFor();
      await page.waitForFunction((t: string) => [...document.querySelectorAll("#week .card")].some((c) => c.querySelector(".title")?.textContent?.includes(t) && c.classList.contains("waiting")), PLAN);
      await settle(page);
      const a = await barOf(card(page, PLAN));
      const on = a.segs.find((s: any) => s.cls === "on")!, now = a.segs.find((s: any) => s.cls === "now")!, todo = a.segs.find((s: any) => s.cls === "")!;
      ok(/\bwaiting\b/.test(a.cls) && !/\bstale\b/.test(a.cls) && on.bg === a.onNeeds && now.bg === a.nowNeeds && now.bg !== on.bg && todo.bg === "rgba(0, 0, 0, 0.2)",
        `plan bar, amber card: done steps in its ink, the one it's on lighter, the rest a faint black (${on.bg}, ${now.bg}, ${todo.bg})`);
      ok(now.h === "4px" && on.h === "4px" && Math.abs(now.mid - on.mid) <= 0.5 && now.anim === "none", `plan bar, amber card: the step it's on at the same height, and rests (${now.h}, ${on.h}, ${now.anim})`);
      await card(page, PLAN).screenshot({ path: join(OUT, "plan-bar-amber.png") });
      const two = await barOf(card(page, BACK)), old = await barOf(card(page, SKIPPED));
      ok(two.segs.map((s: any) => s.cls).join(",") === want("cppip") && two.tip === "Plan: 1 of 5 steps done, now on step 4; steps 2, 3 left for later", `plan bar: two steps left for later, named together (${two.tip})`);
      ok(old.segs.map((s: any) => s.cls).join(",") === want("cpippp") && old.tip === "Plan: 1 of 6 steps done, now on step 3; step 2 left for later", `plan bar: with no steps from the server, done ones first, then the one it's on (${old.segs.map((s: any) => s.cls || "plain").join(", ")}; ${old.tip})`);
      await page.close();
    }
    // Reduce Motion: the entrance and a range change only fade.
    {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
      await page.goto(base + "/");
      await page.waitForSelector("#week .card");
      await page.evaluate(() => localStorage.setItem("csm-insights-range", "week"));
      await page.evaluate(() => (document.querySelector('[data-view="insights"]') as HTMLElement).click());
      await page.waitForSelector("#insights.entering");
      // The design system stops every animation there; Insights fades in by a transition instead.
      const enter = await page.evaluate(() => ({ tile: getComputedStyle(document.querySelector("#insights .tile")!).animationName, box: getComputedStyle(document.querySelector("#insights .in-row > .box:not([hidden])")!).animationName, bar: getComputedStyle(document.querySelector("#insights .in-row svg .in-bar")!).animationName, spark: getComputedStyle(document.querySelector("#insights .tile .sp .in-bar")!).animationName, fade: (document.querySelector("#insights .in-main") as HTMLElement).style.transition }));
      ok(enter.tile === "none" && enter.box === "none" && enter.bar === "none" && enter.spark === "none" && /opacity/.test(enter.fade), `insights, Reduce Motion: the entrance only fades (${JSON.stringify(enter)})`);
      await page.waitForSelector('#insights[data-settled="true"]');
      await page.selectOption("#in-range", "day");
      await page.waitForSelector("#insights .in-row .regrow, #insights .in-row > .box.regrow");
      const change = await page.evaluate(() => ({ svg: (document.querySelector("#insights .in-row > .box.regrow svg") as HTMLElement).style.transition, spark: (document.querySelector("#insights .tiles.regrow .sp svg") as HTMLElement | null)?.style.transition ?? "none there", bar: getComputedStyle(document.querySelector("#insights .regrow svg .in-bar")!).animationName, band: getComputedStyle(document.querySelector("#insights .stack > span")!).transitionDuration }));
      ok(/opacity/.test(change.svg) && /opacity/.test(change.spark) && change.bar === "none" && /^0s/.test(change.band), `insights, Reduce Motion: a range change only fades (${JSON.stringify(change)})`);
      await page.close();
      // With motion: the entrance once, figures and panels rising and bars growing.
      const moving = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      await moving.goto(base + "/");
      await moving.waitForSelector("#week .card");
      await moving.evaluate(() => localStorage.setItem("csm-insights-range", "week"));
      await moving.evaluate(() => (document.querySelector('[data-view="insights"]') as HTMLElement).click());
      await moving.waitForSelector("#insights.entering");
      const m = await moving.evaluate(() => ({ tile: getComputedStyle(document.querySelector("#insights .tile")!).animationName, box: getComputedStyle(document.querySelector("#insights .in-row > .box:not([hidden])")!).animationName, bar: getComputedStyle(document.querySelector("#insights .in-row svg .in-bar")!).animationName, spark: getComputedStyle(document.querySelector("#insights .tile .sp .in-bar")!).animationName, heat: getComputedStyle(document.querySelector("#insights .heat i")!).animationName }));
      ok(m.tile === "in-rise" && m.box === "in-rise" && m.bar === "in-grow" && m.spark === "in-grow" && m.heat === "in-fade", `insights: the entrance raises the figures and panels, grows the bars and fades the hours in (${JSON.stringify(m)})`);
      await moving.close();
    }
    } finally {
      empty.kill();
      await empty.exited;
      rmSync(emptyDir, { recursive: true, force: true });
    }
  }

  // The scroll log (a bug hunt): off unless the app sets window.__csmScrollLog, and then a scroll
  // no wheel, key, touch or press made goes into local storage with its numbers and what the
  // page had just done; one from the wheel doesn't.
  {
    const off = await browser.newPage({ viewport: { width: 1280, height: 560 } });
    await off.goto(base + "/?embed");
    await off.waitForSelector("#week .card");
    await settle(off);
    await off.evaluate(() => localStorage.removeItem("csm-scroll-log"));
    await off.waitForTimeout(800);
    await off.evaluate(() => { document.getElementById("content")!.scrollTop += 240; });
    await off.waitForTimeout(200);
    ok((await off.evaluate(() => localStorage.getItem("csm-scroll-log"))) === null, "scroll log: off unless the app turns it on, nothing is kept");
    await off.close();
    const page = await browser.newPage({ viewport: { width: 1280, height: 560 } });
    await page.addInitScript(() => { (window as any).__csmScrollLog = true; });
    await page.goto(base + "/?embed");
    await page.waitForSelector("#week .card");
    await settle(page);
    const log = () => page.evaluate(() => JSON.parse(localStorage.getItem("csm-scroll-log") || "[]"));
    await page.evaluate(() => localStorage.removeItem("csm-scroll-log"));
    await page.waitForTimeout(800);
    await page.evaluate(() => { document.getElementById("content")!.scrollTop += 240; });
    await page.waitForTimeout(200);
    const l1 = await log();
    const e = l1[l1.length - 1];
    ok(l1.length === 1 && e.to - e.from >= 200 && typeof e.h === "number" && e.view === "week" && "did" in e && Object.keys(e).length === 12 && e.h0 <= e.h,
      `scroll log: a scroll nothing asked for is kept, numbers only (${JSON.stringify(e)})`);
    const box = (await page.locator("#content").boundingBox())!;
    await page.mouse.move(box.x + 200, box.y + 200);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(400);
    ok((await log()).length === 1, "scroll log: one from the wheel isn't");
    await page.close();
  }

  // A window tall enough for everything: no fade at all.
  const page = await browser.newPage({ viewport: { width: 1280, height: 4000 } });
  await page.goto(base + "/?embed");
  await page.waitForSelector("#week .card");
  await settle(page);
  const s = await content(page);
  ok(!s.below && !s.up && !s.down, "a window with nothing out of view: no fades");
  await page.close();
} finally {
  await browser.close();
  demo.kill();
  await demo.exited;
}
console.log(fails ? `${fails} failed. Screenshots in ${OUT}` : `All passed. Screenshots in ${OUT}`);
process.exit(fails ? 1 : 0);
