"""Cost under each reply, the prompt-cache check in the doctor, and the nightly diary (no AI calls)."""
import datetime as dt
import json
from types import SimpleNamespace as NS

from jarvis import brain, config, dailynote, diary, doctor, server, spend


def _usage(inp, read, write=0, out=50):
    return NS(input_tokens=inp, cache_read_input_tokens=read, cache_creation_input_tokens=write, output_tokens=out,
              server_tool_use=None)


def test_reply_cost_adds_up_every_step(monkeypatch):
    replies = iter([NS(stop_reason="end_turn", model="claude-haiku-5-5", usage=_usage(100, 900), content=[])])
    b = brain.Brain.__new__(brain.Brain)
    b.messages, b.system, b.mode, b.outside = [], "", "text", None
    b.on_status = lambda t: None
    b.client = NS(beta=NS(messages=NS(create=lambda **k: next(replies))))
    monkeypatch.setattr(brain, "callbacks", lambda: "")
    monkeypatch.setattr(config, "MODEL", "claude-haiku-5-5")
    b.ask("hello")
    assert b.last_cost["cached"] == 90 and b.last_cost["usd"] > 0


def test_cost_line(monkeypatch):
    monkeypatch.setattr(config, "SHOW_COST", True)
    monkeypatch.setattr(server, "brain", NS(last_cost={"usd": 0.00123, "cached": 85, "model": "claude-haiku-5-5"}))
    assert server._cost_line() == "$0.0012 · 85% cached · haiku"
    monkeypatch.setattr(server, "brain", NS(last_cost={"usd": 0.0, "free": "instant answer"}))
    assert server._cost_line() == "free: instant answer"
    monkeypatch.setattr(config, "SHOW_COST", False)
    assert server._cost_line() is None


def test_doctor_warns_when_the_cache_is_cold(monkeypatch):
    for _ in range(12):
        spend.record("claude-haiku-5-5", _usage(5000, 100), "chat")
    status, name, found, fix = doctor._check_cache()
    assert status == doctor.WARN and "cache" in found
    for _ in range(60):
        spend.record("claude-haiku-5-5", _usage(100, 9000), "chat")
    assert doctor._check_cache()[0] == doctor.OK


def test_diary_skips_empty_days_without_calling_the_ai(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DAILY_NOTES_FOLDER", str(tmp_path))
    monkeypatch.setattr(brain, "load_recent", lambda: [])
    assert "Nothing happened" in diary.write(force=True)


def test_diary_material_uses_that_days_talk_and_note_only(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "DAILY_NOTES_FOLDER", str(tmp_path))
    day = dt.date(2026, 12, 13)
    monkeypatch.setattr(brain, "load_recent", lambda: [
        {"time": "Sun 13 Dec 10:00", "you": "plan the trip", "jarvis": "done"},
        {"time": "Mon 14 Dec 09:00", "you": "other day", "jarvis": "x"}])
    path = dailynote._file(day)
    path.write_text("# Sunday\n\n- 09:00 Call the bank\n\n## Jarvis diary\n\nold entry\n", encoding="utf-8")
    m = diary._material(day)
    assert "plan the trip" in m and "Call the bank" in m
    assert "other day" not in m and "old entry" not in m


def test_morning_line_mentions_yesterdays_open_items(monkeypatch):
    yesterday = (dt.date.today() - dt.timedelta(days=1)).isoformat()
    diary.STATE_FILE.write_text(json.dumps({"day": yesterday, "open": ["reply to the landlord", "book the dentist"]}))
    assert diary.morning_line() == "Still open from yesterday: reply to the landlord and book the dentist."
    diary.STATE_FILE.write_text(json.dumps({"day": "2020-01-01", "open": ["x"]}))
    assert diary.morning_line() == ""
