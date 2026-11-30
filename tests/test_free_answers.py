"""The free instant answers, trigger phrases and the routine spotter (no AI, no side effects)."""
import datetime as dt

import pytest

from jarvis import quick, routines, spotter, suggestions, triggers


@pytest.mark.parametrize("said, expected", [
    ("what is 12 times 3", "36."),
    ("whats 100 divided by 8", "12.5."),
    ("what is 15% of 80", "12."),
    ("convert 10 km to miles", "10 km is 6.21 miles."),
    ("convert 100 f to c", "100°F is 37.8°C."),
    ("5 pounds in kg", "5 pounds is 2.27 kg."),
])
def test_maths_and_units(said, expected):
    assert quick.answer(said) == expected


def test_wake_word_and_politeness_are_ignored():
    assert quick.answer("Hey Jarvis, what is 2 plus 2?") == "4."


def test_unsafe_maths_is_not_evaluated():
    assert quick._calc("__import__('os')") is None
    quick._calc("2 ** 9999")  # never raises


def test_anything_unrecognised_goes_to_the_ai():
    assert quick.answer("what's the meaning of life in the style of a pirate") is None


def test_seek_commands(monkeypatch):
    from jarvis import media
    calls = []
    monkeypatch.setattr(media, "seek", lambda s: calls.append(s) or "ok")
    quick.answer("skip forward 30 seconds")
    quick.answer("go back 10 seconds")
    quick.answer("rewind a minute")
    assert calls == [30, -10, -60]


def test_trigger_file_is_parsed(data_dir):
    triggers.FILE.write_text("# comment\nMovie Night => say: Enjoy, sir.; volume 30\nbroken line\n", encoding="utf-8")
    assert triggers.load() == {"movie night": ["say: Enjoy, sir.", "volume 30"]}
    assert triggers.match("movie night") == ["say: Enjoy, sir.", "volume 30"]
    assert triggers.match("run movie night") == ["say: Enjoy, sir.", "volume 30"]


def test_trigger_steps_say_and_report_skips(monkeypatch):
    monkeypatch.setattr(quick, "answer", lambda step: None)
    out = triggers.run(["say: Lights down.", "compose a symphony"])
    assert out.startswith("Lights down.") and "compose a symphony" in out


def test_triggers_cannot_loop(data_dir, monkeypatch):
    triggers.FILE.write_text("ping => ping\n", encoding="utf-8")
    assert "skipped" in quick.answer("ping")


def _rows(day):
    if day.weekday() >= 5:
        return []
    return ([{"t": f"08:5{i}", "app": a, "title": "x"} for i, a in enumerate(["outlook", "excel", "teams"])]
            + [{"t": "14:00", "app": "chrome", "title": "y"}])


def test_spotter_finds_apps_opened_together(monkeypatch):
    monkeypatch.setattr(spotter, "_rows", _rows)
    found = spotter.find_patterns(dt.date(2026, 11, 30))
    assert found and found[0][0] == ("excel", "outlook", "teams") and found[0][2] == 8


def test_approving_a_routine_offer_saves_it(monkeypatch):
    s = suggestions.offer_routine("Want a routine?", "morning setup", ["excel", "outlook"])
    result = suggestions.answer(s["id"], True)
    assert "morning setup" in result
    steps = routines._load()["morning setup"]["steps"]
    assert [x["args"]["name"] for x in steps] == ["excel", "outlook"]
    assert suggestions.answer(s["id"], True) is None  # can't be answered twice
