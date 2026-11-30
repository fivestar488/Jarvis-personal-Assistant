"""Spending: prices, the daily budget and the switch to the cheapest model."""
from types import SimpleNamespace

from jarvis import config, spend


def usage(inp=0, out=0, read=0, write=0, searches=0):
    return SimpleNamespace(input_tokens=inp, output_tokens=out, cache_read_input_tokens=read,
                           cache_creation_input_tokens=write,
                           server_tool_use=SimpleNamespace(web_search_requests=searches))


def test_cost_of_a_haiku_call():
    assert abs(spend.cost("claude-haiku-5-5", usage(100_000, 0)) - 0.01) < 1e-9
    assert abs(spend.cost("claude-haiku-5-5", usage(0, 1_000_000)) - 0.50) < 1e-9


def test_long_haiku_prompts_use_the_second_rate_card():
    assert abs(spend.cost("claude-haiku-5-5", usage(200_000, 0)) - 0.10) < 1e-9


def test_cache_reads_are_cheap_and_writes_cost_more():
    base = spend.cost("claude-opus-5-5", usage(1000))
    assert abs(spend.cost("claude-opus-5-5", usage(read=1000)) - base * 0.1) < 1e-12
    assert abs(spend.cost("claude-opus-5-5", usage(write=1000)) - base * 1.25) < 1e-12


def test_unknown_models_are_priced_as_the_dearest():
    assert spend.cost("claude-mystery-9", usage(1000)) >= spend.cost("claude-opus-5-5", usage(1000))


def test_web_searches_are_charged():
    assert abs(spend.cost("claude-haiku-5-5", usage(searches=3)) - 0.03) < 1e-9


def test_budget_switches_to_the_cheapest_model(monkeypatch):
    spend.SPEND_FILE.unlink(missing_ok=True)
    monkeypatch.setattr(config, "DAILY_BUDGET", 0.05)
    monkeypatch.setattr(config, "MODEL", "claude-opus-5-5")
    monkeypatch.setattr(spend, "_warn", lambda *a, **k: None)
    assert not spend.over_budget()
    assert spend.current_model() == "claude-opus-5-5"
    spend.record("claude-opus-5-5", usage(out=3000), "test")  # $0.06
    assert spend.over_budget()
    assert spend.current_model() == config.HELPER_MODEL


def test_no_budget_means_never_over(monkeypatch):
    monkeypatch.setattr(config, "DAILY_BUDGET", 0)
    assert not spend.over_budget()


def test_tool_search_loads_only_everyday_tools_in_full(monkeypatch):
    from jarvis import tools
    monkeypatch.setenv("JARVIS_TOOL_SEARCH", "on")
    listed = tools.tool_list()
    assert listed[0]["type"].startswith("tool_search_tool")
    full = [t["name"] for t in listed[1:] if not t.get("defer_loading")]
    deferred = [t["name"] for t in listed if t.get("defer_loading")]
    assert set(full) == tools.CORE_TOOLS & set(tools.TOOLS)
    assert not (tools.CORE_TOOLS - set(tools.TOOLS)), "every everyday tool must exist"
    assert len(deferred) > len(full) and "api_spend" in deferred
    assert "api_spend" in tools.more_tools_note()
    monkeypatch.setenv("JARVIS_TOOL_SEARCH", "off")
    assert tools.tool_list() == tools.schemas() and tools.more_tools_note() == ""
