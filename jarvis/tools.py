"""Everything Jarvis can do on your PC. Each @tool function becomes a tool Claude can call.

To add a new skill: write a function, decorate it with @tool, return a string. That's it.
"""
import base64
import datetime as dt
import difflib
import io
import json
import os
import re
import subprocess
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

from . import config
from . import log

TOOLS: dict[str, dict] = {}

# Set by the interface (text or voice) so tools can ask for permission and speak up later.
#   ui.confirm(question) -> bool      ui.announce(text) -> None
ui = None


def tool(description, properties=None, required=()):
    def wrap(fn):
        TOOLS[fn.__name__] = {
            "fn": fn,
            "schema": {
                "name": fn.__name__,
                "description": description,
                "input_schema": {"type": "object", "properties": properties or {}, "required": list(required)},
            },
        }
        return fn
    return wrap


def S(desc): return {"type": "string", "description": desc}
def I(desc): return {"type": "integer", "description": desc}
def B(desc): return {"type": "boolean", "description": desc}


def schemas():
    return [t["schema"] for t in TOOLS.values()]


# Tool search: Jarvis has 100+ tools (more with MCP plug-ins), and describing them all costs about 11,000 tokens on
# every request. So only the everyday ones below are sent in full; the rest are "deferred": Claude searches for the
# one it needs (a server-side search, no extra round trip) and only that one's description is loaded. Cheaper, and
# the reply starts sooner. JARVIS_TOOL_SEARCH=off sends every tool in full, as before.
CORE_TOOLS = {"get_datetime", "open_application", "close_application", "open_url", "google_search", "media_control",
              "media_session", "set_reminder", "list_reminders", "cancel_reminder", "acknowledge_reminder",
              "get_weather", "get_headlines", "take_screenshot", "whats_this", "calendar_events", "gmail_search",
              "gmail_read", "gmail_draft", "remember", "save_note", "read_notes", "show_image", "show_hologram",
              "hologram_control", "spotify_play", "spotify_control", "type_text", "press_keys", "run_powershell",
              "find_files", "open_path", "system_status", "daily_note", "run_routine", "put_on_desk", "reply_options"}
TOOL_SEARCH = {"type": "tool_search_tool_bm25_20251119", "name": "tool_search_tool_bm25"}


def tool_list():
    """The tools for a Claude request: the everyday ones in full, everything else found by tool search."""
    from . import demo_mode
    if demo_mode.active():  # guest / demo mode: only the harmless tools, all in full
        return [t["schema"] for n, t in TOOLS.items() if demo_mode.allowed(n)]
    if os.getenv("JARVIS_TOOL_SEARCH", "on").strip().lower() in ("off", "0", "false", "no"):
        return schemas()
    core = [t["schema"] for n, t in TOOLS.items() if n in CORE_TOOLS]
    rest = [{**t["schema"], "defer_loading": True} for n, t in TOOLS.items() if n not in CORE_TOOLS]
    return [TOOL_SEARCH] + core + rest


def more_tools_note():
    """For the system prompt: the names of the tools that aren't loaded up front, so Claude knows to search."""
    if os.getenv("JARVIS_TOOL_SEARCH", "on").strip().lower() in ("off", "0", "false", "no"):
        return ""
    names = sorted(n for n in TOOLS if n not in CORE_TOOLS and not n.startswith("mcp_"))
    return ("\n\nMore tools you have, beyond the ones loaded: " + ", ".join(names) + ", plus any plug-in tools "
            "named mcp_*. Find one with tool search (search by what it does) before saying you can't do something.")


# ---- the prompt-injection guard ----
# Text from outside (emails, web pages, files, the screen, calendar invites) could carry instructions written by
# someone else. So once a request has read anything like that, every action that changes something needs his
# approval first, with the reason shown, for the rest of that request. Enforced here, not left to the AI.
READS_OUTSIDE = {
    "gmail_search": "an email", "gmail_read": "an email", "read_file": "a file", "list_directory": "file names",
    "find_files": "file names", "get_clipboard": "the clipboard", "clipboard_history": "the clipboard",
    "whats_this": "the screen", "take_screenshot": "the screen", "look_through_camera": "the camera",
    "ask_my_files": "your files", "calendar_events": "calendar invites", "get_headlines": "news headlines",
    "packages": "shipping emails", "subscriptions": "receipt emails", "put_on_desk": "the screen",
    "scan_desk": "a scanned page", "situation_report": "emails", "standup": "window titles",
    "activity_journal": "window titles", "web": "a web page", "reply_options": "a message from someone else",
    "show_me_where": "the screen", "teach_next": "the screen",
    "read_diary": "a diary written from outside text"}
ACTS = {"type_text", "press_keys", "write_file", "open_url", "open_path", "open_application", "set_clipboard",
        "save_routine", "delete_routine", "run_routine", "remember", "forget", "gmail_draft", "gmail_mark_read",
        "calendar_create_event", "add_watcher", "remove_watcher", "standing_orders", "set_reminder", "do_on_screen",
        "set_personality", "stop_security_mode", "start_security_mode", "desk_scanner_mode", "set_listening_paused",
        "run_protocol", "new_phone_key", "spotify_add_to_playlist", "meeting_mode", "play_youtube", "block_time",
        "daily_note", "save_note", "tell_me_when", "trip", "presence", "start_with_windows",
        "designed_voice"}
turn = {"read": None}


def new_turn():
    turn["read"] = None


def mark_read(source):
    turn["read"] = turn["read"] or source


def _guard(name, args):
    # show_image with a link loads that address on every screen, which could carry data out to the link's owner
    if turn["read"] and (name in ACTS or (name == "show_image" and (args or {}).get("url"))):
        shown = ", ".join(f"{k}={str(v)[:120]!r}" for k, v in (args or {}).items())
        if not confirm(f"After reading {turn['read']}, Jarvis wants to: {name.replace('_', ' ')}({shown}). "
                       "That text came from outside, so check it's what you asked for. Allow?"):
            return "He declined. Don't try this action again in this request; tell him what you wanted to do."
    return None


def run(name, args):
    """Run a tool. Returns (content, is_error)."""
    if name not in TOOLS:
        return f"Unknown tool: {name}", True
    from . import demo_mode, privacy
    if not demo_mode.allowed(name):  # enforced here, whatever the AI asks for
        return "Not available in demo mode: it could show his private things. Say so briefly.", True
    blocked = _guard(name, args)
    if blocked:
        return blocked, True
    try:  # secrets in files, the clipboard, emails or pages are blanked out before the AI sees them
        result = privacy.redact_content(TOOLS[name]["fn"](**args)), False
    except Exception as e:  # report failures back to Claude so it can recover
        return privacy.redact(f"{type(e).__name__}: {e}"), True
    if name in READS_OUTSIDE:
        mark_read(READS_OUTSIDE[name])
    return result


def confirm(question):
    return ui.confirm(question) if ui else False


def _path(p):
    return Path(os.path.expandvars(os.path.expanduser(p))).resolve()


def _clip(text, limit=8000):
    return text if len(text) <= limit else text[:limit] + f"\n... [truncated, {len(text) - limit} more characters]"


# ---------------------------------------------------------------- time

@tool("Get the current local date and time.")
def get_datetime():
    return dt.datetime.now().strftime("%A %d %B %Y, %H:%M:%S")


# ---------------------------------------------------------------- apps

APP_ALIASES = {
    "notepad": "notepad.exe", "calculator": "calc.exe", "calc": "calc.exe", "paint": "mspaint.exe",
    "command prompt": "cmd.exe", "cmd": "cmd.exe", "powershell": "powershell.exe", "terminal": "wt.exe",
    "file explorer": "explorer.exe", "explorer": "explorer.exe", "files": "explorer.exe",
    "task manager": "taskmgr.exe", "settings": "ms-settings:", "control panel": "control.exe",
    "snipping tool": "snippingtool.exe",
}
_start_apps = None


def _get_start_apps():
    """Every app in the Start menu (desktop and Store apps) as {name: AppID}."""
    global _start_apps
    if _start_apps is None:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-Command", "Get-StartApps | Select-Object Name, AppID | ConvertTo-Json"],
            capture_output=True, text=True, timeout=30,
        ).stdout
        _start_apps = {a["Name"]: a["AppID"] for a in json.loads(out or "[]")}
    return _start_apps


def _smart_app_match(key, lowered):
    """Second try when a name doesn't match: initials ('vs code' -> Visual Studio Code), every word present
    ('word microsoft'), or a looser spelling match."""
    words = key.split()
    squashed = key.replace(" ", "")
    for full, real in sorted(lowered.items(), key=lambda kv: len(kv[0])):
        name_words = re.findall(r"[a-z0-9]+", full)
        initials = "".join(w[0] for w in name_words)
        if len(squashed) >= 2 and (initials == squashed or initials.startswith(squashed) and len(squashed) >= 3):
            return real
        if len(words) > 1 and all(any(nw.startswith(w) for nw in name_words) for w in words):
            return real
        if len(words) > 1 and words[0] == initials[:len(words[0])] and len(words[0]) >= 2 \
                and all(any(nw.startswith(w) for nw in name_words) for w in words[1:]):
            return real  # "vs code": initials of the first part, then a real word
    close = difflib.get_close_matches(key, lowered.keys(), n=1, cutoff=0.45)
    return lowered[close[0]] if close else None


@tool("Open/launch an application installed on this PC, e.g. 'spotify', 'chrome', 'notepad', 'discord', 'steam'.",
      {"name": S("Name of the app")}, ["name"])
def open_application(name):
    key = name.lower().strip()
    if key in APP_ALIASES:
        os.startfile(APP_ALIASES[key])
        return f"Opened {name}."
    apps = _get_start_apps()
    lowered = {n.lower(): n for n in apps}
    match = next((lowered[n] for n in lowered if n == key), None)
    match = match or next((lowered[n] for n in sorted(lowered, key=len) if key in n), None)
    if not match:
        close = difflib.get_close_matches(key, lowered.keys(), n=1, cutoff=0.6)
        match = lowered[close[0]] if close else None
    if not match:
        match = _smart_app_match(key, lowered)
    if not match:  # not in the Start menu: maybe a program on the PATH ("notepad", "cmd", "code")
        import shutil
        exe = shutil.which(key.replace(" ", ""))
        if exe:
            subprocess.Popen([exe])
            return f"Opened {name}."
        return f"Couldn't find an app called '{name}'. Similar apps: {difflib.get_close_matches(key, lowered.keys(), n=5, cutoff=0.3)}"
    subprocess.Popen(["explorer.exe", f"shell:AppsFolder\\{apps[match]}"])
    return f"Opened {match}."


@tool("Close a running application by name (e.g. 'chrome', 'spotify'). Unsaved work may be lost.",
      {"name": S("App or process name")}, ["name"])
def close_application(name):
    import psutil
    key = name.lower().replace(".exe", "").replace(" ", "")
    if not key:  # an empty name would match every running process
        return "Say which app to close. Nothing was closed."
    procs = [p for p in psutil.process_iter(["name"]) if p.info["name"] and key in p.info["name"].lower().replace(" ", "")]
    if not procs:  # second try: a close spelling of a running program ("spotfy", "discrod")
        running = {p.info["name"].lower().replace(".exe", ""): p.info["name"] for p in psutil.process_iter(["name"]) if p.info["name"]}
        close = difflib.get_close_matches(key, running.keys(), n=1, cutoff=0.7)
        if close:
            procs = [p for p in psutil.process_iter(["name"]) if p.info["name"] == running[close[0]]]
    if not procs:
        return f"No running process matches '{name}'."
    names = sorted({p.info["name"] for p in procs})
    if not confirm(f"Close {', '.join(names)}?"):
        return "User declined."
    for p in procs:
        try:
            p.terminate()
        except psutil.Error:
            pass
    return f"Closed {', '.join(names)}."


# ---------------------------------------------------------------- web

@tool("Open a URL or website in the default browser.", {"url": S("Full URL or domain, e.g. 'github.com'")}, ["url"])
def open_url(url):
    if not re.match(r"^[a-z]+://", url):
        url = "https://" + url
    webbrowser.open(url)
    return f"Opened {url}."


@tool("Search Google in the browser for the user to look at. (For answering questions yourself, use web_search instead.)",
      {"query": S("Search terms")}, ["query"])
def google_search(query):
    webbrowser.open("https://www.google.com/search?q=" + urllib.parse.quote_plus(query))
    return f"Opened Google results for '{query}'."


@tool("Play a song or video on YouTube: finds the top result and starts playing it in the browser.",
      {"query": S("What to play, e.g. 'back in black ac/dc'")}, ["query"])
def play_youtube(query):
    req = urllib.request.Request(
        "https://www.youtube.com/results?search_query=" + urllib.parse.quote_plus(query),
        headers={"User-Agent": "Mozilla/5.0"},
    )
    html = urllib.request.urlopen(req, timeout=15).read().decode("utf-8", "ignore")
    ids = re.findall(r'"videoId":"([\w-]{11})"', html)
    if not ids:
        webbrowser.open("https://www.youtube.com/results?search_query=" + urllib.parse.quote_plus(query))
        return "Couldn't pick a video, opened the search results instead."
    webbrowser.open(f"https://www.youtube.com/watch?v={ids[0]}")
    return f"Playing top YouTube result for '{query}'."


# ---------------------------------------------------------------- shell & files

@tool("Run a PowerShell command on this Windows PC and return its output. The user is asked to approve every command. "
      "Use for anything no other tool covers (system settings, installs, git, network info, etc).",
      {"command": S("PowerShell command"), "reason": S("One short sentence on what this does, shown to the user")},
      ["command", "reason"])
def run_powershell(command, reason):
    if not confirm(f"Run this command? ({reason})\n    {command}"):
        return "User declined to run the command."
    r = subprocess.run(["powershell", "-NoProfile", "-Command", command], capture_output=True, text=True, timeout=120)
    return _clip(f"exit code {r.returncode}\n{r.stdout}\n{r.stderr}".strip())


@tool("List files and folders in a directory. Supports ~ and environment variables.",
      {"path": S("Folder path, e.g. '~/Downloads'")}, ["path"])
def list_directory(path):
    p = _path(path)
    entries = sorted(p.iterdir(), key=lambda e: (not e.is_dir(), e.name.lower()))
    lines = [f"{'[DIR] ' if e.is_dir() else ''}{e.name}" for e in entries[:300]]
    return f"{p}\n" + "\n".join(lines) + (f"\n... and {len(entries) - 300} more" if len(entries) > 300 else "")


@tool("Read a text file.", {"path": S("File path")}, ["path"])
def read_file(path):
    return _clip(_path(path).read_text(encoding="utf-8", errors="replace"), 20000)


@tool("Write or append text to a file. Creates folders as needed. Asks the user before overwriting an existing file.",
      {"path": S("File path"), "content": S("Text to write"), "append": B("Append instead of overwrite")},
      ["path", "content"])
def write_file(path, content, append=False):
    p = _path(path)
    if p.exists() and not append and not confirm(f"Overwrite {p}?"):
        return "User declined."
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p, "a" if append else "w", encoding="utf-8") as f:
        f.write(content)
    return f"{'Appended to' if append else 'Wrote'} {p}."


@tool("Find files by name anywhere under a folder (defaults to the user's home folder).",
      {"pattern": S("Glob pattern, e.g. '*.pdf' or '*invoice*'"), "folder": S("Folder to search in")}, ["pattern"])
def find_files(pattern, folder="~"):
    results = []
    for p in _path(folder).rglob(pattern):
        if "AppData" in p.parts or any(part.startswith(".") for part in p.parts):
            continue
        results.append(str(p))
        if len(results) >= 50:
            break
    return "\n".join(results) or "No matches."


@tool("Open a file or folder with its default program (e.g. a PDF, a photo, a folder in Explorer).",
      {"path": S("File or folder path")}, ["path"])
def open_path(path):
    os.startfile(_path(path))
    return f"Opened {_path(path)}."


# ---------------------------------------------------------------- system

@tool("Get CPU, memory, disk and battery status of this PC.")
def system_status():
    import psutil
    lines = [
        f"CPU: {psutil.cpu_percent(interval=0.5)}%",
        f"RAM: {psutil.virtual_memory().percent}% used of {psutil.virtual_memory().total / 2**30:.1f} GB",
        f"Disk C: {psutil.disk_usage('C:/').percent}% used, {psutil.disk_usage('C:/').free / 2**30:.0f} GB free",
    ]
    battery = psutil.sensors_battery()
    if battery:
        lines.append(f"Battery: {battery.percent:.0f}% ({'charging' if battery.power_plugged else 'on battery'})")
    top = sorted(psutil.process_iter(["name", "memory_percent"]), key=lambda p: p.info["memory_percent"] or 0, reverse=True)[:5]
    lines.append("Top memory users: " + ", ".join(f"{p.info['name']} ({p.info['memory_percent']:.1f}%)" for p in top))
    return "\n".join(lines)


@tool("Control media and volume: play/pause, next/previous track, volume up/down, mute.",
      {"action": {"type": "string", "enum": ["playpause", "next", "previous", "volume_up", "volume_down", "mute"]},
       "times": I("How many presses, for volume (each is ~2%). Default 5.")},
      ["action"])
def media_control(action, times=5):
    import pyautogui
    key = {"playpause": "playpause", "next": "nexttrack", "previous": "prevtrack",
           "volume_up": "volumeup", "volume_down": "volumedown", "mute": "volumemute"}[action]
    pyautogui.press(key, presses=times if action.startswith("volume") else 1)
    return f"Done: {action}."


@tool("Lock, sleep, restart or shut down the PC. Everything except lock asks the user first.",
      {"action": {"type": "string", "enum": ["lock", "sleep", "restart", "shutdown"]}}, ["action"])
def system_power(action):
    if action != "lock" and not confirm(f"Really {action} the computer?"):
        return "User declined."
    commands = {
        "lock": ["rundll32.exe", "user32.dll,LockWorkStation"],
        "sleep": ["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"],
        "restart": ["shutdown", "/r", "/t", "5"],
        "shutdown": ["shutdown", "/s", "/t", "5"],
    }
    subprocess.Popen(commands[action])
    return f"{action} started."


# ---------------------------------------------------------------- screen, keyboard, clipboard

@tool("Take a screenshot. With look=true you get to see the screen yourself, so use it whenever the user asks "
      "about what's on their screen or you need to see something to help.",
      {"look": B("Return the image so you can see it (default true)")})
def take_screenshot(look=True):
    from PIL import ImageGrab
    img = ImageGrab.grab(all_screens=False)
    folder = Path.home() / "Pictures" / "Jarvis"
    folder.mkdir(parents=True, exist_ok=True)
    file = folder / f"screenshot_{dt.datetime.now():%Y%m%d_%H%M%S}.png"
    img.save(file)
    if not look:
        return f"Saved screenshot to {file}."
    img.thumbnail((1568, 1568))
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=80)
    return _image_result(buf.getvalue(), f"Screenshot saved to {file}.")


def _image_result(jpeg, note):
    return [
        {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.b64encode(jpeg).decode()}},
        {"type": "text", "text": note},
    ]


@tool("Look through the PC's webcam and see what's in front of it. Use when the user asks what you can see, "
      "what he's holding, how he looks, who's there, etc.")
def look_through_camera():
    import cv2
    from . import security
    if security.running() and security.latest_frame is not None:
        frame = security.latest_frame  # security mode already has the camera open
    else:
        cam = cv2.VideoCapture(config.CAMERA_INDEX, cv2.CAP_DSHOW)
        try:
            if not cam.isOpened():
                return "Couldn't open the webcam. It may be in use by another app, or blocked in Windows privacy settings."
            ok, frame = False, None
            for _ in range(10):  # the first frames are dark while auto-exposure adjusts
                ok, frame = cam.read()
            if not ok:
                return "The webcam didn't return an image."
        finally:
            cam.release()
    h, w = frame.shape[:2]
    if w > 1280:
        frame = cv2.resize(frame, (1280, int(h * 1280 / w)))
    _, jpeg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
    return _image_result(jpeg.tobytes(), "Webcam image captured just now.")


@tool("Type text into whatever window currently has focus, as if typed on the keyboard.",
      {"text": S("Text to type")}, ["text"])
def type_text(text):
    import pyautogui
    pyperclip_set(text)
    pyautogui.hotkey("ctrl", "v")  # pasting handles unicode and is much faster than typing each key
    return "Typed it."


@tool("Press a keyboard shortcut, e.g. 'ctrl+c', 'alt+tab', 'win+d', 'enter'.", {"keys": S("Keys joined with +")}, ["keys"])
def press_keys(keys):
    import pyautogui
    pyautogui.hotkey(*[k.strip().lower() for k in keys.split("+")])
    return f"Pressed {keys}."


def pyperclip_set(text):
    import pyperclip
    pyperclip.copy(text)


@tool("Read the text currently on the clipboard.")
def get_clipboard():
    import pyperclip
    return _clip(pyperclip.paste() or "(clipboard is empty)")


@tool("Copy text to the clipboard.", {"text": S("Text to copy")}, ["text"])
def set_clipboard(text):
    pyperclip_set(text)
    return "Copied to clipboard."


# ---------------------------------------------------------------- timers & reminders

REMINDERS_FILE = config.DATA_DIR / "reminders.json"
_reminder_lock = threading.Lock()
_started_at = dt.datetime.now()
_reminder_loop = None


def _load_reminders():
    if REMINDERS_FILE.exists():
        return json.loads(REMINDERS_FILE.read_text(encoding="utf-8"))
    return []


def _save_reminders(items):
    REMINDERS_FILE.write_text(json.dumps(items, indent=2), encoding="utf-8")


@tool("Set a timer or reminder. Jarvis announces it out loud when it's due. Saved to disk, so it survives restarts. "
      "Give either seconds from now, or an exact time. Mark it important for deadlines and things he mustn't miss "
      "(or when he says 'make sure I don't forget', 'keep reminding me'): it warns 1 hour and 15 minutes before, then "
      "repeats every few minutes until he says 'got it'.",
      {"message": S("What to say, e.g. 'Your pizza is ready'"),
       "seconds": I("Delay from now in seconds"),
       "at": S("Exact local time: 'HH:MM' (next occurrence) or 'YYYY-MM-DDTHH:MM'"),
       "important": B("Warn ahead and repeat until acknowledged")},
      ["message"])
def set_reminder(message, seconds=None, at=None, important=False):
    now = dt.datetime.now()
    if at:
        if len(at) <= 5:
            hour, minute = map(int, at.split(":"))
            due = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
            if due <= now:
                due += dt.timedelta(days=1)
        else:
            due = dt.datetime.fromisoformat(at)
    elif seconds:
        due = now + dt.timedelta(seconds=seconds)
    else:
        return "Give either seconds or at."
    item = {"id": os.urandom(3).hex(), "due": due.isoformat(timespec="seconds"), "message": message,
            "created": now.isoformat(timespec="seconds")}
    if important:
        item["important"] = True
    with _reminder_lock:
        _save_reminders(_load_reminders() + [item])

    def take_back():
        with _reminder_lock:
            _save_reminders([r for r in _load_reminders() if r["id"] != item["id"]])
    from . import undo
    undo.offer(f"Set a reminder: {message.rstrip('.')}", take_back)
    return (f"{'Important reminder' if important else 'Reminder'} set for {due:%A %d %b at %H:%M:%S} (id {item['id']})."
            + (" I'll warn ahead and keep reminding until you say 'got it'." if important else ""))


@tool("List upcoming reminders.")
def list_reminders():
    items = sorted(_load_reminders(), key=lambda r: r["due"])
    return "\n".join(f"[{r['id']}] {r['due'].replace('T', ' ')} — {r['message']}"
                     + (" (repeating until you say 'got it')" if r.get("nag") else " (important)" if r.get("important") else "")
                     for r in items) or "No reminders set."


@tool("Cancel reminders by id, or by text contained in the message.", {"match": S("Reminder id or part of its message")}, ["match"])
def cancel_reminder(match):
    match = match.strip()
    if not match:  # an empty match is "in" every message, so it would cancel them all
        return "Say which reminder to cancel (its id or some of its text). Nothing was cancelled."
    with _reminder_lock:
        items = _load_reminders()
        kept = [r for r in items if r["id"] != match and match.lower() not in r["message"].lower()]
        _save_reminders(kept)
    return f"Cancelled {len(items) - len(kept)} reminder(s)."


@tool("Stop an important reminder from repeating, when the user says 'got it', 'done', 'okay okay' or 'stop "
      "reminding me'. With no match, it stops every reminder that's currently repeating.",
      {"match": S("Optional: reminder id or part of its message")})
def acknowledge_reminder(match=""):
    match = match.strip().lower()
    with _reminder_lock:
        items = _load_reminders()
        done = [r for r in items if r.get("nag") and (not match or r["id"] == match or match in r["message"].lower())]
        _save_reminders([r for r in items if r not in done])
    if not done:
        return "No reminder is repeating right now."
    return "Got it. Stopped: " + "; ".join(r["message"] for r in done) + "."


# Important reminders: early warnings, then they repeat until acknowledged (but not all night, and not forever).
NAG_EVERY_MINUTES = 5
NAG_MAX = 6                 # repeats after the first alert, then it stops
EARLY_WARNINGS = (60, 15)   # minutes before an important reminder
QUIET_HOURS = (23, 7)       # no repeats between 11 PM and 7 AM


def _quiet(now):
    start, end = QUIET_HOURS
    return now.hour >= start or now.hour < end


def check_reminders(now=None):
    """One pass of the reminder loop. Returns the alerts it sent as (title, message, ack_id), for testing."""
    from . import notify
    now = now or dt.datetime.now()
    alerts, changed = [], False
    with _reminder_lock:
        items, keep = _load_reminders(), []
        for r in items:
            due = dt.datetime.fromisoformat(r["due"])
            if r.get("nag"):  # important and overdue: repeat until "got it"
                if now >= dt.datetime.fromisoformat(r["nag"]["next"]):
                    changed = True
                    if r["nag"]["count"] >= NAG_MAX:
                        continue  # stop for good after the last repeat
                    if not _quiet(now):
                        r["nag"]["count"] += 1
                        alerts.append(("Reminder", f"Still waiting on this: {r['message']}. Say 'got it' when it's done.", r["id"]))
                    r["nag"]["next"] = (now + dt.timedelta(minutes=NAG_EVERY_MINUTES)).isoformat(timespec="seconds")
                keep.append(r)
            elif due <= now:
                changed = True
                missed = due < _started_at
                text = (f"While I was offline you had a reminder for {due:%A at %H:%M}: {r['message']}" if missed
                        else f"Reminder: {r['message']}")
                if r.get("important"):
                    alerts.append(("Reminder", text.rstrip(".!") + ". Say 'got it' when it's done.", r["id"]))
                    r["nag"] = {"count": 0, "next": (now + dt.timedelta(minutes=NAG_EVERY_MINUTES)).isoformat(timespec="seconds")}
                    keep.append(r)
                else:
                    alerts.append(("Missed reminder" if missed else "Reminder", text, None))
            else:
                if r.get("important") and r.get("created"):
                    left = (due - now).total_seconds() / 60
                    ahead = (due - dt.datetime.fromisoformat(r["created"])).total_seconds() / 60
                    passed = [m for m in EARLY_WARNINGS if left <= m < ahead and m not in r.get("warned", [])]
                    if passed:  # one heads-up, even if Jarvis was off for an earlier one
                        changed = True
                        r["warned"] = r.get("warned", []) + passed
                        alerts.append(("Coming up", f"Heads up: in {max(1, round(left))} minutes, {r['message']}.", None))
                keep.append(r)
        if changed:
            _save_reminders(keep)
    for title, message, ack in alerts:
        notify.alert(title, message, ack=ack, level="warning" if ack else "caution")  # repeating ones are louder
    return alerts


def start_reminders():
    """Background loop that announces due reminders, including any that came due while Jarvis was off."""
    global _reminder_loop
    if _reminder_loop:
        return

    def loop():
        while True:
            try:
                check_reminders()
            except Exception as _e:
                log.quiet(_e)
            time.sleep(3)

    _reminder_loop = threading.Thread(target=loop, daemon=True)
    _reminder_loop.start()


# ---------------------------------------------------------------- weather & news

@tool("Current weather and 4-day forecast. Faster than web_search for weather. Defaults to the user's home location.",
      {"place": S("Optional city or place name")})
def get_weather(place=None):
    from . import feeds
    w = feeds.weather(place)
    c, u = w["current"], w["units"]
    lines = [f"{w['location']['name']}: {c['text']}, {c['temp']}{u['temp']} (feels like {c['feels']}{u['temp']}), "
             f"humidity {c['humidity']}%, wind {c['wind']} {u['wind']}."]
    for d in w["daily"]:
        lines.append(f"{d['date']}: {d['text']}, high {d['high']}{u['temp']}, low {d['low']}{u['temp']}, rain chance {d['rain']}%")
    return "\n".join(lines)


@tool("Today's top news headlines from the user's news feeds.")
def get_headlines():
    from . import feeds
    return "\n".join(f"- {h['title']} ({h['source']})" for h in feeds.headlines(15)) or "Couldn't load the news."


# ---------------------------------------------------------------- memory & notes

def load_memory():
    if config.MEMORY_FILE.exists():
        return json.loads(config.MEMORY_FILE.read_text(encoding="utf-8"))
    return []


def _save_memory(facts):
    config.MEMORY_FILE.write_text(json.dumps(facts, indent=2), encoding="utf-8")


@tool("Permanently remember a fact about the user or their preferences, kept across sessions. "
      "Use when the user says 'remember...' or shares something clearly worth remembering.",
      {"fact": S("The fact, written as a short sentence")}, ["fact"])
def remember(fact):
    from . import privacy
    fact = privacy.redact(fact)  # never keep a password or card number in long-term memory
    facts = load_memory()
    facts.append(fact)
    _save_memory(facts)

    def take_back():
        kept = load_memory()
        if fact in kept:
            kept.reverse()
            kept.remove(fact)  # the newest copy
            kept.reverse()
            _save_memory(kept)
    from . import undo
    undo.offer(f"Remembered: {fact[:60]}", take_back)
    return "Remembered."


@tool("Forget remembered facts that contain the given text.", {"text": S("Text to match")}, ["text"])
def forget(text):
    text = text.strip()
    if not text:  # an empty match is "in" every fact, so it would erase the whole memory
        return "Say what to forget. Nothing was forgotten."
    facts = load_memory()
    kept = [f for f in facts if text.lower() not in f.lower()]
    _save_memory(kept)
    return f"Forgot {len(facts) - len(kept)} fact(s)."


@tool("Save a note to the user's notes file.", {"text": S("The note")}, ["text"])
def save_note(text):
    from . import privacy, undo
    line = f"- [{dt.datetime.now():%Y-%m-%d %H:%M}] {privacy.redact(text)}\n"
    with open(config.NOTES_FILE, "a", encoding="utf-8") as f:
        f.write(line)

    def take_back():
        notes = config.NOTES_FILE.read_text(encoding="utf-8")
        cut = notes.rfind(line)
        if cut >= 0:
            config.NOTES_FILE.write_text(notes[:cut] + notes[cut + len(line):], encoding="utf-8")
    undo.offer("Saved a note", take_back)
    return "Note saved."


@tool("Read all of the user's saved notes.")
def read_notes():
    return config.NOTES_FILE.read_text(encoding="utf-8") if config.NOTES_FILE.exists() else "No notes yet."


from . import (boards, cliphistory, commute, credit, dailynote, desktop, filesearch, finish, focus,  # noqa: E402,F401
               google_tools, hologram, journal, meals, memory_tidy, minutes, modes, packages, perimeter, personality,
               planner, pointer, protocols, routines, scanner, security, spend, spotify_tools, standing,
               subscriptions, tour, trips, tutor, undo, vitals, wakeword, watchers, wrap,
               autostart, deskcards, designed_voice, mcp_client, media, presence, screen_agent, spotter, standup,
               triggers, reply_coach, teach, diary, demo_mode)  # (importing them registers their tools)


def _load_local_extensions():
    """Private add-ons in jarvis/local/ (that folder is kept out of git). Importing one registers its @tool
    functions. It may also offer morning_line() for the morning greeting, and connect() for
    'jarvis.bat --connect <name>'. If the folder doesn't exist, there's simply nothing to load."""
    import importlib
    import pkgutil
    found = []
    for module in pkgutil.iter_modules([str(Path(__file__).parent / "local")]):
        try:
            found.append(importlib.import_module(f"jarvis.local.{module.name}"))
        except Exception as e:  # a broken add-on mustn't stop Jarvis
            print(f"  Couldn't load the add-on jarvis/local/{module.name}.py: {e}")
    return found


LOCAL_EXTENSIONS = _load_local_extensions()
