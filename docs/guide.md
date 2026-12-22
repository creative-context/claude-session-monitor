# Guide

Everything Claude Session Monitor shows, and the optional pieces.

![The monitor with demo data: an Active zone of cards with sessions that need you, one asking permission to run a command with Allow and Deny, one with a mic for a spoken answer whose model, effort, ultracode and advisor show as tags, a scheduled task that can't run, an error, one working and one whose agents are working, and at the right the week's usage running hot, with its card open: it runs out tomorrow, almost two days before the reset, and the week's curve climbs above the even-week diagonal](screenshot.png)

## Install in detail

**Requirements:** macOS 14 or later on Apple silicon or Intel, Claude Code signed in with a Claude plan that includes it (Pro, Max, Team or Enterprise), [Bun](https://bun.sh) and `jq`. macOS 15 and later ship `jq`. On macOS 14, `brew install jq`.

**Status:** 0.x. It reads files that Claude Code and the Claude app keep but don't document, so a new version of either can take a detail away.

1. If you don't have Claude Code yet, install it in Terminal with its installer or with Homebrew:

   ```bash
   curl -fsSL https://claude.ai/install.sh | bash
   ```

   ```bash
   brew install --cask claude-code
   ```

   Then run `claude` once and sign in with your Claude account in the browser. [Claude Code's setup page](https://code.claude.com/docs/en/setup) has the other ways to install it. The app finds `claude` where these installers put it (`~/.local/bin`, `~/.claude/local`, `/opt/homebrew/bin`, `/usr/local/bin`), even when you open it from Finder.
2. Download the zip from the [latest release](https://github.com/creative-context/claude-session-monitor/releases/latest), unzip it and move the app to Applications.
3. Open it. The app isn't notarized, so the first time macOS can't check it. Open **System Settings › Privacy & Security** and click **Open Anyway**, or run:

   ```bash
   xattr -dr com.apple.quarantine "/Applications/Claude Session Monitor.app"
   ```
4. Click **Install Hook** when the app asks. It adds the hook to `~/.claude/settings.json`, and a status line for your [weekly usage](#weekly-usage) if you have none. It saves a copy of the file first and changes nothing else. You can install or remove it later in Settings (⌘,).

Sessions show up as soon as they do something. Open at Login stays off until you turn it on in Settings. When a new version is out, the app tells you with a notification and a notice in the window, and **Check for Updates…** looks right away. To update, put the new version in Applications in place of the old one. If the app can't save History (its `sessions.db` is read-only or locked by another program), a notice in the window says so; your sessions still show, and the app goes back to saving on its own once it can.

## Uninstall in detail

Remove the hook in Settings (or run `bun install-hooks.ts --uninstall` from a clone), then:

```bash
rm -rf "/Applications/Claude Session Monitor.app" ~/.claude-session-monitor
```

If you added [the plugin](#the-plugin), remove it too:

```bash
claude plugin uninstall session-monitor@claude-session-monitor
```

## The views

- **Last 7 Days** (⌘1). **Active** shows cards, most urgent first: what needs you, what's working, anything touched in the last two hours (pick 4, 8, 12 or 24 in its header) and anything set to pick up again on its own. Under it, the rest of the week comes as rows by day. While the pointer is on a card or a row, nothing moves; once it leaves, the cards settle into place. When you answer from a card, they move right away, with the pointer still there.
- **All Sessions** (⌘2). Every session by day, searchable by title, first prompt, project or last recap; accents and capitals don't matter. On first run it fills in from the sessions the Claude app already has.
- **Scheduled** (⌘3). Your scheduled tasks from the Claude app, with when each one runs next, how its last run went, the model its runs start on when the Claude app names one (such as Opus 5.6) and a dot for each of its last seven runs. A task that should have run and didn't says Missed. One the Claude app couldn't start says Can't run, in red, with why. It shows in Active too and counts as needing you, and a click opens the run that holds it up. A one-time task moves to Ran once after it runs. A task's runs show in the other views with a calendar clock by their time.
- **Insights** (⌘4). How your sessions, the waits on you, tokens, the plan and scheduled tasks went over the last 24 hours, 7 days or 30 days. See [Insights](#insights).

**Pins.** Click the pin at the end of a card's or a row's top line to pin a session (in the app, Pin is also in the right-click menu). A pinned session moves up in its group, right after what needs you, and keeps its pin after a restart. Click it again to unpin.

**Pinned**, before the view tabs, shows only the pinned sessions in Last 7 Days and All Sessions, and search looks only through them. In the app it's in the toolbar, and it turns off in the narrowest window. The counts in the header, the Dock and the menu bar still count every session.

**Most active** shows only the 10 sessions Claude spent the most time working in over the last 7 days, each with its time, such as 3h 20m. Only a session's own turn counts, not the time it waits on you or its subagents and background commands. Turning on one filter turns off the other. The first time, the app fills in the time from its event log.

**Reminders, tasks and side sessions.** A session that set itself a reminder (`/loop`, a cron job or a wakeup) shows by an alarm clock when it picks up again. One that set up a scheduled task shows the task's name, and a click shows it in Scheduled. A side session, one the Claude app started from another, says where it came from, and the other one says how many it started. Point at either one and the rest of the window steps back, and click the tag to open the other session. Sessions started with `claude` in a terminal don't have side sessions.

## A card's parts

![Three demo cards with each part named. One needs you, with its state, model, fast mode, effort, ultracode and advisor tags, time, pin, title, question, answers, write button and mic, and the mic's drawer open under it. One is working, with its permission mode, the tool it's using, its plan step and its plan progress. One is done, with its folder, side sessions and a scheduled task it created](card-anatomy.png)

A card has the same parts in every state, and shows only some of them at a time.

- **Top line.** The state, the model and its tags (see [States](#states)), the time and the pin. The time is how long it has been waiting or working, or how long ago it finished.
- **Title and two lines.** The question it's asking you, the tool it's using and the step of its plan, or a recap of its last turn.
- **Foot.** The project folder, side sessions, agents, and a reminder or a task it created. When they don't all fit, they give way one at a time: the task to its icon, the agents' tokens, the side sessions to their count, the agents' time, and only then the names, with the folder keeping up to half the foot, or more when what's beside it leaves room, and "From …" cut first. A plan in progress shows its progress bar there instead: one segment per step, each in its place, the step it's on in a lighter blue than the ones done, so a step the session left for later shows as still to do. Point at the bar for its words. A question shows its answers, and in the app a pencil and a mic that open a drawer to [write or dictate your own answer](#dictating-or-writing-an-answer).

## Cloud sessions

Sessions the Claude app runs in the cloud can show in Active as cards too. Turn on **Show cloud sessions** in Settings (⌘,); it's off at first. The app reads them from the Claude app's own cache on this Mac and asks nothing over the network, so they change only when the Claude app refreshes them (see [privacy](privacy.md)).

A cloud card has a solid cloud after its state, and the same states and colors as the others: one waiting for your answer needs you and counts with the rest. Under the title, what the cache says: Answer in the Claude app, Will open a draft PR, Ready for review or Finished. A working card says when it last changed, such as "updated 2m ago", since the cache doesn't say how long it has worked. The foot shows the repository and the branch, or No repo, and at the right when the Claude app last synced them, such as "Synced 3m ago". Point at the card for the full repository, its permission mode and where it started. Click it, or press ⌘↩, to open it in the Claude app. It has no pin, answers, pencil or mic, and it isn't kept in All Sessions.

## Weekly usage

At the right of Active, a narrow column shows how much of your plan's weekly limit you've used. Under the figure, the week shows as seven blocks from the reset, filled up to what you've used, with an indigo line where an even week would be now. Under that, how you compare (Plenty left, On pace, A little fast, Running hot, Almost at the limit or Limit reached) and the day it resets. On plans with a 5-hour limit, a last line shows the current 5 hours. The fill turns orange when you run hot and red at 90%. Once you're ahead of pace, the reset gives way to when you'd run out at the week's average pace, such as "Out Wed 1 PM". At the reset the column stays: the old week drains to the new one's 0% as one level, and it starts again from the bottom.

If you reset your weekly limit before the week ends, the week reads on one scale, 100 + 100: the figure is the week's total (112% is the 100 you used up plus 12 of the new allowance), and the column keeps its seven days, with the indigo line at now: the days the hundred you used up covered, up to the reset, in a quieter gray, then the new allowance, filling the time from the reset to the week's reset by the share of it you've used. So the fill passes the line only when you're ahead of an even pace, as in any week, and the figure, not the fill, gives the percentage. The pace and when you'd run out measure the new allowance from the reset. A reset shows once a second reading confirms it, usually within minutes. The card's curve then runs to 200 with a mark at each reset, the days before today at half the width of today and the days ahead, so the new allowance has room, and for the first 3 hours its headline says how far the reset takes you.

Point at the column, click it, or reach it with the keyboard, to open its card. It has the forecast, the week as a curve against an even week, how much you have left beyond an even pace or how far past it you are, your pace per day, the most per day that lasts until the reset, and the last 5 hours. In a narrow window and in the other views, a small version sits in the header.

Claude Code hands these numbers only to a status line, and the Claude app doesn't run one. So the hook installer adds a small status line to `~/.claude/settings.json` (only when you have none). When the numbers are old and you've used Claude Code since, the app opens Claude Code in a hidden terminal for a few seconds, at most every 10 minutes. It runs in its own empty folder, without your settings. Nothing is sent to Claude and no session is saved. Allow that folder once, from a terminal:

```bash
mkdir -p ~/.claude-session-monitor/probe && cd ~/.claude-session-monitor/probe && claude --setting-sources project --strict-mcp-config
```

**Using credits.** When the week is used up and you have turned on usage credits (extra usage the plan bills as you go), the week's column says "Using credits" in place of "Limit reached", with what is spent of the limit you set under it ("$12.40 of $40"). The card says when the credits reset and when the week does. Claude Code gives a status line no credits figures, so while the week sits at 100% the same hidden terminal also types `/usage` and reads one line of it: the amount spent, the limit and the day they reset, at most every 10 minutes and only after something happened here. Without that line, or once the limit is spent, it says "Limit reached" as before. The balance you bought is not shown: Claude Code doesn't give it.

Choose **Yes, I trust this folder**, then quit with Ctrl-C. Until then, the meter updates only when you use `claude` in a terminal. With the [plugin](#the-plugin), every session hands the app its numbers and none of this is needed.

## Insights

![Insights on the demo's made-up data: the figures with their change and trend, activity by hour, needed you and turn results](insights.png)

Insights is the fourth view (⌘4). Pick **last 24 hours**, **last 7 days** or **last 30 days** in its header; it keeps your choice. It reads again every minute while it's open. Point at any chart for its numbers.

- **Figures.** Across the top, from the left: how many times a session needed you and the median wait, the time you kept them waiting and the longest wait, the time sessions spent working and how many worked at once on average, output tokens, and how much of the plan's week you've used. Beside each figure but the plan's, the change from the same length of time before it, in green when it's better for you (fewer waits, more work done) and red when it's worse. Tokens change in gray. Under each, small bars for the range and the ones before it, once three of them have been counted.
- **Activity by hour.** Time working by weekday and hour, lighter where it's busier, across the whole width.
- **Needed you** and **Turn results.** How many times sessions needed you over the range, in amber; and how turns ended: done, asked you, an error or stopped by you, with API errors and the answers you gave from a card.
- **Time by project** and **Plan usage by week.** Working time by project folder; and this week's share of the plan against the weeks before it (up to three) and an even pace, from the same readings as [Weekly usage](#weekly-usage).
- **Sessions at once** and **Effort and settings.** The most sessions working at once in each hour of the day; and the share of working time at each effort and with fast mode, ultracode or an advisor.
- **Tokens by model, Tokens by kind, Top sessions by tokens.** Tokens over the range by model (Opus violet, Sonnet magenta, Haiku blue, Fable aqua, any other gray; point at a model in the legend to see only its part); output, input, written to and read from cache, with each model's tokens and working time; and the five sessions with the most tokens.
- **Scheduled tasks.** The last seven runs of each task, its streak and how long its runs take.

A panel with nothing to show in the range stays out of the way, the others in its row take its room, and one line under the panels says what's missing and why.

The numbers come from the hook's events as they arrive, kept by the hour on this Mac in `sessions.db` for 240 days (see [privacy](privacy.md)). Counting starts the day the app is installed, so at first the view says when it began and draws the time before it as empty. Tokens are the exception: turn on **Count tokens** in Settings (⌘,) and the app reads the token counts in your Claude Code transcripts, the ones already on disk too, so tokens fill in from before you installed it; the token panels say so while it reads them. It's off at first, and until you turn it on the tokens figure and panels stay out and the line under the panels says Count tokens is off.

## The window

**Card size.** Cards are the same size in every window, 134 px tall with the title on one line. A tall window shows more of them.

**View tabs and search.** In a browser they sit in the header, and in the app the window's toolbar holds them.

**Compact view.** In a window narrower than 640 points, as on a laptop screen on its own, Active turns into rows with the same colors, and the weekly usage becomes one line above them. Under 300 points it becomes a strip for the side of the screen, with how many sessions need you, the week, and each session's title, time and question. The time sits at the title's right, and under 250 points it goes under the title, at the right.

Click a count in the header (needs you, working, agents, last 7 days) to open its menu with what's behind it; while one is open, point at the next count to see that one. Click Show these cards, or one of its rows, to jump to those cards; click outside or press Escape to close it. Click a card or a row of All Sessions to open that session in the Claude app, or a task's last run. Right-click to copy its title or show its project or task file in Finder. Arrow keys move between cards, and an optional sound tells you when something new needs you.

## States

Most urgent first. What needs you gets a bright amber card, the only light one in the window, and the other states tint the card. The count of what needs you also shows on the Dock icon and in the menu bar, whose menu lists each one with why it needs you. Pick one to open it.

The model and its tags show beside the time, as the Claude app sets them. Fast forward (two small triangles), right after the model, means the session's last reply ran in fast mode, as that reply says; it changes when a turn ends. The effort is a letter in a solid square (L for Low, M for Medium, H for High, X for Extra, MAX for Max). UC in an outline means ultracode is on. A round tag with an initial is the model of the advisor the session turned on with Claude Code's `/advisor`, such as F for Fable. Last, the permission mode, as a word in an outline (Ask, Edits, Plan, Auto, Bypass or No asks), only when it isn't the mode most of your sessions of the last 24 hours use: if most of them ask before acting, one that bypasses permissions shows Bypass, and the rest show nothing. When two modes are used as often, the one that was usual stays usual, so the tags don't come and go. It's the mode of the session's last event, so it changes as soon as you switch it. A session in a terminal shows only its model, fast forward when its last reply ran in fast mode, and its mode. A narrow card drops the model's name first, then the effort, then the advisor, then the mode, and the time's tooltip always says all of it, the mode too.

| State | Color | When |
|---|---|---|
| Needs you | Amber card, black words | It's blocked on a permission, a question, a plan approval or input. Or it asked something in the Claude app's own dialog or card and you haven't answered: to take over your screen, use your apps or guide you on screen, whether to start a new session, to change a setting or a session's permissions, or to open a folder. Or its turn ended asking you something, with a closing question, a request without a question mark ("let me know which one") or the Claude app's own summary saying you need to act. Courtesy closings like "anything else?" don't count, and neither does a summary that only leaves the next step to whenever you like ("share the next batch whenever you're ready"), unless it leaves you a choice. Nor does a reply that only reminds you of what's still open: you wrote just "not yet", or an "ok" that wasn't a yes to a question, and it answered without using a tool or asking anything. A question the Claude app still marks as waiting on you, as the dot beside it in the app's sidebar does, needs you until you answer it, open the session in the app or archive it, past a day and after the app closes the session's process, while the session is in Last 7 Days. Any other question no longer counts after a day, and the card turns dark |
| Error | Crimson tint | An API error ended the turn, such as a server error or a usage limit. It counts for a day |
| Working | Blue tint | Thinking or using a tool |
| Agents working | Blue tint | Its turn ended, but subagents or a workflow are still running |
| In the background | Blue tint | Its turn ended, but a shell command it started is still running, for two hours at most. The card shows the command |
| Done | Green tint in Active | It finished its turn, or you stopped it |
| Idle | None | Open, with no turn yet |
| Closed | None | Its process is gone |

When a closing names another session that waits for your answer, sends you to it ("Open that session and approve its plan"), or says a side session it's starting will ask you, the card turns Done once you answer there or that session starts. Where the request says "that session", the card puts the session's name in its place. A turn can also hand your next step to another session: it sends that session a message, and what it asks of you names it ("Approve it in Shed once it shows the totals"). Then the step is that session's while it works on it or asks you, and for up to half an hour while the message hasn't reached it; once it asks you, this card is Done for good. If it stops without asking, the card needs you again. A link to a session shows as its name alone. A card that starts needing you pulses for its first minute.

## Answering from the card

When a session ends its turn with the Claude app's next-step question and answer buttons, its card shows the first two buttons in place of the folder. In a narrow window the pencil and the mic keep their place at the end: the second button shortens first and goes once not even a letter of it fits, and then the first one shortens. Click one to answer without opening the session. The button's words go at once as your next message, and the card turns blue and says Sent while the session works on it. You can't take it back. On a focused card, ⌘↩ answers with the first button. If something you didn't write starts another turn before you answer (a note from a session it started, or a background task's result) and that turn asks the same question again, the card keeps the buttons; if it asks something else, they go.

This needs the [plugin](#the-plugin) in that session, and the app's window: the page in a browser only shows the cards, and its buttons open the session. Without the plugin, and for buttons only the Claude app can do (Commit, Create PR, Merge and the like), the button carries ↗ and opens the session. If no session takes the answer within 20 seconds, or its message doesn't arrive within 30 seconds after that, the card says it couldn't send it and needs you again.

A question that came with no buttons and that nothing can take from the card, because the Claude app has closed its session or the plugin isn't there, shows **Open to answer ↗** in place of the folder: it opens the session to answer there. When the Claude app has paused the session, which it does to idle sessions when your Mac runs low on memory, the card also says **Paused by the Claude app**: the session goes on once you send it a message there.

### Allowing or denying a permission

When a session waits on a permission, its card shows what it's for (the command, the file, the address or the search) and **Allow** and **Deny** in place of the folder. Click one and the session runs the tool or refuses it at once, and its own dialog goes away. The card says Allowing… or Denying…, then Allowed or Denied. If it can't be sent, the card says so and needs you again. So does one the session still asks in its own dialog after your click, as some tools only take the answer there: the card says "Still wants permission to use" and the tool's name, and a click opens the session.

This needs the [plugin](#the-plugin) in that session, 0.3.1 or later. Without it, a click opens the session. What the card shows stays in the app's memory and goes once the permission is settled. If you answer in the session's own dialog, the card keeps Allow and Deny until the tool finishes, then moves on.

When a session asks for several at once, the card shows the oldest; after you answer it, the card says so for two seconds and shows the next. A second click in the same place within a second does nothing on another ask, so a double click never allows another session's command as its card moves there. ⌘↩ opens the session, and no shortcut allows. Questions and plans keep their own dialogs, and a permission card has no mic.

### Dictating or writing an answer

In the app, a card that waits on you (Done, Needs you or Error, but not a permission) has a mic at the end of its footer when the [plugin](#the-plugin) is in that session. Press it and a drawer opens under the card (above it near the bottom of the window), and the cards hold their places. Speak, and your words show as they come, with the language beside them. Press Return or Send when you're done, or end with “send message” (“enviar mensaje” in Spanish) and pause. Your words go to the session as your next message, and the card says Sending…, then Sent. If they can't be sent, they wait in a text box where you can fix them and send again. If the session moves on first, the drawer says so and keeps your words, and the cards no longer hold their places: once your pointer leaves the drawer and its card, the card goes where it now belongs with the drawer on it. Cancel or Esc drops them, and a click elsewhere leaves the drawer open.

To write your answer instead, press the pencil just before the mic: the same drawer opens with a text box, and Return sends it. Pressed while you dictate, it stops listening and keeps your words in the box to fix them first. The mic pressed after writing keeps what you wrote, and what you say goes after it.

Settings › Send by voice changes the closing words for each language and can keep them in your answer. One card listens at a time, for 60 seconds at most. Two soft notes say the mic started and stopped, and the same setting turns them off. To use your own sounds, run `defaults write com.creativecontext.ClaudeSessionMonitor dictationStartSound ~/Sounds/start.mp3`, and the same with `dictationStopSound`.

The words are recognized on your Mac, never over the network, and nothing is kept (see [privacy](privacy.md)). The first time, macOS asks to let the app use the microphone and speech recognition, and if you said no, the drawer says where to allow it. If the microphone gives no sound for a few seconds, it stops and says so. It listens in English (US) or Spanish (Mexico), set in the menu bar menu. If dictation isn't ready for the language, download it in System Settings › Keyboard › Dictation. In a browser there's no mic.

## The plugin

A small Claude Code plugin, `session-monitor`, is the app's side inside each session. It adds no command, shows nothing and does three things:

- **Usage, sooner.** Each time Claude Code measures your plan's limits, in a terminal or in the Claude app, it saves the two percentages for the app. The weekly usage comes sooner, and the app never opens Claude Code in a hidden terminal.
- **Answers from the card.** In the background, with nothing in the conversation, it asks the app's server (at `127.0.0.1` only) whether you sent an answer for this session, and submits it as your next message. The server hands over only a button's words or the words you dictated or wrote, and only after your click. With the app closed, it asks every 15 seconds and does nothing else.
- **Permissions from the card.** When the session asks for a permission, it tells the app's server what it's for and returns your click. See [Allowing or denying a permission](#allowing-or-denying-a-permission).

It talks to the app's server with a key the server writes at each start, and believes a reply only when the server proves it knows that key (see [privacy](privacy.md)). A plugin older than the app can't answer: the card's buttons open the session, as without the plugin. Update both.

In a terminal session:

```
/plugin install session-monitor --marketplace creative-context/claude-session-monitor
```

Answer `y` to add the marketplace and choose the user scope, so every session loads it. In the Claude app, click + next to the prompt box, then **Plugins**, **Add marketplace** with `creative-context/claude-session-monitor`, then **Add plugin**. It's in `plugin/` in this repository. If you installed the earlier `session-usage`, uninstall it first, because this plugin replaces it.

Open sessions load it on their own a moment after you install or update it. If one doesn't, run `/reload-plugins` there or open a new session. Until then, its usage comes from the app's own check, up to 10 minutes late, and its answer buttons open the session.

## Build from source

```bash
git clone https://github.com/creative-context/claude-session-monitor.git
cd claude-session-monitor
sh app/build.sh --install
```

That builds the app with the Xcode command line tools (`xcode-select --install`), copies it to `~/Applications` and opens it. The app carries its own copy of the server, the page and the hook.

To use a browser instead of the app, run `bun install-hooks.ts` once, then `bun server.ts`, and open http://127.0.0.1:4747.

## AI assistants

To have Claude Code set it up on your Mac, give it this line:

> Install Claude Session Monitor from https://github.com/creative-context/claude-session-monitor on this Mac. Follow the Install section of its README, and ask me before installing the hook.

To work on this repository itself, an agent reads [`AGENTS.md`](../AGENTS.md), which `CLAUDE.md` imports.
