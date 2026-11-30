"""The routine spotter: notices the apps you open together, day after day, and offers to make them a routine.

It reads the activity journal (so it only works once "start my journal" is on). If the same few apps keep coming
up together at the start of a work stretch on several different days ("Outlook, Excel and Teams, most mornings"),
Jarvis offers it as a suggestion card: Approve saves a routine that opens them, so "Jarvis, <name>" does it in one go.
Worked out here on the PC, no AI and no cost. At most one offer a day, and a dismissed one isn't offered again.
"""
import datetime as dt
import threading
import time

from . import routines, suggestions
from .tools import tool
from . import log

LOOK_BACK_DAYS = 14
MIN_DAYS = 3                 # seen together on at least this many different days
GAP_MINUTES = 30             # a break this long starts a new work stretch
STRETCH_MINUTES = 20         # the apps that come up in the first 20 minutes of a stretch
IGNORE = {"explorer", "searchhost", "shellexperiencehost", "applicationframehost", "lockapp", "textinputhost",
          "startmenuexperiencehost", "python", "pythonw", "?", "cmd", "powershell", "windowsterminal",
          "systemsettings", "taskmgr", "msedgewebview2"}


def _rows(day):
    from . import standup
    return standup._journal_rows(day)


def _starts(rows):
    """For each work stretch in a day: (start hour, the set of apps used in its first minutes)."""
    out, cur, t0, last = [], None, None, None
    for r in rows:
        try:
            h, m = map(int, r["t"].split(":"))
        except (KeyError, ValueError):
            continue
        t = h * 60 + m
        app = r.get("app", "").lower()
        if last is None or t - last > GAP_MINUTES:
            if cur:
                out.append((t0 // 60, cur))
            cur, t0 = set(), t
        if t - t0 <= STRETCH_MINUTES and app and app not in IGNORE and "jarvis" not in r.get("title", "").lower():
            cur.add(app)
        last = t
    if cur:
        out.append((t0 // 60, cur))
    return out


def find_patterns(today=None):
    """[(apps tuple, days seen, typical hour)] most-seen first. Pairs and triples of apps that open together."""
    from itertools import combinations
    today = today or dt.date.today()
    seen = {}
    for back in range(1, LOOK_BACK_DAYS + 1):
        day = today - dt.timedelta(days=back)
        for hour, apps in _starts(_rows(day)):
            for size in (3, 2):
                for combo in combinations(sorted(apps), size):
                    seen.setdefault(combo, {}).setdefault(day, hour)
    found = []
    for combo, days in seen.items():
        if len(days) >= MIN_DAYS:
            hours = sorted(days.values())
            found.append((combo, len(days), hours[len(hours) // 2]))
    found.sort(key=lambda f: (-len(f[0]), -f[1]))
    # drop pairs already covered by a triple
    keep = []
    for f in found:
        if not any(set(f[0]) < set(k[0]) and k[1] >= f[1] - 1 for k in keep):
            keep.append(f)
    return keep


def _already(combo):
    have = {tuple(sorted(s.get("args", {}).get("name", "").lower() for s in r.get("steps", [])
                         if s.get("tool") == "open_application"))
            for r in routines._load().values()}
    return tuple(sorted(combo)) in have


def _when(hour):
    return "mornings" if hour < 12 else "afternoons" if hour < 17 else "evenings"


def _name(hour):
    return {"mornings": "morning setup", "afternoons": "afternoon setup", "evenings": "evening setup"}[_when(hour)]


def offer(force=False):
    """Make at most one routine offer. Returns the suggestion or None."""
    from . import journal
    if not journal.enabled():
        return None
    offered = {tuple(s["routine"]["apps"]) for s in suggestions._load()["items"] if s.get("routine")}
    today = dt.date.today().isoformat()
    if not force and any(s.get("routine") and s["created"][:10] == today for s in suggestions._load()["items"]):
        return None
    for combo, days, hour in find_patterns():
        if combo in offered or _already(combo):
            continue
        name = _name(hour)
        if name in routines.names():
            name = f"{name} {len(routines.names()) + 1}"
        nice = ", ".join(a.title() for a in combo[:-1]) + f" and {combo[-1].title()}"
        text = (f"You open {nice} together most {_when(hour)} ({days} times in the last two weeks). Want a routine "
                f"called '{name}' that opens them all at once?")
        return suggestions.offer_routine(text, name, list(combo))
    return None


@tool("Look through the activity journal for apps he keeps opening together and offer to save them as a routine "
      "(needs the journal on). Use for 'spot my routines', 'what do I do every day', 'suggest a routine'.")
def spot_routines():
    from . import journal
    if not journal.enabled():
        return "I need the journal for that, sir. Say 'start my journal', and in a week or so I'll spot your habits."
    s = offer(force=True)
    if s:
        return s["text"] + " It's on the HUD to approve."
    return "Nothing repeats often enough yet to be worth a routine, sir. I'll keep an eye out."


def start():
    def loop():
        time.sleep(600)
        while True:
            try:
                if 8 <= dt.datetime.now().hour < 21:
                    offer()
            except Exception as _e:
                log.quiet(_e)
            time.sleep(3 * 3600)
    threading.Thread(target=loop, daemon=True, name="routine-spotter").start()
