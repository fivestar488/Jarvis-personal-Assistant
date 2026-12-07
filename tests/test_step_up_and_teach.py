"""Automatic model step-up, the "show me where" voice commands, and reply options (no AI calls)."""
import pytest

from jarvis import config, model_pick, quick, reply_coach, spend, teach


@pytest.fixture
def on_haiku(monkeypatch):
    monkeypatch.setattr(config, "MODEL", "claude-haiku-5-5")
    monkeypatch.setattr(config, "STEP_UP", True)
    monkeypatch.setattr(config, "STEP_UP_MODEL", "claude-sonnet-5-5")
    monkeypatch.setattr(config, "DAILY_BUDGET", 1.0)
    monkeypatch.setattr(spend, "today", lambda: 0.0)


@pytest.mark.parametrize("said", ["help me plan my week around the gym and my exams", "think harder about this",
                                  "compare the two laptops I sent you and tell me which is better", "x " * 400])
def test_hard_requests_step_up(on_haiku, said):
    assert model_pick.pick(said) == ("claude-sonnet-5-5", True)


@pytest.mark.parametrize("said", ["what time is it", "should I take an umbrella", "open spotify", "plan"])
def test_easy_requests_stay_cheap(on_haiku, said):
    assert model_pick.pick(said) == ("claude-haiku-5-5", False)


def test_no_step_up_past_60_percent_of_budget(on_haiku, monkeypatch):
    monkeypatch.setattr(spend, "today", lambda: 0.61)
    assert model_pick.pick("think harder about this")[1] is False


def test_no_step_up_when_already_on_a_big_model(on_haiku, monkeypatch):
    monkeypatch.setattr(config, "MODEL", "claude-opus-5-5")
    assert model_pick.pick("think harder about this") == ("claude-opus-5-5", False)


def test_step_up_can_be_turned_off(on_haiku, monkeypatch):
    monkeypatch.setattr(config, "STEP_UP", False)
    assert model_pick.pick("think harder about this")[1] is False


def test_lesson_voice_commands(monkeypatch):
    calls = []
    monkeypatch.setattr(teach, "active", lambda: True)
    monkeypatch.setattr(teach, "teach_next", lambda note="": calls.append("next") or "next step")
    monkeypatch.setattr(teach, "teach_stop", lambda: calls.append("stop") or "stopped")
    monkeypatch.setattr(quick, "_music_playing", lambda: False)
    assert quick.answer("next") == "next step"
    assert quick.answer("ok done") == "next step"
    assert quick.answer("stop the lesson") == "stopped"
    assert calls == ["next", "next", "stop"]


def test_no_lesson_means_next_is_not_captured(monkeypatch):
    monkeypatch.setattr(teach, "session", None)
    assert teach.teach_next() == "There's no lesson in progress, sir."


def test_reply_options_needs_a_message(monkeypatch):
    monkeypatch.setattr(spend, "over_budget", lambda: False)
    assert "message id or the message text" in reply_coach.reply_options()


def test_failed_api_call_ends_the_lesson(monkeypatch):
    import anthropic
    from PIL import Image

    class Broken:
        class messages:
            @staticmethod
            def create(**kw):
                raise anthropic.APIConnectionError(request=None)
    monkeypatch.setattr(anthropic, "Anthropic", lambda: Broken())
    monkeypatch.setattr(teach, "session", {"messages": [], "system": "", "img": Image.new("RGB", (10, 10)), "scale": 1,
                                           "rounds": 0, "spent": 0.0, "pending": [], "step": None, "at": 0})
    assert "lost my connection" in teach._advance([{"type": "text", "text": "x"}])
    assert teach.session is None


def test_bare_next_skips_music_while_playing(monkeypatch):
    monkeypatch.setattr(teach, "active", lambda: True)
    monkeypatch.setattr(teach, "teach_next", lambda note="": "lesson")
    monkeypatch.setattr(quick, "_music_playing", lambda: True)
    assert quick.answer("next") != "lesson"
    assert quick.answer("done") == "lesson"


def test_lesson_screen_reads_count_as_outside_text():
    from jarvis import tools
    assert "teach_next" in tools.READS_OUTSIDE and "show_me_where" in tools.READS_OUTSIDE
