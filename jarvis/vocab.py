"""Names Whisper should expect, so the offline speech recognition gets them right.

Whisper (the speech recognition that runs on this PC) mishears unusual names: "Spotify" fine, but "Ummagumma",
your colleague's surname or a meeting called "Q3 offsite" not so much. So Jarvis gives it a short list of words it
already knows you use: your saved routines and trigger phrases, apps on this PC, people who emailed you recently,
this week's calendar events and the artists you play on Spotify. It's worked out on this PC (nothing is sent
anywhere), kept in data/vocab.json, and refreshed twice a day. No extra CPU: Whisper just gets better hints.
"""
import datetime as dt
import json
import re
import threading
import time

from . import config, log

FILE = config.DATA_DIR / "vocab.json"
MAX_CHARS = 700           # Whisper's hint can only be about 220 tokens long
BASE = ["Jarvis", "holodesk", "hologram", "Spotify", "Telegram", "Gmail", "standup"]
_cache = {"text": None, "loaded": 0}


def _people():
    """Display names of people who emailed recently (Gmail, if connected)."""
    from . import google_tools
    if not google_tools.connected():
        return []
    gmail = google_tools._service("gmail", "v1")
    ids = [m["id"] for m in gmail.users().messages().list(
        userId="me", q="newer_than:30d -category:promotions -category:social", maxResults=40).execute().get("messages", [])]
    names = []
    for i in ids:
        m = gmail.users().messages().get(userId="me", id=i, format="metadata", metadataHeaders=["From"]).execute()
        name = google_tools._header(m, "From").split("<")[0].strip().strip('"')
        if name and "@" not in name and len(name) <= 40:
            names.append(name)
    return names


def _events():
    from . import google_tools
    if not google_tools.connected():
        return []
    now = dt.datetime.now().astimezone()
    return [e["title"].strip() for e in google_tools.list_events(now - dt.timedelta(days=1), now + dt.timedelta(days=7))]


def _artists():
    from . import spotify_tools
    if not spotify_tools.connected():
        return []
    played = spotify_tools._sp().current_user_recently_played(limit=40).get("items", [])
    return [a["name"] for it in played for a in it["track"]["artists"]]


def _mine():
    from . import routines, triggers
    words = list(routines.names())
    if triggers.FILE.exists():
        words += list(triggers.load())
    return words


NOT_APPS = re.compile(r"(help|uninstall|readme|documentation|manual|license|setup|update|release notes|website)", re.I)


def _apps():
    """Apps on this PC (last: there are many, and the common ones Whisper knows already)."""
    from . import tools
    return [n for n in tools._get_start_apps() if len(n) <= 24 and not NOT_APPS.search(n)]


def build():
    """Collect the words, most useful first, without duplicates, within Whisper's limit."""
    words = list(BASE)
    for source in (_mine, _people, _events, _artists, _apps):
        try:
            words += source()
        except Exception as e:  # one source failing (offline, signed out) doesn't stop the rest
            log.quiet(e)
    seen, keep, size = set(), [], 0
    for w in words:
        w = re.sub(r"\s+", " ", str(w)).strip()
        if not w or w.lower() in seen or not re.search(r"[A-Za-z]", w):
            continue
        if size + len(w) + 2 > MAX_CHARS:
            break
        seen.add(w.lower())
        keep.append(w)
        size += len(w) + 2
    FILE.write_text(json.dumps({"words": keep, "built": dt.datetime.now().isoformat(timespec="minutes")},
                               ensure_ascii=False), encoding="utf-8")
    _cache["text"] = None
    return keep


# Jarvis's own words that speech recognition tends to split or mishear, put right after transcribing
FIXES = [(re.compile(r"\bhol+o?w? ?desk\b", re.I), "holodesk"), (re.compile(r"\bhollow ?gram", re.I), "hologram"),
         (re.compile(r"\b(?:jervis|jarvas|jarviss)\b", re.I), "Jarvis")]


def fix(text):
    for pattern, right in FIXES:
        text = pattern.sub(right, text)
    return text


def hint():
    """The words as one comma-separated line for Whisper, or '' if none are known yet."""
    if _cache["text"] is None or time.time() - _cache["loaded"] > 3600:
        try:
            words = json.loads(FILE.read_text(encoding="utf-8")).get("words", [])
        except (FileNotFoundError, ValueError):
            words = []
        _cache["text"], _cache["loaded"] = ", ".join(words), time.time()
    return _cache["text"]


def start():
    def loop():
        time.sleep(90)  # after startup has settled
        while True:
            try:
                build()
            except Exception as e:
                log.quiet(e)
            time.sleep(12 * 3600)
    threading.Thread(target=loop, daemon=True, name="vocab").start()
