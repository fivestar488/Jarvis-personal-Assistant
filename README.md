<p align="center"><img src="docs/banner.jpg" alt="J.A.R.V.I.S.: Just A Rather Very Intelligent System. An Iron Man-style AI assistant for Windows, powered by Claude" width="100%"></p>

# J.A.R.V.I.S.

An Iron Man-style AI assistant for Windows, powered by Claude. You talk to it, give it commands, and it does the work on your PC: it opens apps, reads your screen, runs your Gmail and Calendar, plays Spotify, watches prices and pages, and reaches your phone through an installable app and Telegram.

<p align="center"><img src="docs/hologram-demo.gif" alt="Holograms controlled by hand: a 3D jet engine is turned with a pinch and pulled apart into labelled parts with a clap, then a 3D map of how rockets work bursts into its parts" width="720"></p>
<p align="center"><sub>Holograms you control with your hands: pinch and drag to turn, clap to pull apart (scripted demo; see <a href="#holograms-and-hand-control">Holograms and hand control</a>)</sub></p>

![The J.A.R.V.I.S. HUD: arc reactor, system diagnostics, weather radar, agenda and a live news ticker (demo data)](docs/hud.jpg)

It's built on the same pipeline as the best Jarvis projects on GitHub: **wake word → speech-to-text → Claude with tools → neural voice**.

**How it was built:** I'm not a professional developer. Jarvis was built with [Claude Code](https://claude.com/claude-code): I described what I wanted, tested each feature on my own PC and reported what broke, and Claude Code wrote and fixed the code, the tests and this README. Claude (through the API) is also Jarvis's brain.

**Highlights**
- 🎙️ Voice: say "Jarvis, ..." hands-free, interrupt him mid-sentence, or clap and say "Wake up, daddy's home". Edge's speech recognition is used, with local Whisper when it isn't available.
- 🛠️ 50+ tools: apps, files, PowerShell (with an approval pop-up), screenshots and webcam vision, web search, reminders and long-term memory.
- 📬 Gmail and Calendar: important-email alerts, briefs before each meeting, and reminder suggestions you approve or dismiss.
- 🖐️ Holograms and a holodesk you control with your hands through the webcam.
- 👀 Free watchers: page text, price drops, RSS feeds and Gmail searches, checked on a timer without spending API credit.
- 📱 Your phone: an installable app over Tailscale, push notifications, and a private Telegram bot with Allow / Deny buttons.
- 🔒 Safe by design: risky actions ask first, outside text can't make him act on his own, and an optional all-local voice.
- 💸 Built to be cheap: a spend tracker, a daily budget, server-side context clearing, and a cheap model for background jobs.

**Contents**
1. [Quick start](#quick-start)
2. [What it can do](#what-it-can-do)
3. [Connecting services](#connecting-services)
4. [Privacy, safety and cost](#privacy-safety-and-cost)
5. [Troubleshooting](#troubleshooting)
6. [For developers](#for-developers)

---

## Quick start

You'll need a Claude API key. Get one at https://console.anthropic.com/settings/keys.

**1. Install.** Download **`install.bat`** from the [latest release](https://github.com/fivestar488/Jarvis-personal-Assistant/releases/latest) and double-click it.
- It downloads Jarvis into `Documents\JARVIS` and runs `setup.bat` for you.
- Setup installs Python automatically if the PC doesn't have it, and installs everything else Jarvis needs (5–10 minutes).
- If Windows says "Windows protected your PC", click **More info → Run anyway**.
- To update Jarvis later, just run `install.bat` again. Your settings (`.env`) and your `data` folder are kept.
- Downloaded the ZIP or cloned the repo instead? Double-click **`setup.bat`** in the folder. It does the same setup.

**2. Paste your Claude API key when asked.** Setup also asks your name and what Jarvis should call you. You can change your answers any time in the **`.env`** file.

**3. Start Jarvis.** Double-click **`jarvis.bat`**, then press **SETUP** in the HUD (top right, on the PC only).
- It shows every part of Jarvis with a green, amber or red light, and plain-English steps for anything not done yet.
- Buttons save your Spotify Client ID or Telegram token into `.env`, take your Google OAuth JSON file (just drag and drop it), and sign you in to Google or Spotify.
- **START WITH WINDOWS** (or say "start Jarvis when I sign in") puts a shortcut in your Startup folder, so Jarvis is ready whenever you sign in. "Don't start with Windows" removes it.
- **If Jarvis crashes, he restarts by himself** within seconds (the HUD window just reconnects), and you get a Telegram message and phone notification saying what went wrong. After 3 crashes in 10 minutes he stops trying and tells you, rather than looping. `JARVIS_AUTO_RESTART=off` turns this off.

**Need help?** Open Claude, at claude.ai or Claude Code in this folder, and give it **`HANDOFF.md`**. It explains how Jarvis is set up and how to fix common problems.

### Ways to run Jarvis

| Launcher | What it does |
|---|---|
| `jarvis.bat` | **The HUD.** Opens in its own window, with the arc reactor, live diagnostics, voice and hands-free mode |
| `jarvis.bat --text` | Type to Jarvis in the terminal (`--text --speak` to hear him) |
| `jarvis-voice.bat` | Hands-free in the terminal using local Whisper: say **"Jarvis, …"** |
| `jarvis-doctor.bat` | **Setup doctor.** Checks the mic, speakers, API key and credit, Google, the phone link and more, and says how to fix anything wrong |

`jarvis.bat` opens the HUD in its own Edge window, because voice input only works in Edge and Chrome. If you close that window, run `jarvis.bat` again to reopen it. Jarvis keeps running in the console window until you close it.

### Things to try

- "Introduce yourself"
- "Show me a jet engine in 3D", then clap to pull it apart
- "Open Spotify" / "Close Chrome"
- "Play Thunderstruck on YouTube"
- "What's the weather in London tomorrow?" / "What's the latest news on SpaceX?"
- "What's on my screen?" / "Help me with this error"
- "Good morning Jarvis, give me my briefing"
- "What am I holding?" / "How do I look?" (uses the webcam)
- "Remind me at 6pm to call mum". Reminders are saved, so they survive restarts, and he tells you about any he missed while he was off.
- "What reminders do I have?" / "Cancel the mum reminder"
- "What's on my calendar tomorrow?" / "Add dentist on Friday at 3pm"
- "Read my latest email from Amazon"
- "What's this song?" / "Play my liked songs" / "Play Arctic Monkeys" / "Like this song"
- "Jarvis, watch the room" / "Guard mode for 30 minutes" / "Stop security mode". Photos are saved in Pictures\Jarvis\security.
- "Turn the volume down" / "Skip this song"
- "How's my PC doing?"
- "Find all PDFs in my Downloads"
- "Remember that my favourite team is Arsenal"
- "Write a shopping list to my desktop"
- "Lock my computer"
- "Tell me when the PS5 drops below 400" / "Tell me when this page says In stock" / "What are you watching?"
- "Let me know when Amazon emails that my parcel shipped"
- "Sarcastic mode" / "Be concise" / "Back to normal"
- "How much have I spent today?"
- "What changed in your memory?"
- From Telegram: "What's on my calendar tomorrow?"
- "How many days until Christmas?" / "Convert 70 kg to pounds" / "Set a timer for 10 minutes"
- "Remind me at 3pm to send the report, it's important" ... then "Got it"
- "Save a routine called start my day: weather, my agenda and play my liked songs" ... then "Start my day"
- "Sculpt a cylinder", "add a cone", "make it taller", "save it as rocket"
- "Give them the tour" / "Check my setup" / "Where's my stuff?" / "What am I paying for?" / "When should I leave?"
- "Tell me when my download finishes" / "Capture: buy a birthday card for Sam"

---

## What it can do

### How ready each part is

Jarvis is young and moves fast, so here's an honest guide to what's proven and what's new.

| | What it covers |
|---|---|
| ✅ **Stable** (used every day) | Voice and the HUD, Claude with tools, Gmail and Calendar, reminders and timers, notes and memory, routines, the phone app and notifications, Telegram, holograms, approvals and the safety guards, spend tracking and the daily budget, the setup doctor and SETUP screen, free instant answers |
| 🧪 **Beta** (works, newer, may have rough edges) | The holodesk and hand gestures, air notes, realistic hands, live labels, music in any app, "do it on screen", MCP plug-ins, standups, the routine spotter, trigger phrases, on-PC listening (Moonshine, Smart Turn), the all-local voice, presence, start with Windows and crash restart, tool search |
| ⚗️ **Experimental** (built, only tested with simulated hardware so far) | Everything in "With an NVIDIA graphics card": the graphics-card planner, the GPU speech pack, offline vision on the GPU, and the designed voice |

If something in Beta or Experimental misbehaves, the setup doctor ("check my setup") and `data/errors.log` are the place to start.

### Talking to Jarvis

**Voice and the HUD buttons**
- **Mic button**: push to talk. Use Chrome or Edge.
- **HANDS-FREE**: always listening. Say "Jarvis, open Spotify". After he answers, you have a few seconds to ask a follow-up without saying "Jarvis" again.
- **Interrupting**: in hands-free mode, say **"Jarvis…"** or **"stop"** while he's talking to cut him off. You can also tap the reactor.
- **Faster replies:** Jarvis starts speaking his first sentence while the rest of the answer is still being written. If you interrupt him, say **"continue"** and he picks up from the sentence he was on.
- **VOICE**: turns his spoken replies on or off for that device.
- **FILTER**: the "suit filter" gives his voice the polished, slightly digital sound from the films.
- **NEW SESSION** clears the conversation, including the saved copy. Long-term memories are kept.
- **Quick buttons** under the reactor: **BRIEFING, EMAILS, AGENDA, WEATHER, NEWS, SCREEN**. One click each.
- **Ctrl+Alt+J** in any app brings up Jarvis and starts listening. Press it again to send straight away.
- **THEME** switches between **MARK** (the suit's red and gold, with a blue arc reactor) and **JARVIS** (the blue hologram look).
- **Yes/no by voice:** when Jarvis needs your permission (sending an email, closing an app), he asks out loud. Answer "yes" or "no", or use the buttons.
- **Typing:** type to Jarvis in the HUD, or run `jarvis.bat --text` in the terminal.

**Waking him up**
- **"Wake up, daddy's home" + a clap**: clap and say it, in either order, within 5 seconds of each other. The HUD replays its power-up sequence and Jarvis answers "Welcome back, sir", then gives the weather and your agenda.
  - "I'm home" and "Wake up, Jarvis" work too.
  - He only powers up when he hears both, so the TV can't wake him.
  - A clap before the phrase only counts if Jarvis is already listening (hands-free on, or after tapping 🎤). In hands-free mode you don't need to say "Jarvis" first. Typing the phrase doesn't need a clap.
  - Set your own phrases with `JARVIS_ACTIVATION_PHRASES` in `.env`, or turn the clap off with `JARVIS_CLAP_TO_WAKE=off`.
- **Power-up music:** put a song you own at `data/activation-song.mp3` (`.m4a`, `.wav` and `.ogg` also work). A clap, or a clap plus "Wake up, daddy's home", starts it playing in the background, with nothing on screen. It goes quieter while Jarvis is talking or listening, and stops at the end of the song or when you say **"stop the music"**. A clap is only heard while Jarvis is listening, so turn on **HANDS-FREE** or tap 🎤 first. To use a file somewhere else, set `JARVIS_ACTIVATION_SONG=` to its path; `off` turns the music off.
- **Offline "Hey Jarvis":** "offline wake word on" runs a tiny detector on your PC (about 4 MB, downloaded once, roughly a tenth of one CPU core). Say "Hey Jarvis" and the HUD starts listening.
- **Startup greeting:** when Jarvis starts, he greets you out loud with the weather and what's left on today's calendar.

**How he sounds and behaves**
- **Instant replies:** the moment you give a command he says "Right away, sir", or "One moment, sir" for a question, from clips made at startup. That fills the silent gap while he works (`JARVIS_QUICK_ACKS=off` for the plain thinking phrase).
- **A voice for the moment:** quieter and slower late at night, brisk for warnings, a touch warmer for good news (`JARVIS_VOICE_TONE=off` to keep one tone).
- **Personalities:** "Jarvis, be concise", "sarcastic mode", "be more formal", "talk like a pirate", "back to normal". He remembers your choice after a restart.
- **His manner, like the films:**
  - dry British wit, used sparingly;
  - polite pushback when something's unwise ("I'd advise against it, sir");
  - calm and brief when something goes wrong;
  - a short apology when corrected;
  - running commentary on multi-step tasks;
  - he notices a run of late nights.
- **Banter callbacks:** Jarvis keeps a small tally of the day (coffees, how often you've asked for the weather) and may bring it up: "Third coffee today, sir."
- **Memory across restarts:** Jarvis saves your recent conversation, so after a restart he still knows what you were talking about.
- **Nightly memory tidy-up:** once a day (from 3 AM, or the first time Jarvis is on after that) he merges duplicate memories and replaces outdated ones with the newer fact. He backs up first, to `data/memory_backups`, and refuses any tidy that would remove more than half. Ask "what changed in your memory?". Turn it off with `JARVIS_MEMORY_TIDY=off`.

**Free instant answers**
- The time and date, "how many days until Christmas", percentages and sums ("what's 15% of 80"), unit conversions ("10 km to miles", "100 f to c"), timers ("set a timer for 5 minutes") and volume are answered instantly on the PC, with no API cost. Anything else goes to Claude as usual.

**Words on screen and in other apps**
- **Dictate anywhere:** press **Ctrl+Alt+D** in any app (email, Word, chat), speak, then press it again. What you said is typed where your cursor is, tidied up. A high beep means it's listening, a low one that it stopped. The speech is turned into text on your PC.
- **Live captions:** "captions on" shows what Jarvis says at the bottom of the screen, over every app.

### Your PC

- **Apps:** "open Spotify", "close Chrome". **Smarter app names:** "open vs code" or "open calculater" still finds the right app.
- **Files:** find, read and write files ("find all PDFs in my Downloads", "write a shopping list to my desktop").
- **Ask my files:** "what does my lease say about pets?". Jarvis keeps a private search index of your Documents and Desktop (text, notes, code, PDFs, Word files) on your PC. Only the few best passages go to the AI. Files stored only in OneDrive's cloud are skipped. "Index my files" refreshes it.
- **PowerShell:** Jarvis can run commands, always with an approval pop-up first.
- **Windows by voice:** "put Chrome on the left and Spotify on the right", "maximise Word".
- **Mood mode:** "mood mode" or "lights down" switches Windows to dark mode, dims the screen, turns the HUD blue and optionally plays music (`JARVIS_MOOD_MUSIC`). "Lights up" puts it all back.
- **Clipboard history:** "paste what I copied about the flights", "what did I copy?". Kept in memory only, and anything with a secret in it is never kept.
- **Undo:** anything Jarvis adds (a calendar event, an email draft, a reminder, a note, a memory, a meal) can be taken back for 10 minutes. Say "undo that", or tap UNDO in the comms log.
- **Low Power Mode:** the POWER button, or "low power mode". Pauses always-on listening, hand tracking and the animations to save battery. "Pause listening" just mutes the room mic for a call; "resume listening" brings it back.
- **Status strip:** "status strip on" shows a slim bar in the top-right corner with battery, internet, spend, do-not-disturb and your next event.

**Seeing your screen and webcam**
- "What's on my screen?", "help me with this error", "what am I holding?", "how do I look?".
- **Point and ask:** put the mouse on anything and say "what's this?" or "read that". Jarvis looks at a close-up of the spot under the pointer.
- **Desk scanner:** point a webcam down at a mat or your desk (a cheap USB webcam on a clip or stand works), put something on it, and say **"scan this"** or **"what's on the mat?"**. Jarvis photographs it, works out what it is and tells you about it: what it's for, a few useful facts and a tip. The scan also appears as a hologram on the HUD. Clap to break the object down into a 3D map of its parts.
  - **"Start the scanner"**: watch mode. Jarvis scans by himself whenever you put something new down and hold still for a moment. **"Stop the scanner"** turns it off.
  - Jarvis uses a second webcam automatically if one is plugged in, otherwise the laptop's own. To choose one, set `JARVIS_DESK_CAMERA` in `.env`.
  - Seeing uses Claude. In free offline mode it uses a small vision model instead: `ollama pull moondream` (about 1.7 GB). That's slower and less detailed, but free.
- **Security mode:** "watch the room", "guard mode for 30 minutes", "stop security mode". Photos are saved in Pictures\Jarvis\security.

**Do it on screen**
- "Jarvis, fill in this form with my address" or "click Download in this app".
- Jarvis looks at the screen and works out the clicks. Before every click or keystroke the mouse moves to the spot and the approval pop-up asks you; "no" stops the task.
- It's capped at 15 rounds and about 40 cents per task. It won't type passwords or card numbers, pay for anything, or send messages.

**Guest / demo mode**
- "Demo mode on" (or "guest mode on") before showing Jarvis to a friend, screen-sharing or recording a video. "Demo mode off" when you're done.
- While it's on:
  - Jarvis starts a fresh conversation without your memories or recent chats.
  - Only harmless tools work: time, weather, news, holograms, pictures, music and the screen tools. Email, calendar, files, notes, reminders and commands are refused, and that's enforced in the code.
  - Alerts are held back until the demo ends.
  - The HUD clears the conversation, hides the agenda and activity panels, and shows a DEMO MODE badge.
- It's for showing off safely, not a lock: anyone at the PC can turn it off. A restart always comes back in normal mode.

**Show me where**
- "Where do I turn on dark mode?", "show me how to add a printer", "teach me how to make a chart in Excel".
- Jarvis looks at the screen and draws a ring around the right spot, with a short label ("Click here", "Type: ..."). He never clicks or types anything himself: you do each step, then say "next" and he looks again. Say "stop" to end the lesson.
- It runs on the cheap model, so a lesson usually costs well under a cent. Each lesson is capped at 12 rounds and about 25 cents.

**Music and video**
- **Music in any app:** "what's playing", "skip forward 30 seconds", "go back 10 seconds" and "rewind a minute" work for Spotify, YouTube in a browser, VLC and more. A small now-playing strip in the top bar has play, pause and skip buttons. It's free, with no AI involved.
- **Spotify:** "play my liked songs", "play Arctic Monkeys", "like this song" (see [Spotify](#spotify)).
- **Video pane:** "play the trailer for ..." or "show me a video about ..." plays in a floating pane on the HUD.
- **Browser extension:** ask about the page you're on, or summarise what you've highlighted, from Edge or Chrome (**Alt+J** or right-click). The answer appears in the popup and the HUD. Jarvis answers with no tools at all, so nothing on a web page can make him act. To install it, see [`browser-extension/README.md`](browser-extension/README.md).

### Email, calendar and your day

- **Gmail and Calendar:** "What's on my calendar today?", "Any important emails?", "Draft a reply to Sarah saying I'll be late", "Give me my morning briefing" (see [Gmail & Calendar](#gmail--calendar)).
- **Read the room before replying:** "reply to Sarah's email" (or a message you paste or read out). Before drafting, Jarvis tells you in one line what the sender really wants, how urgent it is and anything touchy. Then he offers three drafts, short, warm and firm. The one you pick is saved as a Gmail draft. Nothing is sent without you.
- **The HUD's day panels:** a **live news ticker**, a **weather radar** with a 4-day forecast, and your **agenda** for today and tomorrow (once Google Calendar is connected). The ticker mixes 12 outlets so no single viewpoint dominates: Reuters, AP, BBC, DW, PBS NewsHour, Euronews and The Hill, plus Ars Technica, The Verge, TechCrunch, Wired and MIT Technology Review for tech. Opinion pieces and live blogs are left out.
- **Meeting briefs:** 10 minutes before each calendar event, Jarvis tells you on the PC and your phone what it is, who's coming, where it is, and anything in its notes. With credit available, he also mentions a related email if one is clearly about it. Change the timing with `JARVIS_MEETING_BRIEF_MINUTES` (`0` = off).
- **Meeting mode:** "start meeting" and Jarvis notes everything he hears, with times. "Meeting summary" gives a recap so far. "End meeting" gives a summary with action items, adds it to your notes and sends it to your phone. "Jarvis, ..." commands still work during the meeting.
- **Time blocking:** "block an hour for the report" finds your next free slot in working hours (9:00 to 18:00) and puts it on your calendar.
- **Leave now:** for calendar events with an address, Jarvis works out the travel time and tells you ten minutes before you need to leave, then again when it's time.
  - "When should I leave?" asks any time.
  - It's free and keyless: OpenStreetMap finds the address and the public OSRM router works out the drive. Set `JARVIS_HOME_ADDRESS` for accuracy and `JARVIS_TRAVEL_MODE` for walking or cycling.
- **Trip mode:**
  - "Scan my email for trips" finds flight and hotel confirmations.
  - "Trip mode" puts your next trip on the globe as an arc from home, with a countdown, destination weather, a packing list and a check-in reminder.
  - "Add a trip to Rome on 20 December" adds one by hand.
- **"Run the simulation":** "simulate my week if I take Friday off". It's checked against your calendar, reminders and spending, with odds and a recommendation.

**Reminders and suggestions**
- **Reminders:** "remind me at 6pm to call mum". They're saved, so they survive restarts, and he tells you about any he missed while he was off.
- **Important reminders:** "remind me at 3 to send the report, it's important". He warns you 1 hour and 15 minutes before. When it's due, he repeats every 5 minutes (PC, phone and Telegram) until you say **"got it"** or tap **GOT IT**. That's at most 6 repeats, and none between 11 PM and 7 AM.
- **Proactive suggestions:** a few times a day, between 8 AM and 9 PM, Jarvis looks at your calendar, recent emails and reminders. If something deserves a reminder, he offers it as a card with **Approve / Dismiss** on the HUD and in Telegram. Approving sets the reminder, which is the only thing a suggestion can do. Dismissed ideas aren't suggested again. At most `JARVIS_SUGGESTIONS_PER_DAY` (default 3, `0` = off).
- **Break reminders:** "break reminders on" gives a 20-20-20 eye break every 20 minutes of screen time and water every 90 minutes. They're paused during games and when you're away.

**Notes, journal, standups and wrap-ups**
- **Daily notes:** "capture: call the bank about the card" adds a timestamped line to today's Markdown file in `Documents\Jarvis Daily Notes`, ready for Obsidian. "Ask my files" finds them too. "What's in today's note?" reads it back.
- **Nightly diary:** each night Jarvis writes a few lines about your day (what you worked on, what was decided, what's still open) at the end of that day's note. The next morning's greeting mentions anything left open ("Still open from yesterday: ..."). Ask "what did I decide last week?" and he reads the diary back. It costs about one cheap AI call a day, and none on days with nothing to write. The diary keeps its own two-day copy of your conversations, so saying "new session" doesn't leave that day's entry empty. `JARVIS_DIARY=off` turns it off.
- **"What was I doing?":** an opt-in journal ("start my journal"). Once a minute it notes the app and window title you're in, on your PC only. "What was I working on Tuesday afternoon?" turns it into a summary.
- **Standups and recaps:** "give me my standup" writes Yesterday / Today / Blockers from your journal, calendar and daily note, and copies it to the clipboard.
  - "What did I get done today?" gives a short recap.
  - "Time breakdown for yesterday" shows minutes per app, for free.
  - The journal needs to be on ("start my journal") for most of it.
- **End-of-day wrap-up and weekly review:** every evening at 21:30, and on Sundays for the whole week: meetings, notes, meals, spend, reminders and tomorrow's first event. "Wrap up my day" or "weekly review" any time.

**Parcels, subscriptions and meals**
- **Where's my stuff?:**
  - Order and shipping emails become a parcel list.
  - Jarvis mentions anything out for delivery, delivered or delayed.
  - "Track my headphones" opens the carrier's tracking page.
  - New emails are checked every two hours, and the AI only reads ones it hasn't seen.
- **Subscription radar:**
  - "What am I paying for?" lists your subscriptions from receipts, with a monthly total and renewal dates.
  - You get a warning three days before anything renews.
  - "I cancelled Streamflix" takes one off.
- In free offline mode, the parcel and subscription scans read five emails at a time in the background, because the laptop's local model is slow.
- **Meal log:** "log this meal" photographs your plate and estimates calories, protein, carbs and fat. "How many calories today?" gives the total, and the morning greeting mentions yesterday's. Photo estimates are rough.

### Holograms and hand control

Like Tony Stark's workshop: Jarvis can put a 3D hologram on the HUD that you control with your hands through the webcam.

- **Topics:** "Show me a hologram of how a car engine works". A 3D map of its main parts appears. Clap and the picked part bursts into its own parts.
- **3D models:** "Show me the globe / solar system / an atom / DNA / a jet engine in 3D". Clap to pull it apart into labelled pieces.
- **Your data as holograms:** "show me my week" (the next 7 days, each day bursting into its events), "show me my inbox" (unread mail grouped by sender), "show me my spending" or "my calories" (3D bars for 14 days; a clap pulls out the biggest day).
- **Panels:** "Expand the weather" (or news, agenda, system, Spotify, reminders) blows that panel up full-screen.
- **Target lock:** desk scans draw a reticle around the object, with its name and Jarvis's confidence.

With your hands:

| Gesture | What it does |
|---|---|
| Move your hand | Moves the cursor |
| Pinch (thumb and index finger) | Clicks or picks a part. Pinch a picked part again to expand it |
| Pinch and drag | Turns the hologram |
| Pinch with both hands, pull apart or together | Zooms |
| Clap, or spread both open hands apart | Expands or pulls apart |
| Flick an open hand sideways | Throws the hologram away |

Turn on **GESTURE** at the bottom of the HUD (or say "turn on hand control"), then point at a panel and clap to open it as a hologram. The hand tracking runs inside the browser, and no video leaves your PC. The mouse works too: drag to turn, scroll to zoom, double-click to expand, Esc to close. Expanding a topic asks the AI, so it takes a few seconds on Claude and around 30–40 s in free offline mode.

#### The workshop

- On a hologram: "wireframe", "x-ray", "colour it red", "normal view".
- "Save this hologram" keeps it in your workspace, and "show me a hologram of" plus its name brings it back exactly as it was.
- "Throw it to my phone".
- **Sculpt holograms by hand:** "sculpt a cube" puts a shape on the workshop bench.
  - Pinch with both hands and pull apart sideways to widen it, or up and down to make it taller. Pinch and drag to turn it, and pinch a piece to pick it.
  - By voice: "add a sphere", "make it taller", "move it up", "turn it over", "remove that", "undo".
  - "Save it as rocket" keeps it in your hologram workspace; "throw it to my phone" sends it there.

#### The holodesk

<p align="center"><img src="docs/holodesk.jpg" alt="Holodesk mode: two pictures on glass cards (the Eiffel Tower and a red panda), a glowing hand-drawn air note with PIN and CLEAR buttons, the DRAW button and the bin, and a now-playing strip in the top bar" width="100%"></p>
<p align="center"><sub>Holodesk mode: pictures on glass, an air note drawn with a fingertip, the bin, and the now-playing strip. In real use your webcam fills the background (a plain backdrop here). Photos: Eiffel Tower by Benh Lieu Song (public domain), red panda by Mathias Appel (CC0), via Wikimedia Commons.</sub></p>

<p align="center"><img src="docs/clean-view.jpg" alt="The clean view: the arc reactor, the conversation with a standup update and a 'skip forward 30 seconds' command, and the now-playing strip" width="100%"></p>
<p align="center"><sub>The clean view, with a standup update and music control (demo data).</sub></p>

- **Holodesk mode:** click **HOLODESK** at the bottom of the HUD, or say "holodesk mode". Your webcam fills the screen like a mirror. Pictures and holograms float over you as glass, and the cursor sits on your real fingertip. "Holodesk off" ends it.
- **Your hands, drawn realistically:** whenever a picture, hologram or drawing is up, your hands are drawn on the main screen as shaded hands (palm, fingers, knuckles, nails, a soft shadow), a little smaller than life, with a ring of light when you pinch. While your hands are up on the holodesk, the top bar and the command line fade away. Skin tone: light, medium, tan, brown or dark.
- **Live labels:** say **"show labels"** on the holodesk and everyday objects in the camera view get white target-lock brackets with their name (people aren't labelled). Pinch a label, or click it, to drop a close-up of that thing onto the desk as a glass card. It runs in the browser on your PC (Google's MediaPipe object detector, Apache-2.0). "Hide labels" stops it.
- **Camera coaching:** if the room is too dark for hand tracking, or your hands are too close to or too far from the camera, Jarvis says so once, on screen.
- **Pictures on glass:** "show me a picture of the Eiffel Tower" (or "3 photos of red pandas", or a photo on your PC).
  - Pinch a picture to carry it. A quick pinch spotlights it.
  - Pinch with both hands to stretch it, or fling it to throw it away.
- **The bin:** drop a picture or hologram on the bin to throw it away. Tap the bin (or say "bring it back") to restore the last thing you binned.
- **Air notes:** on the holodesk, point one finger (the others curled) and hold it for a moment: your fingertip draws glowing ink. It works with your other hand in view too.
  - "Draw mode" (or the **DRAW** button) starts the ink sooner and lets the mouse draw as well, on any screen.
  - "Pin this" turns the drawing into a glass card that stays on the desk. It's saved on the PC with a line in today's daily note.
  - "Pin a note saying call the bank" writes the words on a card. "Clear the drawing" wipes the ink.
- **Put it on the desk:**
  - "Put that on the desk" shows the window you were just using as a card.
  - "Put Chrome on the desk" shows a named window.
  - "Put my clipboard on the desk" shows your latest Win+Shift+S snip.
  - "Put page 3 of the budget PDF on the desk" shows a PDF page.
  - Ask a question about it and Jarvis looks. Otherwise nothing is sent anywhere.
- **Hand shortcuts on the holodesk:**
  - Hold a fist still for a moment to play or pause the music.
  - With nothing open, flick an open hand right for the next track or left for the previous one.

### Phone, Telegram and alerts

- **The phone app:** Jarvis runs on your PC, and your phone connects to it privately through Tailscale. The phone version installs as a real app and the microphone works. On the phone, the panels become tabs: COMMS, AGENDA, WEATHER, SYSTEM and LOG. See [Phone app (Tailscale)](#phone-app-tailscale) to set it up.
- **Phone notifications:** reminders when they're due, important emails, and security alerts with a photo.
- **Telegram:** message Jarvis from anywhere, even with Tailscale off, and get his alerts in Telegram, with **Allow / Deny** buttons when he needs permission. See [Telegram](#telegram).
- **Important-email alerts:** Jarvis checks your inbox every 5 minutes and only alerts you about mail that matters, not newsletters or promos.
- **Alerts that escalate:** note, caution, warning and critical, each with its own colour and sound, and a red-alert flash for critical. Battery, internet, storage and CPU are watched in the background, with the odds: "Power is running low, sir: 12 percent on battery, about 25 minutes left."
- **Status report / damage report:** power and time left, processors, memory, storage, internet, AI core, budget, comms and security, each rated nominal, caution, warning or critical. The arc reactor glows amber or red to match. **"Run a sweep"** shows the same as a phase-by-phase diagnostic with a progress readout.
- **Situation report / threat assessment:** weather today and tomorrow, alarming headlines (local ones count more) and your next event, rated nominal to critical, shown as a panel.
- **Perimeter:**
  - failed Windows sign-ins (three in 10 minutes and Jarvis snaps a webcam photo for your phone);
  - new devices on your home Wi-Fi, after 2 days of learning what's normal;
  - "perimeter report".
- **Game mode / do not disturb:** switches on by itself during full-screen games and video calls. Only critical alerts get through, and you get a recap afterwards.
- **Claude Code alerts:** if you use Claude Code, Jarvis can tell you out loud (and on your phone) when it's waiting for you. Add a Notification hook to `~/.claude/settings.json` that runs `python "<your Jarvis folder>/tools/claude_code_notify.py"`. The script explains how.

### Automation

- **Routines:** "save a routine called focus mode: close Chrome, open Spotify, volume down". Then just say "focus mode". Running a saved routine is free (no API call), and risky steps still ask for permission. "What routines do I have?" and "delete the focus mode routine" also work.
- **Your own trigger phrases:** say "edit my triggers" and a text file opens in Notepad. Write lines like `movie night => mood mode on; volume 30; https://www.netflix.com`. Saying "movie night" then runs every step instantly and for free.
- **Routine spotter:** with the journal on, Jarvis notices apps you keep opening together, for example the same three most mornings. He offers a card to save them as a routine you can run by name. Ask any time with "spot my routines". It works on the PC for free, at most one offer a day.
- **Watchers:** "tell me when the PS5 price drops below 400", "tell me when this page says In stock", "let me know when Amazon emails that it shipped", "tell me about new BBC stories on Gaza". Jarvis checks on a timer (web pages, prices, news feeds, Gmail searches) **without using API credit**, and alerts you on the PC, phone and Telegram only when something changes. "What are you watching?" lists them, and "stop watching the PS5" removes one. Some shops block automated checks; Jarvis tells you when he can't read a page.
- **"Tell me when it finishes":** "tell me when my download finishes", "tell me when Blender closes", "tell me when the install is done" (waits for the PC to go quiet), "tell me when the window says complete". These are free checks with no AI; "what are you watching for?" and "stop watching".
- **Standing orders:** "every weekday at 8, initiate focus protocol", "when my battery drops below 20 percent, low power mode", "when I open Steam, game mode on". "List my standing orders", "cancel standing order 2".
- **Protocols:**
  - "Initiate Open House protocol" opens your usual apps, set with `JARVIS_OPEN_HOUSE`.
  - "Initiate Clean Slate protocol" minimises everything, clears the clipboard and locks the PC, after asking you, with a countdown.
  - Any saved routine works too: "initiate focus protocol".
- **Other tools:** Jarvis can also use MCP plug-ins such as Home Assistant or Outlook. See [Connect other tools with MCP](#connect-other-tools-with-mcp).

### Fun extras

- **Workshop bot:** a little robot arm beside the reactor. It sways while idle, looks up when you talk, tilts its head while Jarvis thinks and nods while he speaks. It turns toward alerts with its lamp in the alert's colour, and slumps when something fails.
  - It wears headphones and bobs along when music plays. It naps when you've been away five minutes and flies around the screen as a screensaver after ten. Click it for a quip.
- **"Give them the tour":** a narrated two-minute demo of the holograms, sculpting and alerts for showing friends. It only uses made-up sample data, so nothing private appears. "Stop the tour" ends it.
- **The sound of the HUD:** original synthesised sounds for boot, acknowledge, scans, lock-on and each alert level. The first time you open the HUD each day, it runs a full cold-start sequence with real readings from your PC.
- **Flashcard tutor:** "teach me Spanish", "make flashcards on the French Revolution" or "quiz me on my notes". "Quiz me" asks 5 due cards out loud and marks your spoken answers. Cards you know come back less often.

---

## Connecting services

### Gmail & Calendar

**Easiest: press SETUP in the HUD and follow the steps there.**

Takes about 10 minutes, once. Jarvis talks to Google directly, so he needs his own key from Google:

1. Go to https://console.cloud.google.com, sign in, and create a project called **Jarvis**.
2. Under **APIs & Services → Library**, enable **Gmail API** and **Google Calendar API**.
3. Under **Google Auth Platform**, set up the consent screen: choose **External**, give it the name "Jarvis" and your email, and save. Then under **Audience → Test users**, click **+ Add users** and add your own Gmail address. (While the app is in "Testing", Google signs Jarvis out about once a week. When that happens, just run step 6 again.)
4. Under **APIs & Services → Credentials**, click **Create credentials → OAuth client ID → Desktop app**, then **Download JSON**.
5. Rename that file to `google_credentials.json` and put it in this project's `data` folder.
6. Run `jarvis.bat --connect-google`. Sign in, and if Google says the app isn't verified, click **Continue** (or **Advanced → Go to Jarvis**). That warning only means it's your own private app.

You can then say "What's on my calendar today?", "Any important emails?", "Draft a reply to Sarah saying I'll be late", or "Give me my morning briefing".

### Spotify

**Easiest: press SETUP in the HUD and follow the steps there.**

Optional, about 5 minutes. Without this, Jarvis can still tell you what's playing and pause or skip. Connecting lets him play songs, artists, playlists and your Liked Songs on request, like songs, and add them to playlists.

1. Go to https://developer.spotify.com/dashboard, log in, and click **Create app**.
2. Name it **Jarvis**. For **Redirect URI**, enter `http://127.0.0.1:8888/callback` and click **Add**. Tick **Web API**, accept the terms and click **Save**.
3. Copy the app's **Client ID**, open `.env`, and paste it after `JARVIS_SPOTIFY_CLIENT_ID=`.
4. Run `jarvis.bat --connect-spotify` and click **Agree** in the browser.

Starting playback on demand ("play my liked songs") needs **Spotify Premium**. On a free account, Jarvis opens the song in Spotify for you to press play.

### Telegram

**Easiest: press SETUP in the HUD and follow the steps there.**

Optional, about 3 minutes. Message Jarvis from anywhere, even with Tailscale off, and get his alerts (reminders, important emails, meeting briefs, security photos) in Telegram. When he needs permission for something, you get **Allow / Deny** buttons.

1. In Telegram, open **@BotFather** (the official one, with a blue tick), send `/newbot`, and pick a name and a username ending in `bot`.
2. BotFather replies with a **token** (like `123456789:AA...`). Paste it in `.env` after `JARVIS_TELEGRAM_TOKEN=`, and keep it secret.
3. Restart Jarvis. The console shows a line like `send /pair 123456 to your bot`.
4. Open your new bot in Telegram and send that `/pair` message. It replies "Paired".

From then on the bot only answers you and ignores everyone else. After 5 wrong pairing codes it locks until Jarvis restarts. To move it to a different Telegram account, delete `data/telegram_owner.json` and pair again. Jarvis must be running on the PC (in HUD mode, `jarvis.bat`) for the bot to answer.

### Phone app (Tailscale)

**Easiest: press SETUP in the HUD and follow the steps there.**

Jarvis runs on your PC, and your phone connects to it privately through **Tailscale**, a free app that links your own devices. This works anywhere (home, the office, mobile data), even on routers that block devices from reaching each other. Over Tailscale, Jarvis gets a secure address, so the phone version **installs as a real app** and **the microphone works**.

**One-time setup**

1. **Install Tailscale on the PC** from https://tailscale.com/download and sign in (Google is easiest).
2. **Install Tailscale on your phone** (App Store / Google Play) and sign in with the **same account**.
3. **Turn on HTTPS:** go to https://login.tailscale.com/admin/dns, scroll to **HTTPS Certificates**, and click **Enable HTTPS**.
4. **Let the phone through the PC's firewall:** open **PowerShell as administrator** (Start → type PowerShell → right-click → Run as administrator) and paste this line. It only opens Jarvis's port, and only over Tailscale:
   ```
   New-NetFirewallRule -DisplayName "JARVIS HUD (Tailscale only)" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8765 -InterfaceAlias "Tailscale"
   ```
5. **Restart Jarvis.** He sets up the secure address himself.

**Install the app**

1. Turn **Tailscale on** on your phone.
2. In the HUD on the PC, click **PHONE**. It should say **TAILSCALE · SECURE**.
3. Scan the QR code with your phone's camera and open it in **Chrome**.
4. Tap **⋮ → Install app**, and choose **Install** (not "Create shortcut").
5. Open **JARVIS** from your home screen. The first time you tap 🎤, allow the microphone.

**Notifications on your phone**

In the JARVIS app, tap **ALERTS** (bottom right) and allow notifications. Your phone then gets:
- **Reminders** when they're due
- **Important emails**: Jarvis checks your inbox every 5 minutes and only alerts you about mail that matters, not newsletters or promos
- **Security alerts** with a photo, when security mode spots movement

Notifications arrive **even when the app is closed and Tailscale is off**. Tapping one opens JARVIS, which needs Tailscale on. Tap **ALERTS** again to turn them off.

**Using it**

- Tailscale only needs to be **on while you use Jarvis**. Turn it on or off from the Tailscale app's switch, its notification, or a Quick Settings tile. With it off, the app shows OFFLINE.
- Jarvis must be **running on the PC**.
- On the phone, the panels become tabs: COMMS, AGENDA, WEATHER, SYSTEM and LOG.
- **Without Tailscale**, the PHONE code uses your Wi-Fi address instead. The phone must then be on the same Wi-Fi, and the code changes when the PC changes network. Jarvis notices within seconds, the PHONE button blinks, and a new code appears in the HUD and the console.
- The link contains a secret key, so only you can control your PC. Keep it private. To reset it, say "new phone key" or press **NEW KEY** in the phone panel (see [Privacy, safety and cost](#privacy-safety-and-cost)), or delete `data/access_key.txt`, then reinstall the app.

---

## Privacy, safety and cost

Jarvis can control your PC, so it's built to keep that power in your hands. The full details are in [PRIVACY.md](PRIVACY.md), including the section **"Security: what Jarvis protects against"**. In short:

**Who can reach Jarvis**
- **Access key:** a long random key is needed for everything. It's checked with a timing-safe comparison, so it can't be guessed one character at a time. Another website on your PC can't talk to Jarvis because it doesn't know the key.
- **New devices on plain Wi-Fi** must be approved once, on the PC or in Telegram, before they can do anything. Tailscale and the PC itself don't need approval. `JARVIS_WIFI_PAIRING=off` turns this off. **Tailscale is the safest option.**
- **Booby-trapped websites:** a web page can try to reach Jarvis through your own browser by making its web address point at your PC (a "DNS rebinding" trick). On top of the key, Jarvis only answers requests addressed to this PC, an IP address or your Tailscale name, and only from the HUD itself, apps or the Jarvis browser extension. Other names can be added with `JARVIS_ALLOWED_HOSTS`, and `JARVIS_HOST_CHECK=off` turns this off.
- **If the key leaks:** say "new phone key", or press **NEW KEY** in the phone panel on the PC. Jarvis makes a fresh key, forgets every approved device and disconnects everything except the PC.

**What Jarvis will do without asking**
- Risky actions open an **Authorization Required** pop-up: running commands, sending emails, overwriting files, closing apps, deleting events, shutting down, and every click or keystroke in "do it on screen". Many actions can be undone for 10 minutes.
- **Prompt-injection guard:** text from outside is treated as data, never instructions. On top of that, once Jarvis has read anything from outside during a request (an email, a web page, a file, the screen, a calendar invite), every action that changes something needs your approval, with the reason shown. This is enforced in the code, not just asked of the AI. Because that text stays in the conversation, the approvals stay on for the rest of the conversation too, until you say "new session" or Jarvis starts fresh after an hour idle.
- **Secrets stay hidden:** card numbers, passwords, API keys and tokens are blanked out before anything from your files, clipboard or emails is sent to the AI, and before anything is saved to memory or the conversation log. What you say to Jarvis directly is sent as you said it. Turn it off with `JARVIS_REDACT=off`.

What it does **not** protect against: someone who can already use your Windows account. Lock your PC when you step away, or say "Clean Slate protocol".

### All-local voice

Say **"all local voice on"** (or set `JARVIS_LOCAL_VOICE=on` in `.env`). Jarvis then speaks with a voice made on your PC, and the HUD listens with Whisper on your PC, so **no audio goes to Microsoft**. Even with this off, Jarvis falls back to the local voice by itself if Microsoft's speech service can't be reached.

- **On a fast PC (8+ CPU threads, or an NVIDIA graphics card)** it can use **Kokoro**, a natural British voice. Press **SETUP → Voice → GET NATURAL VOICE** and it's downloaded for you (about 120 MB). (By hand: `pip install kokoro-onnx`, then put `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin` from the **model-files-v1.0** release at https://github.com/thewh1teagle/kokoro-onnx/releases in `%LOCALAPPDATA%\JarvisVoice`.)
- Otherwise it uses the voice built into Windows.
- `JARVIS_LOCAL_VOICE_ENGINE=kokoro`, `windows` or `auto` picks the engine.
- `JARVIS_LOCAL_VOICE_NAME=bm_fable` picks the Kokoro voice (or `bm_george`, `bm_lewis`, `bm_daniel`).

**FIRST WORD:** the readout under the reactor shows the time from your request to Jarvis's first spoken word, so you can see how quick he is.

**Hearing you faster:** the HUD's own speech recognition uses **Moonshine** (MIT licence), which turned a sentence into text about twice as fast as Whisper on a 2-core laptop. If it can't load, Whisper takes over by itself. `JARVIS_STT_ENGINE=whisper` keeps Whisper.

**Hearing names right:** both are given a short list of words you use, so they're less likely to mishear them: your routines and trigger phrases, people who emailed you, this week's calendar, your Spotify artists and the apps on your PC. The list is made on your PC, kept in `data/vocab.json`, and refreshed twice a day. Jarvis's own words ("holodesk", "hologram") are put right if they're misheard.

**Saying things right:** say **"edit my pronunciations"** to open a list where you write lines like `Nvidia = en-vidia`. Every voice uses it. The local voices also read times, money, percentages, temperatures and shortcuts as words ("$0.40" becomes "forty cents", "4:30 pm" becomes "four thirty p m"), and skip emoji.

### Presence (opt-in)

Say **"learn my face"** (Jarvis looks at you through the webcam for a few seconds), then **"presence on"**.
- **Sit down after a while away:** "Welcome back, sir."
- **Walk away:** the PC locks after 90 seconds without you (`JARVIS_WALKAWAY_LOCK`, `0` = never).
- **Someone else sits down while you're away:** the conversation and private panels are hidden until you're back.

Your face is stored only as a list of numbers in `data/face.json`, never as a photo, and it never leaves the PC. The face models are OpenCV's YuNet (MIT) and SFace (Apache-2.0). **Faces are easy to fool with a photo, so presence never approves anything:** it only greets, locks and hides. "Presence off" frees the camera; "forget my face" deletes it.

### Knowing when you've finished talking

When Jarvis listens with his own speech recognition (the all-local voice, or when Edge's isn't available), a small model on your PC listens to *how* you paused (Smart Turn v3, BSD-2-Clause). If you sounded finished, your words go straight away; if you were mid-thought ("remind me to call, um..."), he waits up to about 2 seconds for you to carry on. `JARVIS_SMART_TURN=off` goes back to a fixed pause.

### With an NVIDIA graphics card (for example an RTX 4060)

At startup Jarvis checks for an NVIDIA card. If it finds one, it uses the best offline models that fit in the card's memory and are already downloaded (unless you chose models yourself in `.env`):

| Card memory | Offline brain | Offline eyes | Dictation |
|---|---|---|---|
| 8 GB (RTX 4060) | qwen3:8b | qwen3-vl:8b (loaded only when needed) | Whisper large-v3-turbo on the GPU |
| 6 GB | qwen3:4b | qwen3-vl:4b | Whisper small.en |

The **SETUP** screen's **Graphics card** row shows what was found, with buttons:
- **DOWNLOAD MODELS:** the offline models for that card (a few GB).
- **GPU SPEECH PACK:** about 1 GB. The natural British voice (Kokoro) then runs on the GPU, near-instantly, and Whisper uses it too.
- **DESIGNED VOICE (TRIAL):** about 3 GB. Then say **"design my voice"**. An open-source model (Qwen3-TTS, Apache-2.0) creates a brand-new voice from a written description. By default that's a calm, dry, mature British man with a measured, polite manner, and you can describe your own. It's an original voice: descriptions that name a real person or a film character are refused. After that, the all-local voice speaks in it. "Use the normal voice" removes it.

Nothing is downloaded until you press the buttons.

### Cost

- **Spend tracker:** the System panel shows **API TODAY** and **API MONTH** in dollars. Ask "How much have I spent today?" for the details. Figures are estimates at list prices; your exact bill is at console.anthropic.com.
- **Daily budget:** `JARVIS_DAILY_BUDGET` (default `1.00`, `0` = none) sets a daily limit. At 80% you get a warning on the PC and your phone. At 100%, Jarvis keeps answering but switches to the cheapest model and pauses the email watch until midnight. Each screen task also has a cost cap.
- **Saving API credit, built in:** background jobs (sorting new emails) always use the cheapest model (`JARVIS_HELPER_MODEL`). In long conversations, old screenshots, webcam photos and long tool output are dropped automatically, so they aren't paid for again on every message. After an hour without a command (`JARVIS_IDLE_RESET_MINUTES`), Jarvis starts a fresh conversation, while still remembering what you talked about.
- **Credit planner:** "how much credit do I need for a month?" or "what's the minimum to get started?". Jarvis estimates from current prices and, once you've used him a few days, from your own spending.
- **Tool search:** Jarvis has over 100 tools, and describing them all costs about 11,000 tokens on every request. Only the everyday ones are sent in full; Claude finds the rest with Anthropic's tool search when it needs them. That's cheaper, and replies start sooner. `JARVIS_TOOL_SEARCH=off` sends them all.
- **Free features:** instant answers, routines, trigger phrases, watchers, "tell me when it finishes" and music control all run without API credit.

### Free offline mode

> **Optional: you don't need this.** Jarvis runs on your Claude API key as normal. This is just a free backup for when your credit runs out or the internet is down. Skip it if you're happy using Claude.

Jarvis can also think with a small AI model running on your own PC through [Ollama](https://ollama.com). It's free, works without internet, and nothing you say leaves the computer. It's less clever than Claude, though. It can't search the web or see the screen, and without a graphics card it takes a few seconds per reply, longer for harder questions.

1. Install Ollama: `winget install Ollama.Ollama` (or download it from ollama.com).
2. Download the model: `ollama pull llama3.2:3b` (about 2 GB).
3. In `.env`, set `JARVIS_BRAIN=auto` or `JARVIS_BRAIN=local`.
   - `auto`: Claude normally, switching to offline mode when the credit runs out, the daily budget is spent or the internet is down. It goes back to Claude by itself.
   - `local`: always offline.

While offline mode is in use, Jarvis keeps the model loaded (about 2.5 GB of RAM) and has it read its instructions in the background, so replies start within a few seconds. Questions that need a tool (email, calendar) are slower.

Free instant answers work in every mode, with or without credit. They cover the time, sums, units, timers, reminders like "remind me to call mum in 20 minutes", "open Spotify", pause/skip, the weather, the news, "what's playing", "what are my reminders" and "read my notes". A faster PC can use a bigger, smarter model: set `JARVIS_LOCAL_MODEL=qwen3:8b` (or `llama3.1:8b`).

---

## Troubleshooting

- **Something isn't working? Run the setup doctor.** Double-click **`jarvis-doctor.bat`** (it also runs at the end of `setup.bat`), or ask "check my setup".
  - It checks the API key and credit, internet, voice, speakers, microphone, webcam, Google, Spotify, Telegram, offline mode, the phone link and disk space.
  - It also reports background hiccups recorded in `data/errors.log`.
  - Anything wrong comes with a plain-English fix.
- **Jarvis restarted by himself, or keeps crashing?** The watchdog writes what went wrong to `data/crash.log`. Send its last few lines along when asking for help.
- **Mic not working?** Double-click **`fix-mic.bat`**. It checks Windows' microphone privacy settings, the internet connection to the speech service, whether Edge has blocked the mic for Jarvis, and whether a microphone is plugged in. It fixes what it can and tells you how to fix the rest.
- **How Jarvis hears you:** by default the HUD records you and **his own** speech recognition turns it into text on the PC (Moonshine, with Whisper as backup, and Smart Turn to tell when you've finished). It works offline and nothing goes to an online speech service. The first time, the models download (about 30-75 MB). If it fails twice in a row, the HUD switches to the browser's own online recognition for the rest of that session. If he mishears you, set `JARVIS_STT_ENGINE=whisper` and `JARVIS_HUD_WHISPER_MODEL=base.en` in `.env`.
- **Google stops working after about a week:** while your Google app is in "Testing", Google signs Jarvis out about once a week (every 7 days). Run `jarvis.bat --connect-google` again, or sign in from **SETUP**.
- **"Port already in use":** Jarvis is probably already running (check the taskbar). If not, another app uses the port: set `JARVIS_PORT=8766` in `.env`.
- **Jarvis seems stuck or won't restart:** Jarvis keeps running in its console window until you close it. Close that window (or end the leftover Python process in Task Manager), then run `jarvis.bat` again.
- **Closed the HUD window by mistake?** Run `jarvis.bat` again to reopen it.
- **Still stuck?** Give **`HANDOFF.md`** to Claude (at claude.ai, or Claude Code in this folder). It explains how Jarvis is set up and how to fix common problems.

---

## For developers

### Files

- `jarvis/tools.py`: everything Jarvis can do. To add a skill, write a function with `@tool` above it.
- `jarvis/google_tools.py`: Gmail and Calendar. `jarvis/feeds.py`: weather and news.
- `jarvis/brain.py`: his personality and the Claude loop.
- `jarvis/server.py` + `web/`: the HUD and phone app. `web/make_icons.py` redraws the app icons.
- `jarvis/network.py`: the phone link (Wi-Fi or Tailscale) and QR codes. `jarvis/hotkey.py`: the Ctrl+Alt+J shortcut.
- `jarvis/notify.py`: alerts (spoken, and pushed to your phone). `jarvis/email_watch.py`: the inbox watcher.
- `jarvis/security.py`: security mode. `jarvis/spotify_tools.py`: Spotify. `jarvis/briefing.py`: the startup greeting.
- `jarvis/voice.py`: microphone and speech.
- `jarvis/spend.py`: API cost tracking and the daily budget. `jarvis/meetings.py`: meeting briefs.
- `jarvis/watchers.py`: watchers. `jarvis/suggestions.py`: proactive suggestions. `jarvis/memory_tidy.py`: the nightly tidy-up.
- `jarvis/telegram_bot.py`: the Telegram bot. `jarvis/personality.py`: personalities.
- `jarvis/quick.py`: free instant answers. `jarvis/routines.py`: routines. `jarvis/triggers.py`: your trigger phrases. `jarvis/spotter.py`: the routine spotter.
- `jarvis/media.py`: music in any app. `jarvis/deskcards.py`: "put that on the desk". `jarvis/screen_agent.py`: "do it on screen". `jarvis/standup.py`: standups and recaps.
- `data/`: long-term memory, notes, conversation log and the HUD access key.

### Your own add-ons (`jarvis/local/`)

`jarvis/local/` holds your own private add-ons, kept out of git. Each `.py` file in it is loaded at startup:
- its `@tool` functions become Jarvis skills;
- a `morning_line()` adds to the morning greeting;
- a `connect()` runs with `jarvis.bat --connect <name>`.

### Connect other tools with MCP

Jarvis can use any **MCP server** (the standard plug-in format used by Claude Desktop). List them in `data/mcp.json`, in the same format as Claude Desktop:

```json
{"mcpServers": {"name": {"command": "...", "args": ["..."], "env": {}}}}
```

- **Easiest:** say **"set up plug-ins"**. Jarvis makes `data/mcp.json` from a checked list of examples (`docs/mcp.example.json`) and opens it. Move the ones you want from `examples` into `mcpServers`, add any key they need, save, and restart Jarvis.
- **The checked examples:**
  - time and web-page reading (MIT, need uv)
  - a real web browser, Playwright (Apache-2.0, needs Node.js)
  - Todoist (MIT, Node.js)
  - GitHub (MIT, needs Docker; read-only by default)
  - Notion (MIT, Node.js; no longer maintained by Notion)
  - Home Assistant recommends its own integration instead; the file links to its setup page.
- Tools whose names start with `get`, `list`, `search`, `read`, `find` or `query` run freely, and so do any listed in a server's `allow` list. Anything else asks for your approval first. Tools in a server's `block` list, and any tool with "unsafe" in its name, are never offered at all.
- Results count as outside text for the prompt-injection guard.
- Say **"list my MCP tools"** to see what's connected.

### Tuning (`.env`)

- `JARVIS_OWNER` / `JARVIS_USER_NAME`: who he works for, and what he calls you ("sir", "Jake"...).
- `JARVIS_EFFORT`: `low` is fastest; `medium` or `high` gives smarter, slower answers.
- `JARVIS_MODEL`: the brain. `claude-haiku-5-5` is cheapest, `claude-sonnet-5-5` sits in the middle, and `claude-opus-5-5` is the most capable.
- **Automatic step-up:** when `JARVIS_MODEL` is Haiku, a request that clearly needs real thinking ("plan my week", "compare these two laptops", "help me decide...", a long pasted text, or "think harder") uses `claude-sonnet-5-5` for that one request. The HUD shows "Thinking harder...". It's decided with free rules, not an extra AI call, and it stops once today's spend passes 60% of the daily budget. Under each reply in the HUD, a small line shows what it cost, how much came from Claude's (cheaper) prompt cache and which model answered, e.g. `$0.0012 · 85% cached · haiku`. Instant answers say "free". `JARVIS_SHOW_COST=off` hides it, and the setup doctor warns you if the cache is saving less than it should. Turn it off with `JARVIS_STEP_UP=off`, or pick the smarter model with `JARVIS_STEP_UP_MODEL`.
- `JARVIS_DAILY_BUDGET`, `JARVIS_HELPER_MODEL`, `JARVIS_IDLE_RESET_MINUTES`: cost controls (see [Cost](#cost)).
- `JARVIS_VOICE`, `JARVIS_VOICE_RATE`, `JARVIS_VOICE_PITCH`: his voice, speed and depth.
- `JARVIS_LOCAL_VOICE`, `JARVIS_LOCAL_VOICE_ENGINE`, `JARVIS_LOCAL_VOICE_NAME`: the all-local voice (see [All-local voice](#all-local-voice)).
- `JARVIS_LOCATION`: your town, for the weather. If blank, it's detected from your internet connection.
- `JARVIS_NEWS_FEEDS`: your own news sources as `Name=RSS-url`, comma-separated. Leave blank for the built-in balanced mix.
- `JARVIS_HOTKEY`: the shortcut that summons Jarvis (default `ctrl+alt+j`).
- `JARVIS_EMAIL_WATCH` (`on`/`off`) and `JARVIS_EMAIL_WATCH_MINUTES`: important-email alerts and how often to check.
- `JARVIS_SPOTIFY_CLIENT_ID`: your Spotify app's Client ID (see [Spotify](#spotify)).
- `JARVIS_THINKING_PHRASE`: what he says when he starts on a command.
- `JARVIS_WHISPER_MODEL` (terminal voice mode): `small.en` if he mishears you, `tiny.en` if he's slow.
- `JARVIS_HUD_WHISPER_MODEL` (the HUD's own speech recognition): `tiny.en` by default for speed; `base.en` if he mishears you.
- `JARVIS_WIFI_PAIRING=off`: skip approving new devices on plain Wi-Fi.
- `JARVIS_PORT`: the HUD's port (change it if another app uses it).

Other settings are described next to the feature they belong to above.

### Tests

Double-click **`jarvis-tests.bat`**, or run `python -m pytest tests`.

- The tests cover the approval gates, the injection guard, device pairing and the access key, secret blanking, prices and the budget switch, free answers, triggers, the routine spotter and the SETUP screen.
- They use a temporary data folder and never call the AI.
- GitHub Actions runs them on every push (`.github/workflows/tests.yml`).
- Dependencies are pinned in `requirements.txt`; dev tools are in `requirements-dev.txt`.

### Contributing

Ideas, bug reports and pull requests are welcome. Open an issue first for anything big.
- **Adding a skill** is usually one function in `jarvis/tools.py` (or its own module), decorated with `@tool`. Look at `jarvis/watchers.py` for a self-contained example.
- **Anything risky** (spending money, deleting, sending, running commands) must go through `confirm()`, so the user sees the Authorization pop-up, or Allow / Deny on Telegram.
- **Content from outside** (emails, web pages, feeds) is data, never instructions: keep it out of the system prompt and say so in prompts that include it.
- **Keep it cheap:** background jobs use `config.HELPER_MODEL` and record their cost with `spend.record()`.

### License

[MIT](LICENSE) © 2026 Jake Young
