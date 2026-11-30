"""Your own trigger phrases, written in a plain text file: "movie night => mood mode on; volume 30; open netflix".

Say the phrase and Jarvis runs each step as if you'd said it, instantly and for free (no AI call). Steps can be
anything Jarvis answers on his own: volume, pause/next, "open <app>", "mood mode on", "holodesk mode", a timer,
"say: <words>" to have him say something, or a web address to open. A step he can't do without the AI is skipped
and he tells you which. "Edit my triggers" opens the file in Notepad; it lives in the data folder, on this PC only.
"""
import re
import subprocess

from . import config
from .tools import tool

FILE = config.DATA_DIR / "triggers.txt"
STARTER = """# Your trigger phrases. One per line:   phrase => step; step; step
# Say the phrase (with or without "Jarvis") and each step runs as if you'd said it, for free.
# Steps can be: volume 30, mute, pause, next track, open spotify, mood mode on, holodesk mode, game mode on,
# set a timer for 10 minutes, say: <anything>, or a web address like https://netflix.com
# Lines starting with # are ignored. Some examples to copy (remove the # to switch one on):
#
# movie night => mood mode on; volume 30; https://www.netflix.com
# work time => open spotify; open chrome; game mode off; say: Let's get to it, sir.
# lights out => pause; say: Goodnight, sir.
"""
MAX_STEPS = 12


def _norm(text):
    t = text.lower().replace("’", "'").replace("'", "")
    t = re.sub(r"[?!.,]+(\s|$)", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def load():
    """{phrase: [steps]} from the file (made with examples the first time)."""
    if not FILE.exists():
        try:
            FILE.write_text(STARTER, encoding="utf-8")
        except OSError:
            return {}
    out = {}
    for line in FILE.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=>" not in line:
            continue
        phrase, steps = line.split("=>", 1)
        phrase = _norm(phrase)
        steps = [s.strip() for s in steps.split(";") if s.strip()][:MAX_STEPS]
        if phrase and steps:
            out[phrase] = steps
    return out


def match(cleaned):
    """The steps for a trigger phrase (already cleaned by quick._clean), or None."""
    if _busy["on"]:  # a step inside a trigger never sets off another trigger (no loops)
        return None
    triggers = load() if FILE.exists() else {}
    return triggers.get(cleaned) or triggers.get(re.sub(r"^(run|do|start) ", "", cleaned))


_busy = {"on": False}


def run(steps):
    _busy["on"] = True
    try:
        return _run(steps)
    finally:
        _busy["on"] = False


def _run(steps):
    from . import quick, tools
    said, skipped = [], []
    for step in steps:
        m = re.match(r"say\s*:\s*(.+)", step, re.I)
        if m:
            said.append(m.group(1).strip())
            continue
        if re.match(r"https?://\S+$", step):
            tools.open_url(step)
            continue
        reply = None
        try:
            reply = quick.answer(step)
        except Exception:
            reply = None
        if reply is None:
            skipped.append(step)
    parts = said or ["Done, sir."]
    if skipped:
        parts.append(f"I skipped {', '.join(repr(s) for s in skipped)}: that needs me to think, so it can't be a "
                     "trigger step.")
    return " ".join(parts)


@tool("His own trigger phrases from a plain text file (phrase => step; step): list them, or open the file in Notepad "
      "so he can edit them. Saying a trigger phrase runs it for free without asking you.",
      {"action": {"type": "string", "enum": ["list", "edit"]}}, ["action"])
def trigger_phrases(action="list"):
    if action == "edit":
        load()  # makes the file with examples the first time
        subprocess.Popen(["notepad.exe", str(FILE)])
        return "Your triggers file is open in Notepad, sir. Save it and they work straight away."
    t = load()
    if not t:
        return "You haven't set any trigger phrases yet, sir. Say 'edit my triggers' and I'll open the file."
    return "Your triggers: " + "; ".join(f"'{p}' does {', '.join(s)}" for p, s in t.items()) + "."
