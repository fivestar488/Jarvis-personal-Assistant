"""MCP plug-ins: tools from data/mcp.json become Jarvis's own, and anything that isn't read-only asks first."""
import json
import sys
from pathlib import Path

from jarvis import mcp_client, tools


def test_mcp_server_tools_are_added_and_gated(ui):
    server = Path(__file__).with_name("mcp_test_server.py")
    mcp_client.CONFIG_FILE.write_text(json.dumps({"mcpServers": {"home": {"command": sys.executable,
                                                                           "args": [str(server)]}}}), encoding="utf-8")
    mcp_client.start(wait=True)
    assert "connected" in mcp_client._status["home"], mcp_client._status
    assert "mcp_home_get_temperature" in tools.TOOLS and "mcp_home_turn_on_light" in tools.TOOLS

    fake = ui(False)
    content, is_error = tools.run("mcp_home_get_temperature", {"room": "kitchen"})
    assert not is_error and "21 degrees" in content and not fake.asked    # read-only: no question
    assert tools.turn["read"] == "the home tool"                          # but its answer counts as outside text

    tools.new_turn()
    content, _ = tools.run("mcp_home_turn_on_light", {"room": "kitchen"})
    assert "declined" in content.lower() and fake.asked                  # changes something: asks first

    fake.answer = True
    tools.new_turn()
    content, is_error = tools.run("mcp_home_turn_on_light", {"room": "lounge"})
    assert not is_error and "light on in lounge" in content
    assert "home: connected" in mcp_client.mcp_tools()
