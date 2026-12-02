"""The SETUP screen in the HUD: every part of Jarvis with a green/amber/red light, what's wrong in plain English,
and buttons that do the fiddly bits for you (save a key into .env, sign in to Google or Spotify, switch the local
voice on). It's the setup doctor with hands. Only the PC itself can change settings, never a phone.
"""
import json
import re
import threading
import webbrowser

from . import config, doctor

ENV_FILE = config.ROOT / ".env"

# Step-by-step guides for the parts that need a website visit first. Each step is plain text, or a link.
GUIDES = {
    "Gmail & Calendar": [
        "Optional: lets Jarvis read and draft emails and see your calendar. About 10 minutes, once.",
        {"text": "Open the Google Cloud console and create a project called Jarvis", "url": "https://console.cloud.google.com/projectcreate"},
        {"text": "Turn on the Gmail API", "url": "https://console.cloud.google.com/apis/library/gmail.googleapis.com"},
        {"text": "Turn on the Google Calendar API", "url": "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com"},
        {"text": "Set up the consent screen (External), add yourself as a test user", "url": "https://console.cloud.google.com/auth/branding"},
        {"text": "Create an OAuth client: type 'Desktop app', then download its JSON file", "url": "https://console.cloud.google.com/auth/clients"},
        "Drop that JSON file on the box below (or paste its contents), then press SIGN IN.",
    ],
    "Spotify": [
        "Optional: lets Jarvis play and control Spotify. About 5 minutes, once.",
        {"text": "Open the Spotify developer dashboard and create an app", "url": "https://developer.spotify.com/dashboard"},
        "Redirect URI: http://127.0.0.1:8888/callback   APIs used: Web API",
        "Copy the app's Client ID, paste it below, press SAVE, then SIGN IN.",
    ],
    "Telegram": [
        "Optional: chat with Jarvis and get alerts in Telegram. About 3 minutes.",
        {"text": "Open @BotFather in Telegram and send /newbot", "url": "https://t.me/BotFather"},
        "Paste the token it gives you below and press SAVE (it's stored only in the .env file on this PC).",
        "Then send your new bot any message: the first person to message it becomes its owner.",
    ],
    "Phone away from home": [
        "Optional: use Jarvis on your phone from anywhere, encrypted.",
        {"text": "Install Tailscale on this PC and sign in", "url": "https://tailscale.com/download/windows"},
        "Install Tailscale on your phone and sign in with the same account.",
        {"text": "Turn on HTTPS certificates (needed for the microphone on the phone)", "url": "https://login.tailscale.com/admin/dns"},
    ],
}

# What each row's buttons can do (shown by the HUD under the row)
ACTIONS = {
    "Gmail & Calendar": [{"id": "google_file", "label": "SAVE FILE", "input": "file", "placeholder": "Drop google_credentials.json here, or paste its contents"},
                         {"id": "google_connect", "label": "SIGN IN"}],
    "Spotify": [{"id": "spotify_id", "label": "SAVE", "input": "text", "placeholder": "Spotify Client ID"},
                {"id": "spotify_connect", "label": "SIGN IN"}],
    "Telegram": [{"id": "telegram_token", "label": "SAVE", "input": "password", "placeholder": "Bot token from @BotFather"}],
    "Voice": [{"id": "local_voice_on", "label": "ALL-LOCAL VOICE"}, {"id": "local_voice_off", "label": "ONLINE VOICE"},
              {"id": "kokoro_get", "label": "GET NATURAL VOICE"}],
    "Graphics card": [{"id": "gpu_models", "label": "DOWNLOAD MODELS"}, {"id": "gpu_pack", "label": "GPU SPEECH PACK"},
                      {"id": "designed_voice", "label": "DESIGNED VOICE (TRIAL)"}],
    "Start with Windows": [{"id": "autostart_on", "label": "START WITH WINDOWS"}, {"id": "autostart_off", "label": "DON'T"}],
    "Claude API": [{"id": "api_key", "label": "SAVE", "input": "password", "placeholder": "sk-ant-..."}],
}


def env_set(key, value):
    """Set KEY=value in .env, keeping every other line as it was (written with Python, as UTF-8)."""
    lines = ENV_FILE.read_text(encoding="utf-8").splitlines() if ENV_FILE.exists() else []
    out, done = [], False
    for line in lines:
        if re.match(rf"\s*{re.escape(key)}\s*=", line):
            if not done:
                out.append(f"{key}={value}")
                done = True
            continue
        out.append(line)
    if not done:
        out.append(f"{key}={value}")
    ENV_FILE.write_text("\n".join(out) + "\n", encoding="utf-8")


def status():
    """The rows for the SETUP screen."""
    rows = []
    for result in doctor.run(inside_jarvis=True):
        state, name, found, fix = result
        rows.append({"state": state, "name": name, "found": found, "fix": fix,
                     "guide": GUIDES.get(name, []), "actions": ACTIONS.get(name, [])})
    return rows


_busy = {}


def _background(name, fn):
    def run():
        try:
            fn()
            _busy[name] = "done"
        except Exception as e:
            _busy[name] = f"failed: {e}"
    _busy[name] = "running"
    threading.Thread(target=run, daemon=True).start()


def act(action, value=""):
    """Do one setup step. Returns a short message for the HUD."""
    value = (value or "").strip()
    if action == "google_file":
        try:
            data = json.loads(value)
        except ValueError:
            return "That isn't the JSON file from Google. Download it again from 'OAuth clients' and drop it here."
        if not ("installed" in data or "web" in data):
            return "That JSON isn't an OAuth client file. Make sure the client type is 'Desktop app'."
        (config.DATA_DIR / "google_credentials.json").write_text(json.dumps(data), encoding="utf-8")
        return "Saved. Now press SIGN IN: a Google page opens in your browser."
    if action == "google_connect":
        from . import google_tools
        _background("google", google_tools.connect)
        return "A Google sign-in page is opening in your browser. Sign in, allow access, then press CHECK AGAIN."
    if action == "spotify_id":
        if not re.fullmatch(r"[0-9a-f]{32}", value):
            return "A Spotify Client ID is 32 letters and numbers (0-9, a-f). Copy it again from the dashboard."
        env_set("JARVIS_SPOTIFY_CLIENT_ID", value)
        config.SPOTIFY_CLIENT_ID = value
        return "Saved. Now press SIGN IN."
    if action == "spotify_connect":
        from . import spotify_tools
        if not config.SPOTIFY_CLIENT_ID:
            return "Save the Client ID first."
        _background("spotify", spotify_tools.connect)
        return "A Spotify page is opening in your browser. Allow access, then press CHECK AGAIN."
    if action == "telegram_token":
        if not re.fullmatch(r"\d{6,12}:[A-Za-z0-9_\-]{30,}", value):
            return "That doesn't look like a bot token (numbers, a colon, then a long code). Copy it again from BotFather."
        env_set("JARVIS_TELEGRAM_TOKEN", value)
        return "Saved. Restart Jarvis (close it and run jarvis.bat) and then message your bot."
    if action == "api_key":
        if not re.fullmatch(r"sk-ant-[A-Za-z0-9_\-]{20,}", value):
            return "That doesn't look like a Claude API key (it starts with sk-ant-)."
        env_set("ANTHROPIC_API_KEY", value)
        return "Saved. Restart Jarvis to use the new key."
    if action == "kokoro_get":
        from . import voice
        return voice.install_kokoro()
    if action == "designed_voice":
        from . import designed_voice, gpu
        if not gpu.info():
            return "The designed voice needs an NVIDIA graphics card, and there isn't one on this PC."
        return designed_voice.install()
    if action in ("gpu_models", "gpu_pack"):
        from . import gpu
        if not gpu.info():
            return "There's no NVIDIA graphics card on this PC, so there's nothing to download."
        return gpu.install("models" if action == "gpu_models" else "pack")
    if action in ("autostart_on", "autostart_off"):
        from . import tools
        return tools.run("start_with_windows", {"on": action == "autostart_on"})[0]
    if action in ("local_voice_on", "local_voice_off"):
        from . import tools
        return tools.run("all_local_voice", {"on": action == "local_voice_on"})[0]
    if action == "open":
        if re.match(r"https://[a-z0-9.\-]+\.(google\.com|spotify\.com|tailscale\.com|t\.me|anthropic\.com)/", value + "/"):
            webbrowser.open(value)
            return "Opened in your browser."
        return "I only open the setup sites from this screen."
    return "Unknown step."
