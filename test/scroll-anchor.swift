// Last 7 Days in the system's WebKit, the app's own engine: the list never scrolls by itself when
// cards move. Playwright's WebKit doesn't keep a scroll anchor the way the system's does, so
// test/page.ts can't see this. In a short list box, as in a short app window:
//   - the row at the top of the view becomes a card (its session starts working) and glides up
//     into Active: the list doesn't follow it;
//   - a card above the view finishes and moves after it (Active's cards wrap up a slot): the
//     list doesn't move;
//   - six new cards come into Active above: with the view in the rows, the row you were looking at
//     stays where it was on screen, on every frame of the glide and at its end; with the view
//     inside Active (a grid that wraps, so every card moves a slot), the list doesn't move. Besides
//     400 and 700 the view is put near the end of the list, where the glide used to run out of
//     room: the demo's sessions are spread over the week back from now, so which section is where
//     changes with the hour, and the end is always there;
//   - the last row of a day, cut by the view's top with the next day's head in view, becomes a
//     card: its day stays where it is on screen while the cards glide and after (WebKit pulled the
//     list by a row's height once the glide ended, back to what it followed before);
//   - a second update comes while the cards still glide: the row in view stays, and WebKit keeps
//     the view again once it's over;
//   - with the list scrolled into Active, into the rows and near the end (a glide cut short there),
//     a card, row or day head crossing the top edge shows as far as it's under and one wholly in
//     view shows whole, on every frame of the glide and after it.
// It opens a borderless window on the Mac's built-in screen for about a minute (WebKit draws
// nothing in a hidden window). Run the demo first:
//
//   bun test/demo.ts 4798 &
//   swift test/scroll-anchor.swift http://127.0.0.1:4798/
import AppKit
import WebKit

guard CommandLine.arguments.count > 1, let url = URL(string: CommandLine.arguments[1]) else {
  print("usage: swift test/scroll-anchor.swift <demo page url>")
  exit(2)
}
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let screen = NSScreen.screens.first(where: { $0.localizedName.contains("Built-in") || $0.localizedName.contains("Color LCD") }) ?? NSScreen.main!
let window = NSWindow(contentRect: NSRect(origin: screen.frame.origin, size: NSSize(width: min(1600, screen.frame.width), height: 350)),
                      styleMask: [.borderless], backing: .buffered, defer: false)
let config = WKWebViewConfiguration()
// A stand-in for the stream, so the test hands the page each state itself.
config.userContentController.addUserScript(WKUserScript(source: """
  window.EventSource = function () { const e = { close() {}, addEventListener() {} }; window.__es = e; return e; };
  window.__moves = [];
  addEventListener("DOMContentLoaded", () => {
    const c = document.querySelector(".content"); let last = 0;
    c.addEventListener("scroll", () => { if (Math.abs(c.scrollTop - last) >= 1) window.__moves.push([Math.round(last), Math.round(c.scrollTop)]); last = c.scrollTop; });
  });
""", injectionTime: .atDocumentStart, forMainFrameOnly: true))
let web = WKWebView(frame: NSRect(origin: .zero, size: window.frame.size), configuration: config)
window.contentView = web
window.level = .floating
window.orderFrontRegardless()

let test = """
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 50 && typeof window.__es?.onmessage !== "function"; i++) await sleep(100);
  const st = await (await fetch("/api/state")).json();
  const send = (s) => window.__es.onmessage({ data: JSON.stringify({ ...s, now: Date.now() }) });
  const c = document.querySelector(".content");
  send(st); await sleep(1500);
  const out = [];
  const topRow = () => [...document.querySelectorAll("#week .hrow[data-sid]")].find((x) => {
    const r = x.getBoundingClientRect(), b = c.getBoundingClientRect(); return r.bottom > b.top + 4 && r.top < b.bottom - 4; });
  const yOf = (sid) => { const el = document.querySelector(`#week [data-sid="${sid}"]`); return el ? Math.round(el.getBoundingClientRect().top - c.getBoundingClientRect().top) : null; };
  const working = st.sessions.find((x) => x.status === "working");
  out.push(`(list box ${c.clientHeight} px)`);
  // A card wholly above the view that waits on you finishes: it moves after the view.
  for (const at of [250, 300]) {
    c.scrollTop = at; await sleep(300); window.__moves = [];
    const b = c.getBoundingClientRect();
    const above = [...document.querySelectorAll("#week .card[data-sid]")].find((x) => x.getBoundingClientRect().bottom <= b.top && ["asks", "waiting", "needs"].some((k) => x.classList.contains(k)));
    if (!above) { out.push(`FAIL card finishes at ${at}: no card that waits on you above the view`); continue; }
    const sid = above.dataset.sid;
    send({ ...st, sessions: st.sessions.map((x) => (x.sid === sid ? { ...x, status: "done", needsYou: false, answers: undefined, ask: undefined, since: Date.now(), last: Date.now() } : x)) });
    await sleep(1300);
    out.push(`${window.__moves.length ? "FAIL" : "PASS"} card finishes at ${at}: the list stays at ${at} (${Math.round(c.scrollTop)}, moves ${JSON.stringify(window.__moves)})`);
    send(st); await sleep(1300);
  }
  for (const at of [400, 700]) {
    // The top row's session starts working: the row becomes a card and glides into Active.
    c.scrollTop = at; await sleep(300); window.__moves = [];
    let row = topRow();
    if (!row) { out.push(`FAIL row to card at ${at}: no row in view`); continue; }
    let sid = row.dataset.sid;
    send({ ...st, sessions: st.sessions.map((x) => (x.sid === sid ? { ...x, status: "working", needsYou: false, since: Date.now(), last: Date.now() } : x)) });
    await sleep(1300);
    out.push(`${window.__moves.length ? "FAIL" : "PASS"} row to card at ${at}: the list stays at ${at} (${Math.round(c.scrollTop)}, moves ${JSON.stringify(window.__moves)})`);
    send(st); await sleep(1300);
  }
  // Six new sessions come into Active above.
  const end = c.scrollHeight - c.clientHeight;
  // A short list has no room near its end; the very top doesn't hold by design.
  for (const want of [400, 700, end - 290, end - 150, end - 20].filter((p) => p > 0)) {
    c.scrollTop = want; await sleep(300); window.__moves = [];
    const at = Math.round(c.scrollTop);
    const row = topRow();
    if (!row) { out.push(`FAIL new cards above at ${at}: no row in view`); continue; }
    const sid = row.dataset.sid;
    const y0 = yOf(sid);
    // Where the view's top is: in Active's grid, or in the rows.
    const b2 = c.getBoundingClientRect();
    const inActive = [...document.querySelectorAll("#week .grid > .card")].some((x) => { const r = x.getBoundingClientRect(); return r.top <= b2.top + 2 && r.bottom > b2.top; });
    const fresh = [1, 2, 3, 4, 5, 6].map((k) => ({ ...working, sid: `00000000-0000-4000-8000-0000000abc0${k}`, title: `Made-up new session ${k}`, first: Date.now(), since: Date.now(), last: Date.now() }));
    // The row's place on screen on every frame while the cards glide, not only once they're still.
    let worst = 0, watching = true;
    const watch = () => { const y = yOf(sid); if (y !== null && Math.abs(y - y0) > Math.abs(worst)) worst = y - y0; if (watching) requestAnimationFrame(watch); };
    send({ ...st, sessions: [...fresh, ...st.sessions] });
    requestAnimationFrame(watch);
    await sleep(1300);
    watching = false;
    const y1 = yOf(sid);
    if (inActive) out.push(`${window.__moves.length ? "FAIL" : "PASS"} new cards above at ${at}, the view inside Active: the list stays at ${at} (${Math.round(c.scrollTop)}, moves ${JSON.stringify(window.__moves)}; a row below ${y0} → ${y1})`);
    else out.push(`${Math.abs(y1 - y0) <= 2 && Math.abs(worst) <= 2 ? "PASS" : "FAIL"} new cards above at ${at}, the view in the rows: the row in view stays on screen, also while they glide (${y0} → ${y1}, at most ${worst} px off on the way; list ${at} → ${Math.round(c.scrollTop)})`);
    send(st); await sleep(1300);
  }
  const gTop = (g) => Math.round(g.getBoundingClientRect().top - c.getBoundingClientRect().top);
  // The last row of a day, cut by the view's top with the next day's head in view, becomes a card.
  {
    const g = [...document.querySelectorAll("#week .wside .group")].find((x) => x.nextElementSibling?.classList.contains("group") && x.querySelectorAll(".hrow[data-sid]").length >= 2);
    if (!g) out.push("FAIL last row of a day to card: no day of two rows or more with another day after it");
    else {
      const rows = g.querySelectorAll(".hrow[data-sid]"), last = rows[rows.length - 1], sid = last.dataset.sid;
      c.scrollTop += last.getBoundingClientRect().top - c.getBoundingClientRect().top + 30; await sleep(300);
      const at = Math.round(c.scrollTop), y0 = gTop(g);
      let worst = 0, watching = true;
      const watch = () => { const d = gTop(g) - y0; if (Math.abs(d) > Math.abs(worst)) worst = d; if (watching) requestAnimationFrame(watch); };
      send({ ...st, sessions: st.sessions.map((x) => (x.sid === sid ? { ...x, status: "working", needsYou: false, since: Date.now(), last: Date.now() } : x)) });
      requestAnimationFrame(watch);
      await sleep(1300);
      watching = false;
      out.push(`${Math.abs(worst) <= 2 ? "PASS" : "FAIL"} last row of ${g.getAttribute("aria-label")} to card at ${at}: the day stays on screen, also while the cards glide (${y0} → ${gTop(g)}, at most ${worst} px off on the way; list ${at} → ${Math.round(c.scrollTop)})`);
      send(st); await sleep(1300);
    }
  }
  // A second update while the cards still glide.
  {
    c.scrollTop = Math.max(1, end - 150); await sleep(300);
    const at = Math.round(c.scrollTop), row = topRow();
    if (!row) out.push(`FAIL glide cut short at ${at}: no row in view`);
    else {
      const sid = row.dataset.sid, y0 = yOf(sid);
      const fresh = (n) => Array.from({ length: n }, (_, k) => ({ ...working, sid: `00000000-0000-4000-8000-0000000abd${String(k).padStart(2, "0")}`, title: `Made-up new session ${k + 1}`, first: Date.now(), since: Date.now(), last: Date.now() }));
      let worst = 0, watching = true;
      const watch = () => { const y = yOf(sid); if (y !== null && Math.abs(y - y0) > Math.abs(worst)) worst = y - y0; if (watching) requestAnimationFrame(watch); };
      send({ ...st, sessions: [...fresh(3), ...st.sessions] });
      requestAnimationFrame(watch);
      await sleep(150);
      send({ ...st, sessions: [...fresh(9), ...st.sessions] });
      await sleep(1300);
      watching = false;
      const y1 = yOf(sid), anchor = c.style.overflowAnchor;
      out.push(`${Math.abs(y1 - y0) <= 2 && Math.abs(worst) <= 2 && !anchor ? "PASS" : "FAIL"} glide cut short at ${at}: the row in view stays on screen (${y0} → ${y1}, at most ${worst} px off on the way), and WebKit keeps the view again (overflow-anchor "${anchor}"; list ${at} → ${Math.round(c.scrollTop)})`);
      send(st); await sleep(1300);
    }
  }
  // The top edge while the cards glide, with the list scrolled: a card or row crossing the view's
  // top is cut and faded by how far it's under, and one wholly in view shows whole, on every frame
  // of the glide, through a second update that cuts it short, and as the edge goes back to its view
  // timelines after. The layout moves the cards with a translate, and a view timeline reads where a
  // box is laid out, not where it's drawn: every card took the same place for the glide, and the
  // list went dark, or out, each time something moved.
  {
    const shown = (el, h) => {
      const cs = getComputedStyle(el), f = /opacity[(]([0-9.]+)[)]/.exec(cs.filter), k = /inset[(]([0-9.]+)(px|%)/.exec(cs.clipPath);
      return { o: f ? +f[1] : 1, cut: k ? (k[2] === "%" ? (+k[1] / 100) * h : +k[1]) : 0 };
    };
    const g0 = document.querySelector("#week .grid > .card[data-sid]");
    c.scrollTop = 0; await sleep(200);
    const activeCut = g0 ? Math.round(g0.getBoundingClientRect().top - c.getBoundingClientRect().top + g0.getBoundingClientRect().height * 0.35) : 70;
    const fresh = (n, tag) => Array.from({ length: n }, (_, k) => ({ ...working, sid: `00000000-0000-4000-8000-0000000a${tag}${String(k).padStart(2, "0")}`, title: `Made-up new session ${k + 1}`, first: Date.now(), since: Date.now(), last: Date.now() }));
    for (const [want, cutShort] of [[activeCut, false], [400, false], [Math.max(1, end - 150), true]]) {
      c.scrollTop = want; await sleep(300);
      const at = Math.round(c.scrollTop);
      let worst = { off: 0 }, frames = 0, glided = false, watching = true;
      const look = () => {
        frames++;
        glided ||= document.querySelector("#week")?.classList.contains("is-animated");
        const b = c.getBoundingClientRect();
        for (const el of document.querySelectorAll("#week .card[data-sid], #week .hrow[data-sid], #week .group-head")) {
          if (el.closest("[data-leaving]")) continue;
          const r = el.getBoundingClientRect();
          if (r.height < 4 || r.bottom <= b.top + 1 || r.top >= b.bottom - 1) continue; // out of view
          const under = Math.max(0, b.top - r.top), want = Math.max(0, 1 - under / r.height / 0.7), s = shown(el, r.height);
          const off = Math.max(Math.abs(s.o - want), el.matches(".group-head") ? 0 : Math.abs(s.cut - under) / r.height);
          if (off > worst.off) worst = { off, sid: el.dataset.sid.slice(-4), y: Math.round(r.top - b.top), o: +s.o.toFixed(2), want: +want.toFixed(2), frame: frames };
        }
        if (watching) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
      await sleep(100); // a few frames at rest first: the check holds there too
      send({ ...st, sessions: [...fresh(1, "e"), ...st.sessions] });
      if (cutShort) { await sleep(150); send({ ...st, sessions: [...fresh(4, "f"), ...st.sessions] }); }
      await sleep(1300);
      watching = false;
      const ok = glided && frames > 20 && worst.off <= 0.15;
      out.push(`${ok ? "PASS" : "FAIL"} top edge while cards glide at ${at}${cutShort ? ", cut short" : ""}: what crosses the top shows as far as it's under, the rest whole (${glided ? "glided" : "no glide"}, ${frames} frames, worst ${worst.off.toFixed(2)}${worst.sid ? ` on …${worst.sid} at ${worst.y} px, frame ${worst.frame}: shows ${worst.o}, should ${worst.want}` : ""})`);
      send(st); await sleep(1300);
    }
  }
  return out.join("\\n");
"""
class Nav: NSObject, WKNavigationDelegate {
  func webView(_ w: WKWebView, didFinish _: WKNavigation!) {
    w.callAsyncJavaScript(test, arguments: [:], in: nil, in: .page) { r in
      switch r {
      case .success(let v):
        let text = v as? String ?? ""
        print(text)
        exit(text.contains("FAIL") ? 1 : 0)
      case .failure(let e):
        print("FAIL the test didn't run: \(e)")
        exit(1)
      }
    }
  }
}
let nav = Nav()
web.navigationDelegate = nav
web.load(URLRequest(url: url))
DispatchQueue.main.asyncAfter(deadline: .now() + 120) { print("FAIL timed out"); exit(1) }
app.run()
