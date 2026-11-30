"""MCP: plug other tools into Jarvis without writing code (Home Assistant, Outlook / Microsoft 365, a browser...).

MCP is the standard plug-in format Claude Desktop uses. List servers in data/mcp.json, in the same format:

    {"mcpServers": {"home": {"command": "uvx", "args": ["some-mcp-server"], "env": {"TOKEN": "..."}}}}

At startup Jarvis starts each one, and its tools become Jarvis's own, named mcp_<server>_<tool>. Safety:
- tools whose names start with get/list/search/read/find/query/fetch/describe run freely;
- anything else asks for approval first, showing exactly what it'll send;
- whatever an MCP tool returns counts as outside text for the prompt-injection guard (see tools.py).
"List my MCP tools" shows what's connected.
"""
import asyncio
import json
import re
import threading

from . import config, log, tools
from .tools import tool

CONFIG_FILE = config.DATA_DIR / "mcp.json"
READ_ONLY = re.compile(r"^(get|list|search|read|find|query|fetch|describe|show|lookup|count)[_\-A-Z]", re.I)
MAX_TOOLS = 40                        # every tool description is sent with each request, so keep the list sensible
_loop = None
_sessions = {}                         # server name -> ClientSession
_status = {}                           # server name -> "connected (n tools)" or the error


def _safe(name):
    return re.sub(r"[^a-zA-Z0-9_]", "_", name)[:40]


def _text(result):
    """An MCP tool result as plain text for Claude."""
    parts = []
    for block in getattr(result, "content", None) or []:
        if getattr(block, "type", "") == "text":
            parts.append(block.text)
        else:
            parts.append(f"[{getattr(block, 'type', 'item')}]")
    structured = getattr(result, "structured_content", None) or getattr(result, "structuredContent", None)
    if not parts and structured:
        parts.append(json.dumps(structured, ensure_ascii=False)[:8000])
    text = "\n".join(parts).strip() or "(no output)"
    if getattr(result, "is_error", False) or getattr(result, "isError", False):
        raise RuntimeError(text[:2000])
    return text[:12000]


def _register(server, t):
    name = f"mcp_{_safe(server)}_{_safe(t.name)}"[:64]
    schema = getattr(t, "input_schema", None) or getattr(t, "inputSchema", None) or {"type": "object", "properties": {}}
    read_only = bool(READ_ONLY.match(t.name))
    tools.READS_OUTSIDE[name] = f"the {server} tool"
    if not read_only:
        tools.ACTS.add(name)

    def call(**args):
        if not read_only:
            shown = json.dumps(args, ensure_ascii=False)[:600]
            if not tools.confirm(f"Use {server}'s '{t.name}' tool?\n{shown}"):
                return "He declined."
        future = asyncio.run_coroutine_threadsafe(_sessions[server].call_tool(t.name, args), _loop)
        return _text(future.result(timeout=120))
    call.__name__ = name
    tools.TOOLS[name] = {"fn": call, "schema": {
        "name": name, "input_schema": schema if schema.get("type") == "object" else {"type": "object", "properties": {}},
        "description": (f"[{server}, via MCP{'' if read_only else ', asks him first'}] " + (t.description or t.name))[:900]}}


async def _serve(name, spec, ready):
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client
    params = StdioServerParameters(command=spec["command"], args=[str(a) for a in spec.get("args", [])],
                                   env={**__import__("os").environ, **{k: str(v) for k, v in (spec.get("env") or {}).items()}})
    try:
        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                listed = (await session.list_tools()).tools
                room = MAX_TOOLS - sum(1 for n in tools.TOOLS if n.startswith("mcp_"))
                for t in listed[:max(0, room)]:
                    _register(name, t)
                _sessions[name] = session
                _status[name] = f"connected ({min(len(listed), max(0, room))} tools)"
                ready.set()
                await asyncio.Event().wait()  # stay connected while Jarvis runs
    except Exception as e:
        _status[name] = f"couldn't start: {type(e).__name__}: {e}"[:300]
        log.quiet(e)
        ready.set()


def load_config():
    try:
        return json.loads(CONFIG_FILE.read_text(encoding="utf-8")).get("mcpServers", {}) if CONFIG_FILE.exists() else {}
    except ValueError as e:
        _status["mcp.json"] = f"isn't valid JSON: {e}"
        return {}


def start(wait=False):
    """Connect to every server in data/mcp.json, in the background. wait=True blocks until each has tried."""
    global _loop
    servers = {n: s for n, s in load_config().items() if isinstance(s, dict) and s.get("command")}
    if not servers or _loop:
        return
    _loop = asyncio.new_event_loop()
    threading.Thread(target=_loop.run_forever, daemon=True, name="mcp").start()
    events = []
    for name, spec in servers.items():
        ready = threading.Event()
        events.append(ready)
        _status[name] = "starting"
        asyncio.run_coroutine_threadsafe(_serve(name, spec, ready), _loop)
    if wait:
        for e in events:
            e.wait(60)


@tool("List the MCP servers (plug-in tools from data/mcp.json, like Home Assistant or Outlook) and their tools.")
def mcp_tools():
    if not _status:
        return ("No MCP servers are set up, sir. Add them to data/mcp.json in the same format as Claude Desktop "
                "(see 'Connect other tools with MCP' in the README).")
    lines = [f"{n}: {s}" for n, s in _status.items()]
    names = sorted(n for n in tools.TOOLS if n.startswith("mcp_"))
    return "; ".join(lines) + (". Tools: " + ", ".join(names) if names else ".")
