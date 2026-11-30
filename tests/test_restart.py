"""The watchdog: restarts Jarvis after a crash, says why, gives up after 3 crashes in 10 minutes, and never
restarts him after a normal close. Uses a tiny stand-in for Jarvis, so nothing real is started."""
import sys

from jarvis import supervisor

FAKE = """
import pathlib, sys, os
count = pathlib.Path(sys.argv[1]); n = int(count.read_text() or 0) + 1 if count.exists() else 1
count.write_text(str(n))
assert os.environ.get("JARVIS_CHILD") == "1"
if n <= int(sys.argv[2]):
    sys.path.insert(0, sys.argv[3])
    from jarvis import supervisor
    try:
        raise RuntimeError(f"pretend crash {n}")
    except RuntimeError as e:
        supervisor.record_crash(e)
    sys.exit(1)
sys.exit(0)
"""


class Console:
    def __init__(self): self.lines = []
    def print(self, text): self.lines.append(text)


def _run(tmp_path, monkeypatch, crashes):
    from pathlib import Path
    script, count = tmp_path / "fake_jarvis.py", tmp_path / "count.txt"
    script.write_text(FAKE, encoding="utf-8")
    told = []
    monkeypatch.setattr(supervisor, "_tell", lambda message, console: told.append(message))
    monkeypatch.setattr(supervisor, "RESTART_DELAY", 0)
    root = str(Path(__file__).resolve().parent.parent)
    code = supervisor.run([str(count), str(crashes), root], Console(), script=str(script))
    return code, int(count.read_text()), told


def test_restarts_after_a_crash_and_says_why(tmp_path, monkeypatch):
    code, runs, told = _run(tmp_path, monkeypatch, crashes=2)
    assert code == 0 and runs == 3
    assert len(told) == 2 and "pretend crash 2" in told[1] and told[0].startswith("Jarvis restarted after a crash")


def test_gives_up_after_three_crashes_in_ten_minutes(tmp_path, monkeypatch):
    code, runs, told = _run(tmp_path, monkeypatch, crashes=99)
    assert code == 1 and runs == 4
    assert "stopped restarting" in told[-1]


def test_a_normal_close_is_not_restarted(tmp_path, monkeypatch):
    code, runs, told = _run(tmp_path, monkeypatch, crashes=0)
    assert code == 0 and runs == 1 and told == []


def test_start_with_windows_shortcut(tmp_path, monkeypatch):
    from jarvis import autostart
    monkeypatch.setattr(autostart, "LINK", tmp_path / "JARVIS.lnk")
    assert not autostart.enabled()
    assert autostart.enable() and autostart.enabled()
    assert autostart.disable() and not autostart.enabled()
