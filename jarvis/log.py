"""The error log: problems Jarvis can safely carry on past still get written down, in data/errors.log.

Lots of background jobs (the news ticker, Telegram, the email watch...) keep going when one check fails, which is
right for an assistant: a hiccup shouldn't stop him. But a failure that repeats should be findable, so each one is
noted here (secrets blanked out, at most once every ten minutes per place, the file kept under 1 MB). The setup
doctor mentions it when the same thing keeps failing.
"""
import datetime as dt
import sys
import threading
import time
import traceback

from . import config

FILE = config.DATA_DIR / "errors.log"
MAX_BYTES = 1_000_000
QUIET_SECONDS = 600
_last = {}
_lock = threading.Lock()


def quiet(error):
    """Note an error that was safely skipped. Call it from inside an `except` block."""
    try:
        frame = sys._getframe(1)
        where = f"{frame.f_globals.get('__name__', '?')}:{frame.f_lineno}"
        now = time.time()
        with _lock:
            if now - _last.get(where, 0) < QUIET_SECONDS:
                return
            _last[where] = now
            from . import privacy
            text = privacy.redact(f"{type(error).__name__}: {error}")[:400]
            tb = traceback.extract_tb(error.__traceback__)[-1:] if error.__traceback__ else []
            origin = f" (from {tb[0].filename.rsplit(chr(92), 1)[-1]}:{tb[0].lineno})" if tb else ""
            if FILE.exists() and FILE.stat().st_size > MAX_BYTES:
                FILE.replace(FILE.with_suffix(".old.log"))
            with open(FILE, "a", encoding="utf-8") as f:
                f.write(f"{dt.datetime.now():%Y-%m-%d %H:%M:%S}  {where}  {text}{origin}\n")
    except Exception:  # the log itself must never cause trouble
        pass


def recent(hours=24):
    """[(place, count)] of errors noted in the last `hours`, most frequent first."""
    if not FILE.exists():
        return []
    since = dt.datetime.now() - dt.timedelta(hours=hours)
    counts = {}
    for line in FILE.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            when = dt.datetime.strptime(line[:19], "%Y-%m-%d %H:%M:%S")
        except ValueError:
            continue
        if when >= since:
            place = line[21:].split("  ", 1)[0]
            counts[place] = counts.get(place, 0) + 1
    return sorted(counts.items(), key=lambda kv: -kv[1])
