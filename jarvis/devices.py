"""Which devices may control Jarvis, and the access key.

- This PC itself, and anything reaching Jarvis over Tailscale (an encrypted tunnel), is trusted with the key.
- A phone on plain Wi-Fi talks to Jarvis without encryption, so someone else on the same network could in theory
  read the key. So the first time a new device connects over Wi-Fi, the PC (and Telegram, if set up) asks
  "allow this device?". Only approved devices get in, even with the key. ("JARVIS_WIFI_PAIRING=off" turns this off.)
- "New phone key" (or the NEW KEY button in the phone panel) makes a fresh key, forgets every approved device and
  disconnects everything except this PC. Use it if you think the key leaked.
"""
import ipaddress
import json
import os
import secrets
import threading
import time

from . import config

KEY_FILE = config.DATA_DIR / "access_key.txt"
DEVICES_FILE = config.DATA_DIR / "devices.json"
TAILSCALE = ipaddress.ip_network("100.64.0.0/10")
_lock = threading.Lock()


def pairing_on():
    return os.getenv("JARVIS_WIFI_PAIRING", "on").strip().lower() not in ("off", "0", "false", "no")


def _write_key():
    """Write a fresh key in one step (to a temporary file, then swapped in), so it's never read half-written."""
    tmp = KEY_FILE.with_suffix(".tmp")
    tmp.write_text(secrets.token_urlsafe(24))
    os.replace(tmp, KEY_FILE)


def access_key():
    if not KEY_FILE.exists() or not KEY_FILE.read_text().strip():  # missing or emptied (sync or disk problem)
        _write_key()
    return KEY_FILE.read_text().strip()


def key_ok(key):
    """Timing-safe comparison, so the key can't be guessed one character at a time. An empty key never passes."""
    stored = access_key()
    return bool(key) and bool(stored) and secrets.compare_digest(str(key).encode(), stored.encode())


def new_key():
    _write_key()
    with _lock:
        _save({})
    return access_key()


# ---- DNS-rebinding guard ----
# A web page can make a domain it owns point at your PC (127.0.0.1) and then talk to Jarvis "from the inside". The
# access key already stops it, but as a second lock Jarvis only answers requests addressed to a name it expects:
# this PC (localhost, its own name), an IP address, or your Tailscale name (*.ts.net). Other names in
# JARVIS_ALLOWED_HOSTS (comma-separated). JARVIS_HOST_CHECK=off turns this off.
EXTENSION_SCHEMES = ("chrome-extension", "moz-extension", "extension", "edge-extension")


def host_check_on():
    return os.getenv("JARVIS_HOST_CHECK", "on").strip().lower() not in ("off", "0", "false", "no")


def _strip_port(host):
    host = (host or "").strip().lower()
    if host.startswith("["):  # [::1]:8765
        return host[1:host.find("]")] if "]" in host else host
    return host.rsplit(":", 1)[0] if host.count(":") == 1 else host


def host_ok(host_header):
    """Is this Host header one Jarvis expects? (An empty one is allowed: it can't be a rebinding attack.)"""
    if not host_check_on():
        return True
    name = _strip_port(host_header).rstrip(".")
    if not name:
        return True
    try:
        ipaddress.ip_address(name)
        return True  # rebinding needs a domain name, so plain addresses are fine
    except ValueError:
        pass
    import socket
    pc = socket.gethostname().lower()
    extra = {h.strip().lower() for h in os.getenv("JARVIS_ALLOWED_HOSTS", "").split(",") if h.strip()}
    return (name in {"localhost", pc, f"{pc}.local", f"{pc}.lan", f"{pc}.home"} | extra
            or name.endswith(".localhost") or name.endswith(".ts.net"))


def origin_ok(origin):
    """Is this browser Origin allowed? No origin (apps, scripts) and Jarvis's browser extension are; a web page is
    only if it's served from an expected host (i.e. the HUD itself)."""
    if not host_check_on() or not origin:
        return True
    from urllib.parse import urlsplit
    parts = urlsplit(origin)
    if parts.scheme in EXTENSION_SCHEMES:
        return True
    if parts.scheme not in ("http", "https"):
        return False  # "null" (a local file or sandboxed frame) and anything odd
    return host_ok(parts.netloc)


def kind(host):
    """'local' (this PC), 'tailscale' (encrypted tunnel), or 'wifi' (plain network: needs pairing)."""
    try:
        ip = ipaddress.ip_address((host or "").split("%")[0])
    except ValueError:
        return "wifi"
    if ip.is_loopback:
        return "local"
    if ip.version == 4 and ip in TAILSCALE:
        return "tailscale"
    if ip.version == 6 and ip.ipv4_mapped and ip.ipv4_mapped in TAILSCALE:
        return "tailscale"
    return "wifi"


FORWARDED = ("x-forwarded-for", "tailscale-user-login", "tailscale-user-name", "forwarded")


def connection_kind(host, headers):
    """Like kind(), but a request that Tailscale's secure address passed on (it arrives from 127.0.0.1 with
    forwarding headers) counts as 'tailscale', not as this PC."""
    k = kind(host)
    if k == "local" and any(h in {name.lower() for name in headers.keys()} for h in FORWARDED):
        return "tailscale"
    return k


def _load():
    try:
        return json.loads(DEVICES_FILE.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return {}


def _save(d):
    DEVICES_FILE.write_text(json.dumps(d, indent=1), encoding="utf-8")


def trusted(host, device=""):
    """May this connection go ahead without asking? Devices on Wi-Fi need an approved device id."""
    k = kind(host)
    if k != "wifi" or not pairing_on():
        return True
    with _lock:
        d = _load()
        if device and device in d:
            d[device]["ip"], d[device]["seen"] = host, int(time.time())
            _save(d)
            return True
    return False


def ip_paired(host):
    """For plain web requests from Wi-Fi: allowed if an approved device was last seen at this address."""
    if kind(host) != "wifi" or not pairing_on():
        return True
    return any(v.get("ip") == host for v in _load().values())


def approve(device, host, label=""):
    with _lock:
        d = _load()
        d[device] = {"ip": host, "label": label[:60], "approved": int(time.time()), "seen": int(time.time())}
        _save(d)


def forget_all():
    with _lock:
        _save({})


def listing():
    return [{"label": v.get("label") or "device", "ip": v.get("ip"), "approved": v.get("approved")}
            for v in _load().values()]
