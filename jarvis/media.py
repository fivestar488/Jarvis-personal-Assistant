"""Music and video control through Windows itself, for whatever is playing: Spotify, YouTube in a browser, VLC...

"Pause", "next track", "skip 10 seconds", "go back 30 seconds", "what's playing". It talks to the same media session
Windows uses for the volume pop-up, so it knows the song, the artist and which app is playing, and can jump
around inside a track. The HUD shows a small now-playing strip with buttons. No AI involved, so it's free.
(Needs the winrt-Windows.Media.Control package; without it, play/pause/next fall back to the media keys.)
"""
import asyncio
import threading
import time

from . import tools
from .tools import tool
from . import log

APP_NAMES = {"spotify": "Spotify", "chrome": "Chrome", "msedge": "Edge", "opera": "Opera", "firefox": "Firefox",
             "brave": "Brave", "vlc": "VLC", "zune": "Media Player", "microsoft.media": "Media Player",
             "applemusic": "Apple Music", "itunes": "iTunes"}


def _manager():
    from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as M
    return M


def _run(coro):
    return asyncio.run(coro)


def _app(aumid):
    a = (aumid or "").lower()
    return next((name for key, name in APP_NAMES.items() if key in a), (aumid or "an app").split(".")[0].split("!")[0])


async def _session():
    m = await _manager().request_async()
    return m.get_current_session()


async def _now():
    s = await _session()
    if not s:
        return None
    p = await s.try_get_media_properties_async()
    info = s.get_playback_info()
    tl = s.get_timeline_properties()
    status = {3: "stopped", 4: "playing", 5: "paused"}.get(int(info.playback_status), "idle")
    return {"title": p.title or "", "artist": p.artist or p.album_artist or "", "app": _app(s.source_app_user_model_id),
            "status": status, "position": int(tl.position.total_seconds()) if tl.position else 0,
            "length": int(tl.end_time.total_seconds()) if tl.end_time else 0,
            "can_seek": bool(info.controls.is_playback_position_enabled)}


def now_playing():
    """What's playing (or paused) right now, as a dict, or None. Never raises."""
    try:
        return _run(_now())
    except Exception:
        return None


def _clock(sec):
    return f"{sec // 60}:{sec % 60:02d}"


def describe(np=None):
    np = np or now_playing()
    if not np or not np["title"]:
        return None
    who = f" by {np['artist']}" if np["artist"] else ""
    where = f" in {np['app']}" if np["app"] else ""
    state = "" if np["status"] == "playing" else f" ({np['status']})"
    pos = f", {_clock(np['position'])} of {_clock(np['length'])}" if np["length"] else ""
    return f"{np['title']}{who}{where}{state}{pos}."


async def _do(action, seconds=0):
    s = await _session()
    if not s:
        return False
    if action == "seek":
        tl = s.get_timeline_properties()
        pos = tl.position.total_seconds()
        if int(s.get_playback_info().playback_status) == 4 and tl.last_updated_time:  # playing: the report is a bit old
            import datetime as dt
            pos += max(0, (dt.datetime.now(dt.timezone.utc) - tl.last_updated_time).total_seconds())
        target = max(0, pos + seconds)
        if tl.end_time and tl.end_time.total_seconds():
            target = min(target, tl.end_time.total_seconds() - 1)
        return await s.try_change_playback_position_async(int(target * 10_000_000))  # 100-nanosecond units
    fn = {"playpause": s.try_toggle_play_pause_async, "play": s.try_play_async, "pause": s.try_pause_async,
          "next": s.try_skip_next_async, "previous": s.try_skip_previous_async, "stop": s.try_stop_async}[action]
    return await fn()


def control(action, seconds=0):
    """Play/pause/next/previous/stop/seek. Falls back to the keyboard's media keys when the session API can't."""
    try:
        if _run(_do(action, seconds)):
            threading.Timer(0.6, push_now_playing).start()
            return True
    except Exception as _e:
        log.quiet(_e)
    if action in ("playpause", "play", "pause", "next", "previous", "stop"):
        import pyautogui
        pyautogui.press({"playpause": "playpause", "play": "playpause", "pause": "playpause", "next": "nexttrack",
                         "previous": "prevtrack", "stop": "stop"}[action])
        threading.Timer(0.6, push_now_playing).start()
        return True
    return False


def seek(seconds):
    np = now_playing()
    if not np:
        return "Nothing's playing, sir."
    if not np["can_seek"]:
        return f"{np['app']} doesn't let me jump around in this one, sir."
    if not control("seek", seconds):
        return "That didn't take, sir."
    word = "Forward" if seconds > 0 else "Back"
    return f"{word} {abs(seconds)} seconds."


@tool("What's playing on the PC (any app: Spotify, YouTube in a browser, VLC...), or control it: play, pause, "
      "next, previous, stop, or jump forward/back a number of seconds inside the track.",
      {"action": {"type": "string", "enum": ["now_playing", "play", "pause", "playpause", "next", "previous", "stop", "seek"]},
       "seconds": {"type": "integer", "description": "For seek: seconds to jump, negative to go back"}}, ["action"])
def media_session(action, seconds=0):
    if action == "now_playing":
        return describe() or "Nothing's playing right now, sir."
    if action == "seek":
        return seek(int(seconds or 10))
    if not control(action):
        return "Nothing's playing to control, sir."
    return {"play": "Playing.", "pause": "Paused.", "playpause": "Done.", "next": "Skipping.",
            "previous": "Going back a track.", "stop": "Stopped."}[action]


# ---------- the HUD's now-playing strip ----------

_last = {"key": None}


def push_now_playing(force=False):
    np = now_playing()
    key = None if not np else (np["title"], np["artist"], np["status"], np["app"])
    if key == _last["key"] and not force:
        return
    _last["key"] = key
    hud = getattr(tools.ui, "hud", None)
    if hud:
        hud({"type": "nowplaying", **(np or {"title": "", "status": "none"})})


def start():
    def loop():
        while True:
            try:
                push_now_playing()
            except Exception as _e:
                log.quiet(_e)
            time.sleep(3)
    threading.Thread(target=loop, daemon=True, name="now-playing").start()
