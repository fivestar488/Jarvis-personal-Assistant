"""A tiny MCP server for the tests: one read-only tool and one that changes something."""
from mcp.server.mcpserver import MCPServer

server = MCPServer("test")


@server.tool()
def get_temperature(room: str) -> str:
    """The temperature in a room."""
    return f"{room}: 21 degrees"


@server.tool()
def turn_on_light(room: str) -> str:
    """Turn on the light in a room."""
    return f"light on in {room}"


if __name__ == "__main__":
    server.run()
