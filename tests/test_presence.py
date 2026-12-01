"""Presence: greets you after a while away, locks the PC when you walk away, hides private panels for someone
else, and never acts without a learned face. Faces are simulated, and the PC lock is replaced."""
import pytest

from jarvis import presence, tools


@pytest.fixture
def desk(monkeypatch, ui):
    fake_ui = ui(False)
    events, locks, said = [], [], []
    monkeypatch.setattr(fake_ui, "hud", lambda e: events.append(e) or True, raising=False)
    monkeypatch.setattr(fake_ui, "announce", lambda text, **k: said.append(text), raising=False)
    monkeypatch.setattr(presence.ctypes.windll.user32, "LockWorkStation", lambda: locks.append(1))
    monkeypatch.setenv("JARVIS_WALKAWAY_LOCK", "90")
    presence._s.update(seen_owner=0.0, seen_any=0.0, here=False, stranger=False, locked_at=0.0)
    who = {"faces": []}
    monkeypatch.setattr(presence, "faces", lambda frame: [(f, (0, 0, 10, 10)) for f in who["faces"]])
    monkeypatch.setattr(presence, "is_owner", lambda f: f == "me")
    return who, events, locks, said


def test_greets_after_a_while_away_and_locks_when_you_leave(desk):
    who, events, locks, said = desk
    who["faces"] = ["me"]
    presence.look(None, now=1000)
    assert said == [] and presence._s["here"]           # first sighting: no greeting yet
    who["faces"] = []
    presence.look(None, now=1060)
    assert locks == []                                  # only 60 s away
    presence.look(None, now=1100)
    assert locks == [1] and not presence._s["here"]     # 100 s away: locked, once
    presence.look(None, now=1150)
    assert locks == [1]
    who["faces"] = ["me"]
    presence.look(None, now=1400)
    assert said and said[-1].startswith("Welcome back")  # 400 s away: welcome back


def test_someone_else_hides_private_panels_until_you_return(desk):
    who, events, locks, said = desk
    who["faces"] = ["stranger"]
    presence.look(None, now=2000)
    assert {"type": "privacy", "hide": True} in events
    who["faces"] = ["stranger", "me"]
    presence.look(None, now=2010)
    assert events[-1] == {"type": "privacy", "hide": False}


def test_lock_can_be_turned_off(desk, monkeypatch):
    who, events, locks, said = desk
    monkeypatch.setenv("JARVIS_WALKAWAY_LOCK", "0")
    who["faces"] = ["me"]
    presence.look(None, now=3000)
    who["faces"] = []
    presence.look(None, now=9000)
    assert locks == []


def test_presence_needs_a_learned_face_first(monkeypatch):
    presence.FACE_FILE.unlink(missing_ok=True)
    assert "learn my face" in presence.presence("on")
    assert not presence.enabled()
    assert "presence" in tools.ACTS
