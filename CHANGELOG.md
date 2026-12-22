# Changelog

## 0.14.0

- A session waiting for a permission shows what it asks, with Allow and Deny, about a second after it asks. Before, the card often came 10 seconds late, with "Wants permission to use Bash" and no buttons: Claude Code runs the plugin before it tells the app about the permission, so each waited for the other until the app gave up. One the Claude app allows by itself in that second never turns the card.
- A permission you answered in the session's own dialog no longer turns its card back to Needs you when its notice comes late, even after the turn ended.
- A permission you answer on the card that the session still asks for in its own dialog makes the card need you again, and says "Still wants permission to use" and the tool. Before, the card took it as answered and stopped counting it, so the session could wait for hours unseen.
- A double click on Allow, Deny or an answer only counts once. Before, the cards moved after the first click, and the second could land on another session's button and allow a command you hadn't read.
- When a session asks for two permissions, or for another right after you answer one, the card says what you decided for two seconds and then shows the next with its own Allow and Deny. Before, it stayed on the one you answered, or came with no buttons, while the other waited.
- A session whose turn only offers the next step for whenever you like, such as "share the next batch whenever you're ready", no longer needs you when the Claude app's summary of that turn names that step as something for you to do. The card turns Done, as it does when the closing message itself says it. A summary that leaves you a choice ("pick a plan whenever you're ready") still needs you.
- A reply that only reminds you of what you put off no longer needs you. When you write just "not yet", or an "ok" that isn't a yes to a question, and the session answers without using a tool or asking anything, the card turns Done, even if the reply or the Claude app's summary says something waits for you. A card an older version left asking for this turns Done at the next start.
- A closing that ends on numbered choices under a question ("Which should I do?" and three options, the last one saying "Tell me which") asks that question, and keeps needing you. Before, the card took the request inside the last choice as the question, and since it had no question mark, the Claude app's note that the turn was ready for review turned the card to Done.
- A scheduled task shows the model its runs start on, such as Opus 5.6, in its footer next to its folder. The Claude app has begun to save a model with each task; a task without one shows none.
- When your week is used up and the plan's usage credits are paying for the work, the week's column says "Using credits" (in the main text color, not the limit's red) with what is spent of your limit under it, such as "$12.40 of $40". The compact strip and the card say it too, and the card adds when the credits reset next to when the week does. Claude Code gives a status line no credits figures, so while the week is at 100% the hidden terminal also reads the "Usage credits" line of `/usage`, at most every 10 minutes and only after something happened here, and deletes the small record that run leaves. With no such line, or once the limit is spent, it says "Limit reached" as before.
- The week's usage column beside Active stays where it starts, on the first row of cards. Before, after a visit to All Sessions, Scheduled or Insights, it could sit lower than the cards, by as far as that view had been scrolled, until the next change on the page. The update notice above the list now moves it too, so it stays on the first row there as well.
- In the strip, a window narrower than 300 points, a card's time and pin sit at its title's right, as in a wider window, so the list is shorter. Where the window is narrower than 250 points, they go under the title at the right, so the title keeps the card's width. A cloud session's time drops its "updated" there, since its cloud already says so. Before, they sat under the title at the left.
- In a narrow window, a card no longer has a colored dot before its title. The card's color already says its state, so the title, the line under it and the answers get that room.
- In a narrow window, the pencil and the mic stay at the end of a question's foot, lined up with the other cards. Before, a long first answer pushed them past the card's edge, and the second answer could shrink to an empty button that still sent it. Now the second answer shortens first and goes once not even a letter of it fits, and only then does the first one shorten.
- With the list scrolled a little, the weekly usage card that opens beside the week's column no longer leaves a thin strip of the card under it showing above it, which read as a colored line. The column stays put while the cards scroll by; the usage card now starts at that card's top.
- A card that sends you to another session to do something there ("open that session and approve its plan") names that session, and turns Done once it starts. Before, it said "that session" without saying which, and it kept needing you after you'd done it: the Claude app gives a session it's holding back its ID only once it starts, after the card's turn had ended.
- A card's foot gives way one piece at a time when it's full: a task it created goes to its icon, then the agents' tokens drop, side sessions go to their count, the agents' time drops, and only then are names cut, the folder keeping up to half the foot, or more when what's beside it leaves room, and "From …" giving way first. Before, the folder, the side sessions and where it came from were all cut at once, to a letter or two each.
- After a limit reset, the week reads as 100 + 100. The figure is the week's total, such as 112% (100 for the allowance you used up and 12 of the new one), the column keeps its seven days, with the days the hundred you used up covered in a quieter gray and the new allowance filling the time from the reset to the week's reset by the share you've used, so the fill passes the indigo line at now only when you're ahead, and the pace and when you'd run out measure the new allowance from the reset. The card's curve runs to 200 and marks the reset, with the days before today at half width so the new allowance has room, a fresh reset says how far it takes you, and Insights' plan follows the same total. Before, the app took the lower share for an old reading and stayed at the old one until the week's reset.
- Sessions read while History couldn't be saved are no longer lost if the app then quits unexpectedly. Where the app stopped reading Claude Code's events is now saved in the same step as the sessions it covers, so a save that fails is simply done again on the next start. Before, the app could move past those sessions anyway, and a crash then lost them.
- When another program holds History's file busy, the window stays quick: a save waits a moment, then tries again on its own, a little later each time. Before, the window froze for 5 seconds at a time. History and Insights also keep answering while a save fails.
- If History's file can't be used at all (it's read-only, another program keeps it locked, or a folder is in its place), the app starts anyway, shows your sessions and says in the window that History isn't being saved. It looks again every minute and goes back to saving on its own. Before, it couldn't start and kept trying again.
- A damaged History file is found when the app starts, even when only part of it is damaged. It's set aside, as before, and what it still holds (sessions, Insights' counts and tokens) is copied into the new one. Before, damage in one of its indexes left History failing without setting anything aside, and a damaged file was set aside whole, with nothing in it kept.
- On quit, everything is written into History's own file, so that file alone holds it all.
- An event line read in two pieces, with the cut inside a letter such as "ó", keeps that letter. Before, it came out as two broken characters.
- The scroll recorder for a bug hunt (off unless you turn it on) also notes a scroll made with the wheel or trackpad while another window is in front, marked as such. macOS scrolls the window under the pointer even when it's in the back, which can look as if the list moved by itself.
- A question keeps its answer buttons when something you didn't write starts another turn before you answer, such as a note from a session it started or a background task's result, and that turn asks the same question again. Before, the turn's new closing replaced the question and its buttons were gone. Such a note also no longer becomes the title of a card that has none of its own.
- The list no longer scrolls by itself. When a card or a row moved to another place (a question you answered elsewhere finishing, a session starting from Yesterday), WebKit kept the view on it and went after it, so what you were looking at jumped away, often by a whole row. Now the view stays put, and what comes in above it doesn't push it either.
- The scroll recorder for a bug hunt also notes a scroll the page makes right after a click or a key, marked as such.
- Cards move sooner. Once you answer from a card (a button, words you said or wrote, Allow or Deny), Last 7 Days lets go at once, so the card moves to where it now belongs while your pointer is still on it. And when the pointer leaves the cards, they settle after 0.2 s instead of 0.5 s.
- A question whose session the Claude app has paused says Paused by the Claude app next to Open to answer. The app pauses idle sessions when the Mac runs low on memory, and until you send the session a message there, nothing can take an answer from the card. Before, the card didn't say why it had no mic or text box.
- A card whose session moved on before your answer went no longer keeps Last 7 Days out of order. The drawer that says so used to hold every card in place until you pressed Close, so a session that had started working stayed first, and one that needed you in the meantime waited at the end of Active. Now the cards hold still only while the pointer is on that drawer or its card, and the drawer goes with its card.
- While cards glide to their places, what you're reading stays put. With the list scrolled down to the day rows, new sessions coming into Active made those rows slide down and jump back once the cards had settled, and near the end of the list they didn't come all the way back. And when a row at the top of the view became a card, the list jumped by a row's height once the glide ended. Now the view holds still on every frame, and nothing jumps at the end.
- Cards keep everything in them while they move. When the cards glided to new places, a card whose content changed at the same moment (a working session's line, almost always) showed empty for half the glide, and its icons came back all at once; the dot of a card that turned to need you came back only once it landed, and a card that left showed empty before it faded. The week's usage beside the cards also blinked out. Now each card, row and the usage move as one piece.
- Cards glide more smoothly. They start from rest and slow down to land, instead of leaping a third of the way in the first frame, and a change that comes while they glide waits until they're almost there, then glides on from where they are, instead of jolting them or stopping them dead mid-way. A card that comes in fades in, and one that leaves fades out quickly. In a wide window, a card pushed from the end of one row to the start of the next fades out as it sets off and back in where it lands, instead of streaking across the window. A card that changes state as it moves changes its colors at once, so its text can always be read: a card turning amber showed dark text on blue for a moment. With a busy week, each glide also starts about twice as soon: the page measures about a tenth of what it did.
- A card or row that turns amber where it is, or back, changes its color at once, so its words always read. Before, its words turned at once while its color faded over half a second: dark words on blue, and gray ones (the time, the model, the details) on half-way amber. Every other change of color still fades. From the design system's 0.21.
- Cards no longer go dark while they glide. With the list scrolled even a little, every card and row dimmed to a quarter, or went out, for half a second each time something moved. The list's top edge measured each card where it sits before it's moved, not where it's drawn, so it took every card for one going under the edge. Now the edge follows where each card is on screen through the whole glide, and only what goes under the top fades.
- The permission mode's tag no longer comes and goes. A card shows its mode when it isn't the one most of your sessions use, and with two modes in use as often over the week, the usual one flipped whenever a session started or ended, so every card showed its mode and hid it again, and the rest of its tags moved over. The usual mode now comes from the sessions of the last 24 hours, and a tie keeps the one that was usual. A card also shows the change at once, not when its own time next changes.
- The pencil on another card stops the microphone. Pressing it while one card listened left the mic on, with nothing on screen, for up to a minute.
- Turning on Pinned or Most active while you write or say an answer on a card that it hides closes the drawer. Before, it stayed open out of sight, and Return still sent the words.
- While an answer is being sent, the pencil waits for it. Before, pressing it then opened the words again to send, though they had already gone.
- No alert plays when you send an answer again after one that didn't go. The session wasn't waiting on you then, but the alert and its spoken note played as if it were.
- All Sessions keeps every row you loaded when it refreshes. Past 200 rows, a refresh cut the list back to 200 and it jumped. Show more also no longer shows a session twice when it moved up between two pages.
- In a browser, with the alert sound on from before, the first click or key on the page wakes the sound, so the first alert isn't silent.
- A session waiting for your permission keeps needing you while other tools it runs beside it start or finish. Before, a read or a fetch finishing next to the one waiting took the card's Allow and Deny away and dropped the Dock badge, while Claude Code still showed its dialog. A tool that starts more than a moment after the request still ends the wait: Claude has moved on, as it does after a permission you deny.
- `server.log` notes each permission the plugin hands to a card and how it ended (decided on the card, settled in the session's dialog, or never shown), with the session's ID cut short and the tool's name, never what it would do. So a card that showed a permission without Allow and Deny can be traced.
- A scheduled task's schedule is in words only when the words match when it runs. Before, "*/45" read "Every 45 minutes" though it runs at :00 and :45, and a date that never comes, such as Feb 31, read as a yearly schedule.
- Insights counts a reply's tokens the same however its transcript is read. Before, a reply copied while it was still being written could count fewer output tokens.
- With Count tokens, a transcript's path is no longer kept once the file is gone or hasn't changed in 240 days, as the privacy notes say. Before, it was kept for good.
- In Insights, a week's or a month's first bar says in its tooltip that it starts at the window's start, since it also holds those first hours. And a count just under a million reads 1.0M, not 1000K.
- If Claude Code gives no usage reading, the app starts it again only after you've used Claude Code since the last try. Before, it started it every 10 minutes for a week after your last session.
- After the window's page reloads, it shows the view and the search the toolbar shows. Before, it went back to Last 7 Days with no search while the toolbar still showed the old ones.
- On macOS 14, widening the window out of the strip brings the toolbar back whole, with its search words and without a stale "Connecting…". Before, it could show "Connecting…" while connected, or only "Offline".
- The menu bar menu says "You're all caught up" from the start.
- Opening a session in the Claude app stops its card needing you at once. Before, it took up to 30 seconds.
- Installing or removing the hook leaves other tools' hooks with similar names alone.
- A background command started long before its turn ended still shows its session as working.
- Cloud sessions: a cache file that couldn't be read is tried again on the next pass.
- The README's and the guide's pictures show sessions on Opus 5.6 and Sonnet 5.6, the models Claude Code starts on now. The demo's Insights history ran on the 5.5 models until three weeks ago, so its models panel lists both of a family in one color.

## 0.13.0

- Insights is laid out again. The figures sit across the top from the left, each with small bars for the ranges before it once three have been counted, in place of the eight-week trends. Activity by hour comes right under them, across the whole width, then Needed you with Turn results. A panel with nothing to show stays out and the others in its row take its room: with Count tokens off, the tokens figure and the three token panels stay out and one line says why. The lists set each row's height and the charts fill it, so no panel is left with an empty area.
- A card shows its session's permission mode when it isn't the one most of your sessions use: a word in an outline after the model's tags (Ask, Edits, Plan, Auto, Bypass or No asks). The time's tooltip always says the mode, and it's kept across a restart.
- A card asking you something that can't be answered from it, because the Claude app has closed its session or the plugin isn't in it, and that came with no answer buttons, shows Open to answer, which opens the session. Before, it showed no way to answer at all.
- A turn that hands your next step to another session (it sends that session a message, and what it asks of you names it) no longer needs you while that session works on it or asks you. Once that session asks you, the card is done; if it stops without asking, the card needs you again. Before, both cards needed you for the same step.
- A card that links another session the way the Claude app does shows the session's name alone. Before, it showed the link's brackets and its ID.
- A plan's bar draws each step in its place. A session that works on step 3 before step 2 shows step 2 still to do, and one that goes back to step 2 shows step 3 done. Before, the bar filled done steps from the left by count, so going back drew the step it was on as done and a done step as still to do. The track is a little clearer, and the bar's tooltip names a step left for later.
- A long session keeps its plan's bar when the app restarts. Before, if the call that set the plan's steps was further back than the last 2 MB of its transcript, as in a session that has run for days, the bar was gone until the session sent its whole plan again.

## 0.12.1

- A question the Claude app still marks as waiting on you keeps needing you after a day, and after the app closes the session's process, until you answer it, open the session in the app or archive it, like the app's own sidebar dot. Before, it stopped after a day, and a session the app had closed took its question with it. It stays while the session is in Last 7 Days.
- A turn the Claude app reads as ready for your review, with nothing for you to do, is done, as one it reads as complete. Before, a closing that only said a new item would wait for your approval read as asking you.
- The Claude app's note on a turn counts when the app restarts too. Before, a session with any line after its turn, such as a subagent that finished later, kept its card as it was.
- A working session's plan: the step it's on breathes in a slightly lighter blue than the steps it has done, so it never looks done, at the peak of its breath or with Reduce Motion on. Before, it rose to the same blue. Design system 0.20.0.

## 0.12.0

- Insights, a fourth view (⌘4): how your sessions went over the last 24 hours, 7 days or 30 days. The time you were needed and kept them waiting, the time they worked and how many at once, output tokens and the plan's week, each but the plan's with its change from the time before it, green when it's better for you and red when it's worse (tokens in gray); activity by hour, the plan's week against the weeks before, tokens by model and by kind, turn results, eight-bar trends, time by project, sessions at once, top sessions by tokens, effort and settings, and scheduled tasks' last runs. Point at any chart for its numbers. Counting starts the day you install this version, kept by the hour on this Mac for 240 days.
- Count tokens, in Settings: reads the token counts in your Claude Code transcripts, the ones on disk too, so Insights' tokens go back before you installed it. Off by default.
- The views' words in the header give way to their icons below 1100 px instead of 940, and in a small window the view buttons are a little narrower, to make room for the fourth.

## 0.11.0

- The header's counts are menus: a click opens one and a second click closes it, pointing at the next count switches while one is open, and a click outside or Escape closes it. Show these cards, at the menu's foot, does what a click on the count did. The menu takes the window's height below its count, so it fits in a short window. Before, they opened on hover and a click closed them.
- In the 7 days menu, Needs you has the amber dot.
- At the weekly reset, the week's column stays and starts the new week at 0%, with its next reset a week on, until the next reading. Before, it went away until then. The old week drains into the new one as one level, in about a second and a half: it gathers speed and slows down to land, with the blue line and the figure going down with it, then the days and the words change to the new week's. Reduce Motion draws the new week at once. In a narrow window the figure keeps two digits' room, so the days don't move as it changes (design system 0.16.0).
- The menus grow out of their count on a click, their rows come in one after another, and they open at once from the keyboard. Their rows carry the cards' own marks (the beating dot, the three working dots), moving as on the cards and lined up on one line, with every second line in gray. The open count is lit, and a menu no longer repeats its count: no head and no tooltip, unless the header shows bare numbers (design system 0.16.0).
- A card shows when a session runs in fast mode: fast forward (two small triangles), right after the model and before the effort, when its last reply ran in fast mode. The reply itself says it, so a session in a terminal shows it too.
- Cloud sessions: turn on Show cloud sessions in Settings to see the sessions the Claude app runs in the cloud as cards in Active, with a solid cloud after their state, their repository and branch in the foot, and when the Claude app last synced them. They come from the Claude app's own cache on this Mac, so the app asks nothing over the network. One waiting for your answer needs you and counts with the rest, and a click opens it in the Claude app. Off by default (design system 0.18.0's cloud icon).
- Write an answer on a card: a pencil just before the mic opens the same drawer with a text box, and Return sends it. Pressed while you dictate, it keeps the words heard so far in the box, to fix before you send them; the mic pressed after writing keeps what you wrote, and what you say goes after it.
- While the cards glide to a new order, their top lines stay whole, in every window size. Before, the time, its icon and the pin slid under the model for half a second (or 16 px aside in a narrow window), and an answer's open icon under its words.
- The answer drawer covers the card next to it flush, below or above, and takes its card's exact edges. Before, it stuck out about 14 px past the card below, and up to a pixel past its card's side.
- For a bug hunt, the page can keep the last 40 times the list scrolled with nothing you did just before, in its local storage, numbers only. It's off unless you turn it on with `defaults write com.creativecontext.ClaudeSessionMonitor scrollLog -bool true`.
- A closing that says only what's left for the session itself ("Solo falta que terminen los índices…") no longer reads as asking you.
- A spoken answer's box keeps its side of the card. Before, if you scrolled the list while it was open, the next refresh could move it to the card's other side, right under the pointer, and a click on Cancel or Send was lost.
- A click on the week's usage opens its card at once and no longer leaves a focus ring on it after you move away. From the keyboard it works as before.
- A session that asks something in the Claude app's own dialog or card needs you while it waits for your answer: to take over your screen, use your apps or guide you on screen, whether to start a new session (New session or Do it here), to change a setting or a session's permissions, or to open a folder. Before, it showed as working, since none of these comes as a permission. One that answers at once, such as an access already granted, doesn't count. The hook keeps one more word for this: whether a new session is offered to you.
- No other web page can frame the window's page (mac-app-kit 0.3.1's `noFrames`), so a page elsewhere can't lay it under its own buttons and turn one click into an Allow.
- The hook keeps every line under 3,500 bytes and cuts every field to its type, so lines from sessions writing at once never mix. Before, a long plan in Japanese or Chinese, for example, made lines past 4 KB that could tear when two sessions wrote together, and both events were lost. Long text is cut harder when needed; an event is never dropped.
- Every event is checked once as it's read: a field of the wrong type goes, text is capped, and a time more than five minutes ahead of now is brought back. One odd line can no longer stop the window or the database, and a session whose view can't be drawn is left out alone, with a line in the log. A time saved that far ahead no longer keeps a session on top of the lists.
- History's search ignores accents and capitals: "exito" finds "Éxito", and "nandu" finds "Ñandú".
- Only the app's window can send an answer or allow or deny a permission: it holds a key the app makes anew at each start of the server, never writes down and gives the page only when its own server answers; the server knows only its hash. Before, any program on the Mac, a session's own shell included, could do both with a header anyone can send. The plugin has its own key, in a file only you can read, never sent: the plugin and the server prove they know it to each other, which keeps out other users' programs and sandboxed shells (a program running as you can still read it, as it can your settings). Permission asks get random IDs, and an ID can't be reused for something else. In a browser the page only shows the cards. Update the plugin with the app, to 0.3.1: `claude plugin marketplace update claude-session-monitor`, then `claude plugin update session-monitor@claude-session-monitor`. The app takes mac-app-kit 0.3.1's `extraEnv`, `envAtStart` and `replaceSameVersion` for this.

## 0.10.1

- Done cards are a calmer green, and working cards are blue instead of indigo, with their words, dots, plan steps and icons in the same blue (design system 0.15.1).

## 0.10.0

- Most active, right after Pinned (in the app, in its toolbar), shows only the 10 sessions Claude spent the most time working in over the last 7 days, most first in each group, each with its time beside its state; the usual view stays, and one filter is on at a time. The time counts only while a session's own turn works, not while it waits on you or after its turn ended, per day in sessions.db, so it outlasts a restart and is never counted twice. docs/privacy.md lists the new stored field.
- Most active fills in the days before it: once, at the first start, the server reads its event log again and adds the turns it had already read, never counting one twice.
- Pin a session: a pin at the end of a card's top row, and of a row, pins it (in the app, also Pin in the card's menu). It shows faintly on every card and filled once pinned; a pinned session moves up in its group, right after what needs you; and the pin is kept in sessions.db, so it outlasts a restart. Pinned, before the view tabs (in the app's toolbar), shows only pinned sessions in Last 7 Days and All Sessions, with their count. docs/privacy.md lists the new stored field.
- A new look, Amber (the design system's 0.15.0): the window is black and cards and rows are solid dark gray, with no lines and no box around groups. A card that needs you is bright amber with near-black words, the only light surface, so it reads first; its answers are a black button with amber words and plain black words, and the mic is black. Working is a quiet indigo tint, Done a dark green tint in Active only, and an error a crimson tint, plain once it's old. A question that has gone stale stays a dark card with its state in orange. State tags at a card's top have no fill, tags at its foot are plain gray, and the main button is indigo. The header's counts have no fill, with the number white. In a browser, the view tabs and the search sit in the header row. Under the top edge of the list, a card is cut with its rounded corners and fades as it goes, and the week's "Runs out" date carries the color instead of a block. Compact cards are 134 px tall, with their lines spaced evenly under the title. The voice composer opens as a dark tray under its card, which keeps its own color. On an amber card, the plan's steps are in its black ink. The README drops its banner and opens with its animation, redrawn, under badges in the new colors; the guide's screenshot is redrawn.
- Allow or Deny a permission from the card: a Needs you card whose session waits on a permission shows what it's for (the command, file, address or search, one line, held in memory only) and two buttons, Allow and Deny, answered through the plugin. If you answer in the session's own dialog instead, the card keeps Allow and Deny until the tool finishes, then moves on, and a click on it changes nothing. The plugin is 0.3.0; docs/privacy.md lists the new read, and the guide's screenshot shows one.
- A session with an advisor turned on (Claude Code's `/advisor`) shows that model's initial in a round tag after its own tags, "Opus 5.5 X UC Ⓕ" for Fable. The letters in every tag on a card (the effort, UC and the advisor) now sit on their tag's center at every zoom, measured, where before M sat a quarter pixel left, UC half a pixel, L and MAX looked a pixel left, and the letters sat up to a pixel low. docs/privacy.md lists the new read.
- The week's usage beside Active is a box as tall as two cards: "This week" starts on the first row's top edge and the last line, the reset or the 5-hour line, ends on the second row's bottom edge, each with its whole line, as a card's text does, so their letters sit inside the box instead of on its edges. The guide's screenshot is redrawn.
- The tags beside a card's model (the effort, UC and the advisor's circle) each sit on whole screen pixels at the app's own zoom, so the circle's line is even on both sides. At 125% they were snapped to the page's pixels instead, a fraction of a screen pixel off.

## 0.9.0

- Answer by voice: in the app, a card whose session waits on you has a mic. Press it and a composer opens out from under the card, as wide as it (from above it near the bottom of the window), so the card and its question stay in sight: speak, then Send (or Return) sends your words to the session as they are, or end with a phrase and pause, “enviar mensaje” or “send message” unless you set your own in Settings › Send by voice; if a send fails, they wait in a box to fix and send again. Cancel, Close or Esc always closes it. The speech is recognized on your Mac, in English or Spanish: your Mac's language until you choose one in the menu bar menu. The plugin is 0.2.7: a session reads the answer you send from its card, dictated or clicked, as your own words, no longer under "The session-monitor plugin sent a message". The microphone and speech permissions you give carry over to later versions.
- Dictation plays two soft notes going up when the mic starts listening and the same two going down when it stops, so you know when to speak and that it has your words. Settings › Send by voice can turn them off, and the guide says how to play your own sounds instead.
- The week's usage beside Active lines up with the cards: "This week" starts at their top edge and its last line, the reset or the 5-hour line, ends on the second row's bottom edge; the week's blocks take the room in between.
- A pause while you dictate no longer drops what you said before it: after a pause the speech recognizer starts a new phrase and reports only that one, and the app now keeps the phrases before it, so a sentence, a pause and your send phrase go together.
- Popovers, the composer and the week's usage card are one step lighter and have no line at their edge (the design system's 0.13.2), so they keep their edge over dark cards.
- The composer grows out from the card's edge, its corners beside the card's round ones from the first frame, and the card casts a soft shadow on it; the hint that says the send phrase shares the buttons' line. The wave beside Listening keeps its width, so Listening no longer jumps when you pause.
- The model's effort and UC tags are 16 px and sit on whole pixels, so they're sharp and their letters centered on a 1× screen.
- While the pointer is on a card or a row of Last 7 Days, nothing changes place: a session that moves up or down waits, its card still updating where it is, and once the pointer leaves, everything glides where it belongs. The same while you dictate on a card.
- Pressing an answer or the mic presses that button, not the whole card; the card sinks only when you press its body. A second press on the mic closes its composer.
- The dot between the model and the time is gone.
- The week's usage beside Active no longer drops for a moment while the cards glide to a new order.
- With another app in front, one click on a card opens its session: the first click no longer only brings the window forward.
- Coming from another app, the window reacts to the pointer right away: cards light up and their relatives with them, without a click first.
- Pointing at a session lights up its relatives sooner, and the rest steps back faster.
- The week's usage at the right of Active stays in sight while you scroll through Active's cards. The list no longer bounces at its ends, so the usage stays still when a flick reaches the top.
- Each card shows the session's model and effort beside its time, with UC in an outlined tag when ultracode is on. The effort is its initial in a small solid square (L, M, H, X, and MAX written whole); a session in a terminal shows its model.
- After a restart, a session whose next-step box asked you still needs you: the box's question comes back from the transcript, so the Claude app's note can't turn the card to done.
- A subagent that ends by handing its report back to its session counts as finished, so the card no longer shows it working for 15 minutes after it's done.
- Fewer wrong cards: a question followed by a line of data (test counts, files, a table) still needs you; a question inside inline code, or one you sent someone else and quote after a colon, no longer does; short requests like "autorízalo" or "ping me" do.
- An answer clicked on a card goes to the session at once: no more 5 seconds to undo it, which made it feel slow, and the card says Sending… only until the session takes it.
- An answer clicked on a card is dropped if the session moves on before it goes, and the card's buttons go when the session starts working.
- After a restart, a question that belongs to another session (a link, or a side session it started) stays there instead of coming back as Needs you.
- A damaged sessions.db no longer keeps the server from starting: it's set aside as sessions.db.bad and a new one starts; a busy one is waited for, never set aside, and a failed write is tried again.
- The related sessions' spotlight no longer stays on when the pointer leaves the window, or lights the card you left from when it comes back in somewhere else.
- The weekly usage no longer lags behind: a session that starts or reloads no longer writes the last numbers it saw, maybe hours old, as if they were new, and the app keeps the newest reading by when it was measured. The plugin is 0.2.4.
- A session that closes with its next-step box and asks nothing in it no longer needs you because the Claude app's note on the turn asks for something: the session's own word wins.
- The README's banner and animation show an answer from the card: the banner's first card carries its two answer buttons, and the animation dictates one from a card's mic and sends it, then opens the week's usage card.

## 0.8.0

- Answer a session from its card: when a turn ends with the Claude app's next-step question and answer buttons, the Needs you card shows the first two, and a click sends that answer to the session as its next message, after 5 seconds to undo. It goes through the optional plugin, which asks the app's local server for it; without the plugin, and for the app's own actions (Commit, Create PR…), the button opens the session.
- The optional plugin is now `session-monitor`, one plugin for both jobs: the plan's usage, and the answers you click on a card. If you installed `session-usage`, uninstall it and install `session-monitor` (see the guide).
- A session whose closing says the side session it's about to start will ask you ("la sesión te va a preguntar…", "the new session will ask you…") no longer needs you once you start that side session: the questions are that one's.
- The README and the guide say how to get Claude Code if you don't have it yet: install it in Terminal, with its installer or Homebrew, then run `claude` once and sign in with your Claude account in the browser.
- The README's banner shows the week's usage beside the cards, with its card open: the week as a curve against an even week.
- More closings count as needing you: a step asked with its object attached ("escríbela en la terminal", "Léelos antes de que los publique"), a choice left to you ("it's up to you", "Tú decides cuál"), and another session left waiting for your answer ("se quedó esperando que le digas…"), which you answer in that session.

## 0.7.0

- A short README, like other Mac apps': what it is, the features in a line each, install, use, privacy in three points, uninstall, develop. The rest moved, with nothing cut: what the app shows to `docs/guide.md`, the full privacy contract to `docs/privacy.md`, and how it's built to `docs/architecture.md`. Its version badge reads the latest release, so the README no longer changes at each version.
- Where a view scrolls out of sight, it fades into the window instead of ending at a hard line: at the bottom while there's more below (Earlier today, History, Scheduled), and at the top once you've scrolled down. The count popover does the same in its own color when its list scrolls. The fade is subtle: the rows past the edge dim rather than vanish. Nothing fades when everything fits, and a click on a faded row still opens it. The fade is the design system's (`mac-app-design` 0.10.1, which brings no other change to this page).
- `test/page.ts`: the page in WebKit on the demo, in every window size, in a browser and in the app: where the fades show, that clicks go through them, and that nothing spills sideways, with a screenshot of each state.

## 0.6.10

- The usage card's first row says it plainly: "Extra left 15%" when you're under an even pace, "Over pace 20%" when you're past it, and "On pace, exactly" on the line. It used to repeat the column's words with "15% under", which could read as a contradiction.

## 0.6.9

- Cards are always compact, in any window: titles at 13.5 points on one line, 130-point cards, and the plan's bar in the folder's place. A tall window used to switch to bigger titles on two lines.

## 0.6.8

- When Bun, jq or the server files are missing, the alert now says "Claude Session Monitor can't start" instead of "needs a bit more". It still lists what is missing and how to get it.

## 0.6.7

- `kit.json` and `public/design.json` now name where their copies come from: the repos `creative-context/mac-app-kit` and `creative-context/mac-app-design`, and the commit each was taken at (kit and design 0.2.1). Only the vendored files' header lines change; nothing changes in what the app does or shows.

## 0.6.6

- The app's shared shell parts now come from the family's app kit, mac-app-kit 0.2.0, vendored as `app/ShellKit.swift`. That covers the server's log, running, replacing and restarting the local server, and the page view that drags the window from its header. Nothing changes in what the app does; the server part moves to kit 0.2.0 too, unchanged.

## 0.6.5

- The server's life (the host check, exit 3 when the port is taken, stopping with the app, `safe()`, `/api/state` and the stream, the page's files and the 3 s tick) now comes from the family's app kit, mac-app-kit 0.1.0, vendored as `src/server-kit.ts`. Nothing changes in what it does: `bun test`, `bun test/scenarios.ts` and `bun test/lifecycle.ts` pass unchanged.

## 0.6.4

- The page's tokens, shared components and icons now come from the family's design system, mac-app-design 0.2.0, vendored next to it, instead of living inside the page. Nothing changes on screen: every element's computed style was compared before and after in WebKit, in four window sizes, in a browser and inside the app, in each view and popover, with the demo's edge cases.

## 0.6.3

- Fix: a session that passes on another session's question no longer needs you again after the app restarts, once you answered in that other session. The Claude app's note on its turn still asks, and on a restart the monitor no longer knew you had answered. Now a passed-on question also counts as answered once its session has moved on and asks you nothing.

## 0.6.2

- Fix: a session that was already waiting for you when the app updated gets its card's words read again with the new rules, so a request cut short before 0.6.1 shows whole without waiting for its next turn.

## 0.6.1

- Fix: a request with a version number in it, such as "to tag 3.4.2 with 3.4.1 inside I need your approval", shows whole on the card. It was cut at the number's first dot.
- Fix: Active's menu keeps its chevron right after the words, and clicking it no longer leaves a blue ring around it. The ring shows when you reach it with the keyboard.

## 0.6.0

- Active's window is a menu in its header: the last 2, 4, 8, 12 or 24 hours. The app remembers your pick.

## 0.5.1

- The README says that sessions already open load the usage plugin with `/reload-plugins`; until then their usage comes from the app's own check, up to 10 minutes late.
- Fix: the usage card's dashed line ends where the pace so far reaches 100%, when that comes before the reset. Before, it stopped at 100% on the reset, which read as "you'll end right at the limit" even when the pace got there days earlier. In the week's first day it's drawn fainter, as a few hours make a rough average. A dotted line drops from that point to the day it falls on.
- Fix: within a week the share only goes up. A lower number for the same week, from a session that starts again with the last one it saw, no longer takes the card or the week's curve back for a moment.
- Fix: a session whose agent ended its turn while a command of its own kept running in the background shows as working, with that agent and its command, until Claude Code says the command ended. It showed as Done while the agent waited.
- Fix: background commands Claude Code reports only in the result's text, in any of its three wordings ("running in background", "was moved to the background", "did not complete within its timeout and was moved to the background"), now count.
- A session watching with Monitor shows as working until the watch ends or expires; the events it reports along the way don't end it.
- An optional Claude Code plugin, `session-usage`, gives the app your weekly usage from every session, terminal or Claude app, the moment Claude Code measures it. It shows nothing and sends nothing, and with it the app no longer opens Claude Code in a hidden terminal to read the numbers. Install it with `/plugin install session-usage --marketplace creative-context/claude-session-monitor`.

## 0.5.0

- Fix: closings that only report no longer need you. "El servidor elige el puerto libre", "The logs tell me…", a question the message answers itself ("¿Por qué fallaba? Porque…") and "I couldn't approve it" read as done. A request counts when it speaks to you: at the start of a sentence ("Elige una", "Tell me which"), as "dime" or "avísame", or as a question you answer ("¿Lo subo a main?").
- Fix: a question one session passes on from another shows only in the session it's from, when that one already shows it. "Responde las preguntas de billing-api en su sesión (local_…)", "la sesión del borrador espera que escojas…" and the Claude app's note on such a turn no longer mark the passing session too. After a restart the server reads this again for every session still asking you.
- Fix: a session whose agent stopped and then got another message from it, after its own turn ended, shows the agent working again. It showed as Done while the agent worked.
- Fix: the usage card's numbers add up. Its pace row says "on the line" when you're within half a point instead of "0% over" while just under, "To last the week" says the most per day that lasts until the reset in the same unit as your pace ("14% a day"), and your pace a day waits for the week's first day, as the forecast does.
- In a session the Claude app knows, a request without a question mark waits up to 4 seconds for the app's own summary of the turn before it needs you, so a closing the app reads as done never sounds or badges first. Questions, the next-step box and terminal sessions don't wait.
- The window does nothing while it's hidden, and redraws only the cards that changed. The app takes its Dock badge and menu bar counts from the page instead of asking the server every 2 seconds.
- The server reads only what changed: the Claude app's session files when one changes, the database only for sessions that changed, and agents' folders only for sessions where something moved. Its log resumes where it stopped after a restart instead of reading the last 4 MB again, a session waiting on you keeps what it waits on across the restart, and both its logs move aside at 8 MB when it starts too.
- The app replaces a server an older version of it left running, and only its own: a server you run by hand is used as it is. It tells a taken port from a crash, restarts a crashed server after 2 seconds and then less often, and says in `server.log` which Bun it runs. Its window stays on its own local page: anything else is blocked, and this app's release pages open in your browser. It replaces its copy of the hook in one step, so a session never runs a half-written one.
- The hook starts faster on every event (no subprocess to find its folder), and its lines stay short: at most 20 plan steps, and folders and paths cut at 400 characters.
- The weekly usage keeps its last numbers when it reads `usage.json` while another program is still writing it, instead of going blank until the next change.
- The hook installer keeps its 5 newest backups of `settings.json`, not all of them, and leaves hook entries of a shape it doesn't know as they are.
- Privacy lists every read and everything kept, including what was missing: the model, process, transcript path, note, error and wait in `sessions.db`; the URLs, search queries, patterns, notification text and plan steps in `events.jsonl`; `server.log` and its `app:` lines; and the app's check of what holds its port. It no longer opens a workflow's script file to name the run.
- The server is split into modules under `src/`, ships inside the app as one `server.js`, and has unit tests besides the end-to-end ones. CI and the release build run them on a pinned Bun.
- Fix: a closing message that says something waits on your choice, without a question mark ("…sigue esperando que elijas versión", "solo falta tu respuesta", "still waiting for you to pick a slot"), now needs you. One that says nothing waits ("Nada espera tu respuesta") or only if it happens ("si algo espera tu respuesta") doesn't.
- Fix: the usage card and the column no longer disagree. The card's pace row uses the column's words ("On pace · 4% under", not "Behind pace" beside On pace), and on the day the week resets, its next reset reads "next Thu", not "Thu", which looked like today.
- Fix: at 100% the weekly usage says Limit reached instead of Almost at the limit, and its card says when the week resets and how long until then, in the red block where the forecast would be.
- Weekly usage says when you'd run out. Ahead of pace, once a day of the week has gone by (sooner near the limit), and if it comes before the reset, the column, the narrow window's strip and the header's small version say when, to the hour, at the week's average pace: "Out Wed 1 PM", in the pace's color, where the reset was.
- A card replaces the weekly usage's tooltip, on hover or keyboard focus of the column, the strip or the header's small version. It has the forecast in a solid orange or red block, "Runs out around Tonight 11 PM" and how long before the reset; the week as a curve against the blue diagonal of an even week, with today's band, a dot at now, the part ahead of the diagonal tinted and a dashed line on at the same pace; how far ahead or behind you are, your pace a day and what's left a day; the last 5 hours on plans that still have that limit; and when it resets and was updated. It opens after the pointer rests a moment, so passing over doesn't flash it, and settles in gently from the side of what it explains. In a narrow window it narrows to fit, and the curve with it. Escape closes it, and Reduce Motion keeps only its fade.
- The app keeps the week's readings for that curve in `usage-history.jsonl`: the time, the share used and the reset, one line each time the share changes, about a week of them.
- A session whose turn ended with a shell command still running in the background, which Claude Code wakes it up from when the command ends, stays in Active as In the background, in light blue, with the command's description and how long it has run. It used to show as Done. It counts until Claude Code says the command ended or it's stopped, for two hours at most.
- In full screen the toolbar no longer sits in a gray bar above the page: it hides with the menu bar, as in Safari, and comes down when the pointer reaches the top of the screen. The page fills the screen, and the views stay on Command-1 to 3 and in the View menu.
- Fix: the icon of what a session is doing sat 2 px above its text, and the plan step's icon was drawn a little high; both now center on the text, one screen pixel lower than its capitals' middle, as lowercase text reads.
- Fix: a closing message that ends on a list of what's left now needs you when one of its points asks you something ("1. **La segunda parte.** … ¿La arranco?") or waits for your OK ("…esperan tu visto bueno"), not only when the question is in its last two sentences. The card shows the point's bold lead with the question ("La segunda parte, el menú. ¿La arranco?"). A point that only adds an option ("Si prefieres el otro, lo cambio") still doesn't count.
- The blue line in the weekly usage stands out more from the fill: its dark contour is 2 screen pixels at 125% instead of 1. When the fill is all one color (on pace, plenty left, near the limit), it stays one piece under the line; when the part ahead of pace takes a color, the two parts meet with straight corners.
- Fix: the weekly usage's seven days sit evenly at any zoom. Their size, the gaps between them and the blue line are whole screen pixels, so at 125% every gap is 3 pixels instead of 2 or 3 depending on where it fell. The app tells the page how many screen pixels a page pixel is.
- The server stays up: a part that fails (a transcript that went away, a file of an unexpected shape) is written to `server.log` once, and the rest carries on. Before, one failure in a timer ended the server and the window went offline until the app started it again.
- The server ends with its app: it checks every 3 seconds that the app that started it is still there, so one left behind by a crash or a forced quit no longer holds the port. When the port is taken it exits with its own code, so the app can tell that from a crash. `/api/state` and the stream say which server answers: its version and process.
- One list of what needs you, made by the server with its words: the window's header, the Dock badge and the menu bar show the same items. A scheduled task that can't run says why in the menu bar ("Didn't run today at 2:30 PM: the run from today at 12:00 PM is waiting for you"), not always "its last run is still open". History rows say whether they need you, so the page no longer works it out itself.
- The server works only when something changes. A change goes to the window about 30 ms after the event (it waited up to 250 ms), a turn is read the moment it can be, and the database gets only the sessions that changed. With nothing happening it wakes once every 3 seconds instead of several times a second, and builds the state once per change for the stream and `/api/state` alike. The scheduled tasks' runs come from one query instead of one per task.
- The usage check runs only after something happened on this Mac since the last reading, still every 10 minutes at most. With no session at work it no longer opens Claude Code.

## 0.4.8

- Fix: a Claude app note that names a related session ("In the … session, choose…", or its whole title) no longer marks this session as needing you; the question belongs to that one. A note that only starts with the same words as a related session's title still asks you here.
- Fix: a Claude app note that only invites the next piece of work ("Send the next part…") is an open offer and no longer marks the session as needing you. A note that asks for something and mentions more or another ("Give the OK to push, or ask for more changes") still does.
- A session that passes on another session's question stops needing you once that session gets a message: you answered there. It counts only when the message says the question is that session's ("… te hace dos preguntas; contéstalas en esa sesión:", "can't start until you answer"); a question of its own, beside a link to another session, still asks you.
- A Claude app note that says to answer in another session by name ("Answer in the … session: …") leaves the question to that session, which already shows it. Names that point to no session in particular ("in the next session") don't count.

## 0.4.7

- Fix: a session whose closing message quotes a question it sent to someone else no longer shows as asking you.
- Fix: when the Claude app's note on a finished turn sends you to another session, the turn no longer shows as needing you in this one.
- Fix: in full screen and in Split View beside another app, the header shows below the toolbar instead of under it.
- The weekly usage column is always two cards tall, so its day blocks keep their size when Active has a single row of cards.
- A compact view for a narrow window, such as a laptop screen on its own: under 640 points, Active shows rows instead of cards, with the same tints, the question in up to two lines, the folder and relations on one line and the plan's bar; the weekly usage becomes one line above it with the days under their blocks; and the view switch keeps only its icons. Under 300 points the window becomes a strip for the side of the screen: how many sessions need you, the week in two lines, and each session's dot, title, time and question; the toolbar's buttons step aside, and the views stay on Command-1 to 3 and in the View menu. The window now goes down to 171 points wide at 100% zoom (more when zoomed in), from 640.

## 0.4.6

- Fix: the related-sessions spotlight no longer turns on by itself while you're in another window. WebKit replays the last pointer position when cards move, and a card also keeps focus after a click opens its session; now only a pointer that's really in the window, or keyboard navigation, lights it up.

## 0.4.5

- The weekly usage refreshes every 10 minutes instead of every 30.
- Fix: the related-sessions spotlight ends when the pointer leaves the window, even when the window isn't the active one.

## 0.4.4

- Weekly usage, at the right of Active: a narrow column with how much of your plan's weekly limit you've used, the week as seven day blocks filled up to it, a blue line for where an even week would be by now, and how you're doing against it (Plenty left, On pace, A little fast, Running hot, Almost at the limit) with the day it resets. Only the part ahead of the line takes a color; the fill turns red at 90%. Its tip adds the last 5 hours. In a narrow window and the other views, a small version sits in the header. A status line saves the numbers (the hook installer adds it when you have none), and every 30 minutes the app opens Claude Code in a hidden terminal for a few seconds to run it, sending nothing to Claude. Its folder needs to be allowed once; the README says how.
- The menu bar menu starts with what needs you: each session's title and why (its question, the permission it waits for, or its error), with a dot in its color. Pick one to open it in the Claude app. Up to eight show; the rest are a click away in the window.
- Related sessions show it. A side session the Claude app started from another session says on its card which one it came from ("From …"), and that session says how many side sessions it started. Point at either one and its family stays in focus while the rest steps back, wherever it is on screen; click the tag to open it. In a full footer the name shortens, and its tip and VoiceOver have it whole.
- Fix: a finished session no longer shows "Compacting context" for hours. The Claude app compacts idle sessions in the background after their turn ends, and the app took that for new work. Sessions already stuck that way go back to done once their transcript shows the turn ended.

## 0.4.3

- When nothing needs you and nothing is working, Active stays and says "You're all caught up." instead of disappearing. Two tiny cards beside it show in a loop what the app does: both start working, one needs you and glides to the first place, then both finish and rest for a few seconds before the next round. With Reduce Motion they stay still, both done.

## 0.4.2

- In a short window, a card's plan bar sits at the foot of the card, in line with the other cards' folders.

## 0.4.1

- In a short window the cards are lower (130 px) and keep their folder close to the text; a card with a plan shows its bar in the folder's place.
- The header reads like a strip: each count's number in white and its words in gray, only what needs you in orange, the working count neutral, and Active as a small label.
- Folder names on cards are set in Medium mono, next to their folder icon.
- The window's background is darker, #030304 instead of the theme's #08090A.
- Card type follows the mockup: the state tag in Semibold, the time in Medium, the folder in Medium mono and the current step's name in Medium.

## 0.4.0

- Only what needs you moves now. Needs you has a small beating dot in place of its icon, and so does the "need you" count; Working and Done tags are soft, Working shows three calm dots, and the working count is still.
- Cards that need you or are working show how long, in minutes ("2m"); finished ones still say how long ago.
- The plan bar is thicker, drops its "2/5 done" count (the step line says it) and only the active step pulses.
- Folder names are set in SF Mono.
- The sound button in the toolbar shows its speaker in the accent color while the alert sound is on, so you can tell at a glance.
- Last 7 Days moves more smoothly, with anime.js's layout module, which ships inside the app. A card that leaves Active turns into its row in the day below, a card that goes away fades out, and the rows and sections around them slide into place. Reduce Motion turns it off.
- An open offer like "cuando quieras, dímelo" or "whenever you're ready, let me know" is a courtesy closing, not a request.
- When the Claude app reads a finished turn as done with nothing for you, a request without a question mark no longer counts as needing you. Questions still do.

## 0.3.8

- A turn the Claude app itself marks as needing you (the orange dot in its sidebar) now needs you here too, with the app's words for what to do, even when the closing message asks nothing.

## 0.3.7

- A scheduled task held up by a run that's busy and moving no longer shows as an error: it says Waiting, starts once that run ends, and doesn't count as needing you. If the run waits on you, has had no activity for 30 minutes, or is done and still open, it stays red and says which.

## 0.3.6

- A scheduled task the Claude app keeps skipping says Can't run, in red, with why: usually that its last run is still open, which lets no new one start. It used to say Missed. It shows in Active, counts as needing you, and a click opens the run that holds it up.

## 0.3.5

- A session that set itself a reminder (`/loop`, a cron job, a wakeup) shows when it picks up again, and stays in Active until then. The reminder goes when it fires, is deleted or the session closes.
- A session that set up a scheduled task shows the task's name. A click on it opens the task in Scheduled.
- Scheduled shows one-time tasks too, and moves them to Ran once after they run.
- The hook keeps a scheduled task's title, not its description, when a session creates or changes one.

## 0.3.4

- A turn that ends on an open offer for more ("if you want another change, let me know", "let me know how it looks") or a short "anything else?" no longer counts as needing you, in English or Spanish. An offer of one specific thing still does, and so does "I need to know…".

## 0.3.3

- All Sessions splits a long day into two columns in a wide window, as Last 7 Days does.

## 0.3.2

- The page's header row lines up with the window buttons and the toolbar to the pixel. It sat one device pixel lower.

## 0.3.1

- Fixed: a finished plan stayed on the card as "6/6 done" when the next request came in. A new request now drops a plan with every step done, and the bar only shows while a step is in progress.

## 0.3.0

- **Check for Updates…** in the app menu and the menu bar item. The app also looks on its own 10 seconds after it opens and once a day, and when a newer version is out it sends a notification (once per version), shows a notice in the window with Download and Later, and adds Update to the menu bar item. Settings › Updates turns the daily check off. It is the app's only network request, to GitHub's public releases API.
- Each count in the header shows what's behind it on hover or focus: the sessions that need you and what they ask, what each working session is doing, every agent with its session and tokens, and the last 7 days by state. The arrow keys move through the rows, and Escape closes it.
- A click on a count, or on one of its rows, jumps to those cards in Last 7 Days and rings them for a moment.
- Last 7 Days shows only Active as cards. Under it, the rest of the week comes as rows, and a day with more than six splits into two columns in a wide window.
- The counts in the header show a small chevron, so they read as controls. The plan bar says how many steps are done, such as "2/5 done".
- A workflow with no name reads "A workflow", not "Workflow Workflow".
- Fixed: a subagent's permission request kept the session on Needs you after the agent got its answer, because only the main agent's activity ended the wait. Now that agent moving on ends it too.
- A run of a scheduled task shows a calendar clock by its time instead of a Scheduled tag.
- The Working, Done and Error tags are a step darker, so their white text reaches 5.8:1. Idle and Closed titles are easier to read.
- In a short window (under 600 px tall) the cards are lower: one line of title and both lines of detail, so more of the week shows under them.
- Every day's list is as wide as the cards above it, so the edges line up.
- When the header runs out of room, the counts keep only their number, then drop the less important ones, and are never cut.
- The step in progress on the plan bar breathes while the session works.
- The page uses Apple's system fonts, SF Pro (titles in Semibold) and SF Mono, like the rest of the Mac, instead of Inter and Space Grotesk. It ships no font files now. The colors stay the Obsidian theme's.
- The window moves again when you drag its top row, as with any title bar, except over the counts. A double click there does what System Settings says (zoom by default).

## 0.2.0

- **Scheduled** (⌘3): one card per scheduled task of the Claude app, with its schedule in words, its next run, how its last run went and a dot for each of its last seven runs. A task says Missed when a run that should have happened didn't, and Paused when it's off. A schedule too unusual for words shows as its cron expression.
- Runs of a scheduled task are marked Scheduled in Last 7 Days and All Sessions.
- The app carries its own copy of the server, the page and the hook, so it runs from anywhere, and `sh app/build.sh --release` zips it for a release. It no longer holds the path of the folder it was built from.
- The app installs the hook itself after asking, from a copy in `~/.claude-session-monitor/hooks` that moving or updating the app never breaks. Settings shows whether Claude Code is connected and can install or remove the hook.
- The app says when Bun or `jq` is missing.
- `install-hooks.ts --hook <path>` registers a given copy of the hook.
- The fonts' license and the app's ship inside the app.

## 0.1.0

First release.

- **Last 7 Days** (⌘1): an Active zone with what needs you, what's working and anything touched in the last two hours, then the rest of today, yesterday and earlier.
- **All Sessions** (⌘2): every session, grouped by day and searchable. Sessions still going keep their color and update live.
- Needs you, Error, Working, Agents working, Done, Idle and Closed, read from the hook's events and the end of each transcript, including closing questions without a question mark and API errors with or without a `Stop` event. One count of what needs you for the window, the Dock badge and the menu bar.
- Subagents and workflows with their phase and tokens, and the step of a session's plan.
- A standard macOS window: menus, Settings, a right-click menu, keyboard navigation, VoiceOver labels, loading and offline states, an optional alert sound, and Reduce Motion respected.
- A hook on 12 events that writes one short line per event and always exits 0.
