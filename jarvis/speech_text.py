"""Turning written text into words a voice reads well.

- Your pronunciation file (data/pronounce.txt, "edit my pronunciations"): lines like "Nvidia = en-vidia" or
  "Siobhan = shiv-awn". Used by every voice, online and local.
- For the local voices (the Windows voice and Kokoro), which stumble where Microsoft's online voice copes: times
  ("4:30 pm" -> "four thirty p m"), money ("$0.40" -> "forty cents"), percentages, temperatures, keyboard
  shortcuts ("Ctrl+Alt+J" -> "control alt J"), ranges ("3-5" -> "3 to 5"), common abbreviations, and emoji are
  dropped. Worked out here, no AI.
"""
import re
import subprocess

from . import config

FILE = config.DATA_DIR / "pronounce.txt"
STARTER = """# How Jarvis should say words he gets wrong. One per line:   word = how to say it
# Used by every voice. Lines starting with # are ignored. Examples (remove the # to use one):
#
# Nvidia = en-vidia
# Siobhan = shiv-awn
# GIF = jif
"""
ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
        "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
_pron = {"mtime": None, "pairs": []}


def words(n):
    """A whole number from 0 to 999,999 in words: 1250 -> 'one thousand two hundred and fifty'."""
    n = int(n)
    if n < 20:
        return ONES[n]
    if n < 100:
        return TENS[n // 10] + ("" if n % 10 == 0 else " " + ONES[n % 10])
    if n < 1000:
        rest = n % 100
        return ONES[n // 100] + " hundred" + ("" if rest == 0 else " and " + words(rest))
    if n < 1_000_000:
        rest = n % 1000
        return words(n // 1000) + " thousand" + ("" if rest == 0 else (" and " if rest < 100 else " ") + words(rest))
    return str(n)


def _time(m):
    h, mins, ampm = int(m.group(1)), int(m.group(2)), (m.group(3) or "").lower().replace(".", "")
    if h > 23 or mins > 59:
        return m.group(0)
    if not ampm:  # 24-hour: "16:30" -> "four thirty p m"
        ampm = "pm" if h >= 12 else "am"
        h = h % 12 or 12
    spoken_min = "" if mins == 0 else (" oh " + ONES[mins] if mins < 10 else " " + words(mins))
    end = "." if (m.group(3) or "").endswith(".") else ""  # "4:30 pm." keeps its full stop
    return f"{words(h)}{spoken_min} {' '.join(ampm)}{end}"


CURRENCY = {"$": ("dollar", "dollars", "cent", "cents"), "£": ("pound", "pounds", "pence", "pence"),
            "€": ("euro", "euros", "cent", "cents")}


def _money(m):
    sym, whole, frac = m.group(1), m.group(2).replace(",", ""), m.group(3)
    one, many, c_one, c_many = CURRENCY[sym]
    w = int(whole) if whole else 0
    c = int((frac or "0").ljust(2, "0")[:2])
    if w > 999_999:
        return m.group(0)
    parts = []
    if w:
        parts.append(f"{words(w)} {one if w == 1 else many}")
    if c:
        parts.append(f"{words(c)} {c_one if c == 1 else c_many}")
    return " and ".join(parts) if parts else f"zero {many}"


def _keys(m):
    names = {"ctrl": "control", "alt": "alt", "shift": "shift", "win": "windows", "esc": "escape", "del": "delete"}
    return " ".join(names.get(k.lower(), k) for k in m.group(0).split("+"))


RULES = [
    (re.compile(r"\b(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?(?![\d:])", re.I), _time),
    (re.compile(r"([$£€])(\d[\d,]*)?(?:\.(\d{1,2}))?(?!\d)"), _money),
    (re.compile(r"\b(?:ctrl|alt|shift|win)(?:\+\w+)+", re.I), _keys),
    (re.compile(r"(\d)\s*%"), r"\1 percent"),
    (re.compile(r"(\d)\s*°\s*C\b"), r"\1 degrees Celsius"),
    (re.compile(r"(\d)\s*°\s*F\b"), r"\1 degrees Fahrenheit"),
    (re.compile(r"(\d)\s*°"), r"\1 degrees"),
    (re.compile(r"(\d)\s*km/h\b"), r"\1 kilometres an hour"),
    (re.compile(r"(\d)\s*mph\b"), r"\1 miles an hour"),
    (re.compile(r"(\d)\s*(?:-|–)\s*(\d)"), r"\1 to \2"),
    (re.compile(r"\be\.g\.", re.I), "for example"),
    (re.compile(r"\bi\.e\.", re.I), "that is"),
    (re.compile(r"\betc\.", re.I), "and so on"),
    (re.compile(r"\bvs\.?\b", re.I), "versus"),
    (re.compile(r"\s&\s"), " and "),
    (re.compile(r"\bw/\s"), "with "),
    (re.compile("[\U0001F000-\U0001FAFF☀-➿️‍]"), ""),  # emoji
]


def _pronunciations():
    """[(compiled pattern, replacement)] from data/pronounce.txt, re-read when the file changes."""
    try:
        mtime = FILE.stat().st_mtime
    except FileNotFoundError:
        return []
    if mtime != _pron["mtime"]:
        pairs = []
        for line in FILE.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                word, say = (x.strip() for x in line.split("=", 1))
                if word and say:
                    pairs.append((re.compile(rf"(?<!\w){re.escape(word)}(?!\w)", re.I), say))
        _pron.update(mtime=mtime, pairs=pairs)
    return _pron["pairs"]


def pronounce(text):
    for pattern, say in _pronunciations():
        text = pattern.sub(say, text)
    return text


def for_local_voice(text):
    for pattern, repl in RULES:
        text = pattern.sub(repl, text)
    return re.sub(r"\s+", " ", text).strip()


def edit_pronunciations():
    if not FILE.exists():
        FILE.write_text(STARTER, encoding="utf-8")
    subprocess.Popen(["notepad.exe", str(FILE)])
    return "Your pronunciation list is open in Notepad, sir. Save it and I'll say things your way straight away."
