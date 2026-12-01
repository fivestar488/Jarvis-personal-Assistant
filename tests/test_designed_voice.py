"""The designed voice: original voices only, falls back cleanly without a GPU, and is used first when ready."""
from jarvis import designed_voice as dv
from jarvis import voice


def test_refuses_real_people_and_film_characters():
    for bad in ("sound like Paul Bettany", "the Jarvis voice from the movie", "imitate Tony Stark's AI", "a clone of my friend"):
        assert dv.check_description(bad)
    assert dv.check_description(dv.DEFAULT_DESCRIPTION) is None
    assert dv.check_description("A warm, low, calm British voice, slow and precise") is None


def test_without_a_gpu_it_says_so_and_changes_nothing(monkeypatch):
    monkeypatch.setattr(dv, "installed", lambda: False)
    assert "NVIDIA" in dv.designed_voice("design")
    assert not dv.usable() and dv.speak("hello") is None


def test_a_ready_designed_voice_is_used_first(monkeypatch):
    monkeypatch.setattr(dv, "usable", lambda: True)
    monkeypatch.setattr(dv, "speak", lambda text: b"RIFF-designed")
    assert voice.local_tts("Good evening.") == b"RIFF-designed"


def test_falls_back_when_the_designed_voice_fails(monkeypatch):
    monkeypatch.setattr(dv, "usable", lambda: True)
    monkeypatch.setattr(dv, "speak", lambda text: None)
    monkeypatch.setattr(voice, "_kokoro", lambda: None)
    monkeypatch.setattr(voice, "_sapi", lambda text, rate: b"RIFF-windows")
    assert voice.local_tts("Good evening.") == b"RIFF-windows"
