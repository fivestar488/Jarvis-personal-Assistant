"""Keeps Jarvis running: if he crashes, he's restarted within seconds and you're told why.

jarvis.bat starts this small watchdog, which starts Jarvis himself as a second process and waits. When Jarvis
stops normally (you close him, Ctrl+C, or he was already running) the watchdog stops too. When he crashes, it
starts him again (the HUD window just reconnects, so it isn't reopened) and sends a note to Telegram and your
phone: "Jarvis restarted after a crash: <what went wrong>". If he crashes 3 times within 10 minutes, it stops
trying and says so, rather than restarting forever. JARVIS_AUTO_RESTART=off turns this off.
"""
import os
import subprocess
import sys
import time

from . import config

CRASH_FILE = config.DATA_DIR / "crash.log"
MAX_RESTARTS = 3
WINDOW_SECONDS = 600
RESTART_DELAY = 3
CHILD_FLAG = "JARVIS_CHILD"


def enabled():
    return os.getenv("JARVIS_AUTO_RESTART", "on").strip().lower() not in ("off", "0", "false", "no")


def is_child():
    return os.environ.get(CHILD_FLAG) == "1"


def record_crash(error):
    """Called inside Jarvis when something goes badly wrong: the details go to data/crash.log."""
    import datetime as dt
    import traceback
    from . import privacy
    text = privacy.redact("".join(traceback.format_exception(type(error), error, error.__traceback__)))
    with open(CRASH_FILE, "a", encoding="utf-8") as f:
        f.write(f"\n===== {dt.datetime.now():%Y-%m-%d %H:%M:%S} =====\n{text[-6000:]}")


def last_crash():
    """The last line of the last crash (the error itself), or ''."""
    try:
        lines = [l for l in CRASH_FILE.read_text(encoding="utf-8").splitlines() if l.strip()]
    except FileNotFoundError:
        return ""
    return lines[-1][:200] if lines else ""


def _tell(message, console):
    console.print(f"[bold yellow]{message}[/]")
    try:
        from . import telegram_bot
        telegram_bot.send(message)
    except Exception:
        pass
    try:
        from . import notify
        notify.push("Jarvis", message)
    except Exception:
        pass


def run(argv, console, script=None):
    """Run Jarvis (python jarvis.py argv) and restart him after crashes. Returns his last exit code."""
    env = {**os.environ, CHILD_FLAG: "1"}
    script = script or str(config.ROOT / "jarvis.py")
    crashes = []
    args = list(argv)
    while True:
        started = time.time()
        child = subprocess.Popen([sys.executable, script, *args], env=env)
        try:
            code = child.wait()
        except KeyboardInterrupt:  # Ctrl+C reaches Jarvis too; let him shut down tidily
            try:
                code = child.wait(timeout=15)
            except (KeyboardInterrupt, subprocess.TimeoutExpired):
                child.kill()
            return 0
        if code == 0:
            return 0
        now = time.time()
        crashes = [t for t in crashes if now - t < WINDOW_SECONDS] + [now]
        fresh = CRASH_FILE.exists() and os.path.getmtime(CRASH_FILE) >= started - 1  # written by this run
        reason = (last_crash() if fresh else "") or f"it stopped unexpectedly (exit code {code})"
        if len(crashes) > MAX_RESTARTS:
            _tell(f"Jarvis crashed {len(crashes)} times in 10 minutes, so I've stopped restarting him. "
                  f"Last problem: {reason}. The details are in data\\crash.log; start jarvis.bat again when ready.",
                  console)
            return code
        _tell(f"Jarvis restarted after a crash: {reason}", console)
        if "--no-browser" not in args:
            args.append("--no-browser")  # the HUD window is still open and reconnects by itself
        time.sleep(RESTART_DELAY)
