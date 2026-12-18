"""The DNS-rebinding guard (expected hosts and origins) and guest / demo mode (no AI calls)."""
import socket

import pytest

from jarvis import brain, demo_mode, devices, quick, tools


@pytest.mark.parametrize("host", ["127.0.0.1:8765", "localhost:8765", "[::1]:8765", "192.168.1.20:8765",
                                  "100.101.102.103:8765", "my-pc.tail1234.ts.net", f"{socket.gethostname()}:8765", ""])
def test_expected_hosts_pass(host):
    assert devices.host_ok(host)


@pytest.mark.parametrize("host", ["evil.example:8765", "127.0.0.1.evil.example", "attacker.com"])
def test_unknown_names_are_refused(host):
    assert not devices.host_ok(host)


def test_origins():
    assert devices.origin_ok(None) and devices.origin_ok("")
    assert devices.origin_ok("chrome-extension://abcdef")
    assert devices.origin_ok("http://127.0.0.1:8765")
    assert not devices.origin_ok("https://evil.example")
    assert not devices.origin_ok("null")


def test_host_check_can_be_turned_off(monkeypatch):
    monkeypatch.setenv("JARVIS_HOST_CHECK", "off")
    assert devices.host_ok("evil.example") and devices.origin_ok("https://evil.example")


def test_server_refuses_a_rebound_host():
    from fastapi.testclient import TestClient
    from jarvis import server
    c = TestClient(server.app, base_url="http://127.0.0.1:8765")
    assert c.get("/api/setup", headers={"host": "evil.example:8765"}).status_code == 403
    assert c.get("/api/setup", headers={"origin": "https://evil.example"}).status_code == 403


@pytest.fixture
def demo():
    demo_mode.state["on"] = True
    yield
    demo_mode.state["on"] = False


def test_demo_mode_refuses_private_tools(demo, ui):
    content, is_error = tools.run("read_notes", {})
    assert is_error and "demo mode" in content
    assert not tools.run("get_datetime", {})[1]


def test_demo_mode_only_offers_harmless_tools(demo):
    names = {t.get("name") for t in tools.tool_list()}
    assert "gmail_search" not in names and "run_powershell" not in names and "get_weather" in names


def test_demo_prompt_has_no_memories(demo, monkeypatch):
    monkeypatch.setattr(tools, "load_memory", lambda: ["His bank is Example Bank"])
    p = brain.build_system_prompt("text")
    assert "Example Bank" not in p and "DEMO MODE IS ON" in p


def test_demo_conversations_are_not_saved(demo, monkeypatch):
    monkeypatch.setattr(brain, "load_recent", lambda: (_ for _ in ()).throw(AssertionError("should not save")))
    brain.save_exchange("guest question", "answer")


def test_demo_mode_by_voice_and_no_instant_answers():
    assert "Demo mode on" in quick.answer("demo mode on")
    assert demo_mode.active()
    assert quick.answer("what is 2 plus 2") is None  # instant answers are skipped in demo mode
    assert "off" in quick.answer("guest mode off")
    assert not demo_mode.active()
    assert quick.answer("what is 2 plus 2") == "4."
