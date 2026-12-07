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
