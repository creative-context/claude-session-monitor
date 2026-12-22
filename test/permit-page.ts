// Permissions answered from the card, in WebKit against a real server and made-up sessions: two
// asked at once show one after the other, a quick second click allows nothing you haven't read,
// and one the session still asks in its own dialog needs you again. `bun test/permit-page.ts
// [folder]`, about 20 s, port 4753; its screenshots go in the folder. Playwright comes from the
// mac-app-design clone, as in test/page.ts.
import { appendFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEMO_PAGE_KEY, demoKeyHash, pluginFetch } from "./keys.ts";

const { webkit } = await import(join(import.meta.dir, "..", "..", "mac-app-design", "node_modules", "playwright", "index.mjs"));
const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "csm-permit-shots-"));
mkdirSync(OUT, { recursive: true });
const dir = mkdtempSync(join(tmpdir(), "csm-permit-"));
for (const d of ["app", "projects"]) mkdirSync(join(dir, d));
const PORT = 4753, base = `http://127.0.0.1:${PORT}`;
const server = Bun.spawn(["bun", join(import.meta.dir, "..", "server.ts")], {
  stdout: "ignore", stderr: "ignore",
  env: { ...process.env, CSM_PORT: String(PORT), CSM_DIR: dir, CSM_APP_SESSIONS: join(dir, "app"), CSM_PROJECTS: join(dir, "projects"), CSM_CLOUD: "", CSM_TOKENS: "", CSM_NO_PROBE: "1", CSM_PAGE_KEY_SHA256: demoKeyHash(DEMO_PAGE_KEY) },
});

let fails = 0;
const ok = (cond: boolean, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) fails++; };
const sid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ev = (n: number, e: object) => appendFileSync(join(dir, "events.jsonl"), JSON.stringify({ t: Date.now(), sid: sid(n), cwd: "/work/garden", ...e }) + "\n");
const quit = new AbortController();
const hold = async (n: number, ask: { id: string; tool: string; what: string }) => {
  try {
    for (;;) {
      const { res } = await pluginFetch(`${base}/api/permission/${sid(n)}`, dir, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ask), signal: quit.signal });
      if (res.status !== 204) return res.status === 200 ? (await res.json()).decision : res.status;
    }
  } catch { return "stopped"; }
};
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/api/state`, { headers: { "x-csm": "1" } })).ok) break; } catch {} await Bun.sleep(100); }

const browser = await webkit.launch();
try {
  let n = 0;
  for (const size of [{ name: "wide", width: 1280, height: 700 }, { name: "narrow", width: 420, height: 700 }, { name: "strip", width: 280, height: 700 }]) {
    const two = ++n, still = ++n;
    ev(two, { ev: "UserPromptSubmit", prompt: `Turn the compost ${size.name}` });
    ev(two, { ev: "PreToolUse", tool: "Bash", d: "Mix the compost" });
    ev(two, { ev: "PreToolUse", tool: "Edit", d: "Edit the beds" });
    ev(still, { ev: "UserPromptSubmit", prompt: `Keep the seeds ${size.name}` });
    ev(still, { ev: "PreToolUse", tool: "SaveSeeds", d: "Save the list" });
    const a = hold(two, { id: `a${n}`, tool: "Bash", what: "make compost" });
    await Bun.sleep(100);
    let bDone: unknown;
    void hold(two, { id: `b${n}`, tool: "Edit", what: "/work/garden/beds.md" }).then((d) => (bDone = d));
    let cDone: unknown;
    const c = hold(still, { id: `c${n}`, tool: "SaveSeeds", what: "tomato list" });
    void c.then((d) => (cDone = d));

    const page = await browser.newPage({ viewport: size });
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await page.addInitScript((k: string) => Object.defineProperty(window, "__csmKey", { value: k, writable: false }), DEMO_PAGE_KEY);
    await page.goto(base);
    const card = (x: number) => page.locator(`[data-sid="${sid(x)}"]`).first();
    const says = async (x: number, what: string, words: RegExp) => {
      const seen = await card(x).filter({ hasText: words }).waitFor({ timeout: 6000 }).then(() => true, () => false);
      ok(seen, `${size.name}: ${what}`);
      if (!seen) console.log("     it says:", await card(x).innerText().catch(() => "no card"));
    };
    const shot = async (what: string) => { await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, `${size.name}-${what}.png`) }); };
    const allow = (x: number) => card(x).locator('[data-permit="allow"]');

    await says(two, "the first ask shows", /make compost/);
    await allow(still).waitFor();
    await shot("1-asks");
    // Two quick clicks in the same place: the second lands on nothing.
    const at = (await allow(two).boundingBox())!;
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await page.waitForTimeout(350);
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    ok((await a) === "allow", `${size.name}: the click allows the first`);
    await says(two, "it says what you decided", /You allowed it|Allowed/);
    await shot("2-allowed");
    await says(two, "then the second ask shows", /beds\.md/);
    ok(cDone === undefined, `${size.name}: a quick second click decides nothing on another session's card that moved there (${cDone})`);
    ok(bDone === undefined, `${size.name}: a quick second click decides nothing on the second (${bDone})`);
    ok((await allow(two).count()) === 1 && (await card(two).locator('[data-permit="deny"]').count()) === 1, `${size.name}: with its own Allow and Deny`);

    await allow(still).click();
    ok((await c) === "allow", `${size.name}: the other session's ask is allowed`);
    ev(still, { ev: "PermissionRequest", tool: "SaveSeeds" });
    await says(still, "still asked in its dialog, the card says so", /Still wants permission to use SaveSeeds/);
    ok((await card(still).locator("[data-permit]").count()) === 0, `${size.name}: with no buttons that do nothing`);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(over <= 0, `${size.name}: nothing runs past the window (${over})`);
    await shot("3-second-and-still");
    await card(two).locator('[data-permit="deny"]').click();
    for (let i = 0; i < 20 && bDone === undefined; i++) await Bun.sleep(100);
    ok(bDone === "deny", `${size.name}: Deny refuses the second (${bDone})`);
    ok(!errors.length, `${size.name}: no page errors ${errors.join("; ")}`);
    await page.close();
    for (const x of [two, still]) ev(x, { ev: "SessionEnd" });
  }
} finally {
  quit.abort();
  await browser.close();
  server.kill();
}
console.log(fails ? `${fails} failed` : "All passed", `\nScreenshots in ${OUT}`);
process.exit(fails ? 1 : 0);
