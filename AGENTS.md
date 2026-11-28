# Instructions for AI agents working on this repository

This is **Claude Session Monitor**: a Mac app that shows the user's Claude Code sessions as they run, what each one is doing, which ones need the user, and their scheduled tasks. Everything stays on the user's Mac.

## Layout

- `hooks/session-hook.sh` and `hooks/event.jq`: the hook Claude Code runs on every event. It appends one compact line to `~/.claude-session-monitor/events.jsonl`. `hooks/statusline.sh`: the status line that saves the plan's weekly and 5-hour usage to `usage.json`; the server runs Claude Code in a hidden terminal so it runs (`probeUsage`), every 10 minutes at most and only after a hook event since the last reading.
- `install-hooks.ts`: adds or removes the hook's entries in `~/.claude/settings.json`, after a dated backup.
- `app/ShellKit.swift`: the native shell's shared parts (the log, running and replacing the server, the page view), vendored from `mac-app-kit` (`creative-context/mac-app-kit`) with `src/server-kit.ts`; never edit it. `app/build.sh` compiles it with `main.swift`.
- `src/server-kit.ts` and `kit.json`: the server's life shared by the family's apps, vendored from `mac-app-kit` (`bun ../mac-app-kit/tools/vendor.ts .`, from a clone of `creative-context/mac-app-kit` next to this folder); never edit it. `kit.json` names the version, the repo and the commit the copy was taken at. It holds the host check, exit 3, stopping with the app, `safe()`, `/api/state` and the stream, the page's files and the 3 s tick.
- `server.ts`: the Bun server. Reads the events, the end of each transcript and the Claude app's session files and `scheduled-tasks.json`, keeps one small state per session, saves it to `sessions.db`, and streams it to the page. The file itself is the web server, the timers and startup (only when run, behind `import.meta.main`): changes go out on `bump()`, not on a poll, and one 3 s tick does what changes with the clock; each part is wrapped so a throw is logged and the rest goes on; its parts live in `src/`, one per job, and import without side effects:
  - `config.ts` folders and time limits; `state.ts` the types and the shared state (sessions, tasks, the version that bumps on each change, and the sessions changed since the last write: `bump(s)` names one, `bump()` marks all, `bumpView()` none).
  - `session.ts` the state machine (`apply`); `log.ts` reading, rotating and replaying `events.jsonl`; `turns.ts` process checks and how a turn ended.
  - `db.ts` `sessions.db` and History; `desktop.ts` the Claude app's session files; `agents.ts` subagents, workflows and background commands.
  - `answers.ts` answering a session from its card: the buttons, the reply handed over at once, and `/api/answer/:sid` (the page) and `/api/answer/:sid/next` (the mod's long poll), in memory only.
  - `advisor.ts` the advisor a session has turned on (Claude Code's `/advisor`) and its model, searched for once in the whole transcript, from the end back, then read as it grows; kept in `sessions.db` with how far it read.
  - `keys.ts` who may act on a session: the window's key (made by the app at each launch, in its page only; the server gets its SHA-256 as `CSM_PAGE_KEY_SHA256`) for sending an answer and deciding a permission, and the plugin's key (`plugin.key`, written at each start, 0600) for its ask and its hold, with every reply to the plugin carrying `x-csm-proof`, an HMAC-SHA256 of its nonce. Pin and open keep the `x-csm` header alone.
  - `permissions.ts` allowing or denying a permission from the card: what the session asks (one line, in memory only), `/api/permission/:sid` (the mod's long poll) and `/api/permission/:sid/decide` (the page).
  - `tasks.ts` scheduled tasks and reminders; `usage.ts` plan usage and its probe; `snapshot.ts` what the page gets, with the "needs you" rule and the `attention` list built from it.
  - `worked.ts` each session's time working per day, for the Most active filter: counted on each status change in `setStatus`, only past how far it was counted, so reading the log again never counts twice; kept in `sessions.db`.
  - `cloud.ts` cloud sessions, only with `CSM_CLOUD=1` (the app's setting, off by default): the sessions list the Claude app keeps in its web cache (`CSM_CLAUDE_WEB` moves it for tests), decoded in memory by `webcache.ts` (its three layers are in `docs/architecture.md`; no dependencies), reread when its files change, at most every 10 s; cloud rows only, as `cloud:<id>` cards with `kind: "cloud"`, never in `sessions.db`; `/api/open/cloud:<id>` opens the app's `claude://code/<id>` link. Made-up caches for tests and `--edge` come from `test/cloud-cache.ts`.
- `closing.ts`: the rules that read a turn's closing message (done, asks you, or passes on another session's question), with its cases in `test/closing.test.ts` (`bun test`).
- `cron.ts`: cron schedules in local time: next run, previous run, and the schedule in words.
- `public/index.html`: the page, its script and its own styles (layout, the usage meter and strip, menus). The tokens, the base and the shared components come from the family's design system, `mac-app-design` (`creative-context/mac-app-design`, cloned next to this folder), vendored as `public/design-tokens.css`, `design-base.css`, `design-components.css`, `design-dataviz.css`, `design-icons.js` and `design.json` (the version, the repo and the commit); never edit those. The Amber look (black window, solid gray cards, amber for what needs you, indigo for the main action) in the system fonts (SF Pro, SF Mono), with no font files.
- `public/anime-layout.js`: anime.js's layout module (`createLayout`), MIT, built from the npm package with `bun build` (its header says how). It animates Last 7 Days; the page works without it. Never load it from a CDN: the app makes one network request only.
- `plugin/` and `.claude-plugin/marketplace.json`: the optional plugin (`session-monitor`), a Claude Code mod with two jobs and nothing on screen: it writes `usage.json` each time Claude Code measures the plan's limits, and it asks the server at 127.0.0.1 for an answer you clicked on the session's card and submits it as the session's next prompt. Check it with `claude plugin validate plugin` and `claude plugin test plugin`. Claude Code runs an installed copy, not this folder: after a change, bump `version` in `plugin/.claude-plugin/plugin.json`, then `claude plugin marketplace update claude-session-monitor` and `claude plugin update session-monitor@claude-session-monitor`; open sessions load the new version on their own.
- `app/main.swift`: the native app. `app/build.sh` builds it universal and puts the server, bundled into one `server.js` with `bun build`, the page, the hook and its installer into it.
- `test/scenarios.ts`: end-to-end checks against a server with its own temp folder. `test/demo.ts`: made-up sessions and tasks for screenshots. `test/page.ts`: the page in WebKit on the demo (Playwright from the `mac-app-design` clone), in every window size, with a screenshot of each state; run it after changing the page.
- `.github/workflows/ci.yml`: the tests on Linux on every push to main and on pull requests. `release.yml`: builds the app on macOS when a release is published and attaches the zip.
- `README.md` and `docs/`: the README is short (what it is, features in a line each, install, use, a privacy summary, uninstall, develop, license). `docs/guide.md` holds everything the app shows and its optional pieces, `docs/privacy.md` every file it reads, keeps, changes, sends and starts, and `docs/architecture.md` how it's built, the tools and the lessons from other projects.
- `docs/screenshot.png`: shown in the guide; the page on the demo data running hot (`bun test/demo.ts --hot`), drawn in WebKit at 2× with the weekly usage card open, by `docs/screenshot.swift` (the command is at the top of the file).
- `docs/card-anatomy.png`: a card's parts, named on three cards (one needs you, with its mic's drawer open, one works, one is done); in the README above Install, at 760 px, and in the guide. The page on `bun test/demo.ts --anatomy`, drawn in WebKit at 2.5× by `docs/card-anatomy.swift` (the command is at the top of the file), which runs `docs/card-anatomy.js` inside the page: it moves the cards with a style sheet, opens the first card's mic drawer with made-up words and names each part from where the page drew it. Redraw it when a card's parts change.
- `docs/demo.gif`: the README's animation, 880 px wide, recorded in WebKit by `docs/demo-gif.swift` (the command is at the top of the file), which runs `bun test/demo.ts --gif` in UTC and cues its story: a session turns Needs you and moves first, then a drawn pointer answers another one by voice from its card and opens the week's usage card, and both sessions end as they began, so it loops without a seam (drawn with `--dictate`, 14.4 s; without it, the answer is a button, no pointer and no usage card). Needs ffmpeg.

## Commands

```bash
bun test/scenarios.ts      # port 4749
bun test/page.ts           # port 4751, the page in WebKit
claude plugin test plugin          # the plugin; claude plugin validate plugin
bun test/demo.ts           # port 4748, or 4747 to show it in the app. --edge adds edge cases, --hot a week running hot, --anatomy the card anatomy's three cards
sh app/build.sh --install  # build, copy to ~/Applications, reopen
sh app/build.sh --release  # build and zip for a release
```

## Rules

- **The hook never blocks or breaks a session.** No network, nothing on stdout, always exit 0, and only hook events that every Claude Code version in use knows.
- **Privacy is a contract.** Read and store only what `docs/privacy.md` lists, and update it with any new read; the README's three-point summary stays true. Never read or store a scheduled task's text, its permissions or a whole conversation.
- **One network request, and only one:** the app's update check in `app/main.swift`, to GitHub's releases API. The usage probe starts Claude Code itself, which connects as it always does; the app adds nothing to that and sends nothing of its own. It only ever opens this repository's release pages. To test it, serve a fake reply such as `{"tag_name": "v9.9.9", "html_url": "…/releases/tag/v9.9.9"}` and point the app at it with `defaults write com.creativecontext.ClaudeSessionMonitor updateFeedURL http://127.0.0.1:4760/latest` (delete the key afterwards).
- **Tests and the demo never touch the user's data.** They point `CSM_DIR`, `CSM_APP_SESSIONS` and `CSM_PROJECTS` at temp folders.
- **The app runs its own copy of the server.** After changing `server.ts`, `src/`, `closing.ts`, `cron.ts` or `public/`, rebuild the app to see it there.
- **One rule for "needs you",** computed in `src/snapshot.ts` and shared by the window, the Dock badge and the menu bar: sessions, History rows and tasks carry `needsYou`, and the state carries `attention`, the list with its words. The page and the app show them and never work them out.
- **Only the app's window and the plugin act on a session.** A route that sends an answer or decides a permission checks the window's key, and the plugin's routes check the plugin's key and sign their replies (`src/keys.ts`). Tests and the demo give their server a test key's hash and their pages the key. Never let a page, a file or a session's shell reach what the window's key guards.
- **The server ends with its app and survives its own errors.** It exits when `CSM_PARENT_PID` is gone and with code 3 when the port is taken; `/api/state` carries `server: { version, pid }`. Wrap new timers in `safe()`.
- **The look of shared pieces lives in the design system.** A token, a component or an icon changes in `mac-app-design` first, then it's vendored here with `bun ../mac-app-design/tools/vendor.ts public`, and `bun ../mac-app-design/tools/compare.ts` (Playwright, WebKit) shows what changed on screen against the page before. Session Monitor's look is the design system's reference: a change that isn't meant to change this page must compare with no differences. `bun test/scenarios.ts` checks the vendored files weren't edited.
- **The README stays short,** about 600 words. What a feature does goes in `docs/guide.md`, not the README; the README's features list changes only when what the app is changes. Keep each fact in one place and link to it.
- **Interface copy in American English.** Text reaches 4.5:1 on its surface, motion stays calm, and Reduce Motion keeps only color fades.
- **No product or personal names, and no other brands,** in code, comments, docs or demo content, beyond the credits in the README and `docs/architecture.md`. Demo data is made up.

## Releasing

1. Bump `CFBundleShortVersionString` and `CFBundleVersion` in `app/Info.plist` and add a `## x.y.z` section to `CHANGELOG.md`.
2. Commit, push, and wait for CI to pass on `main`.
3. Publish the release on that commit, with its CHANGELOG section as the notes:
   `gh release create vx.y.z --target <commit> --title vx.y.z --notes-file <notes>`.
4. The Release workflow tests it again on macOS, checks that `Info.plist` matches the tag, builds the universal app and attaches `Claude-Session-Monitor-x.y.z.zip`. Check that the zip is on the release.
5. Never move or delete a published tag. A fix is a new patch version.
