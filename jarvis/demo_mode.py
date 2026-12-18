"""Guest / demo mode: for showing Jarvis to a friend, on a screen share or in a recording, without your private
life on screen. "Demo mode on" / "guest mode on"; "demo mode off" to go back.

While it's on:
- Jarvis forgets the current conversation and answers without your memories or recent conversations.
- Only harmless tools work (time, weather, news, holograms, pictures, music, the screen tools). Email, calendar, files,
  notes, memory, reminders, commands and anything that changes something are refused. This is enforced in
  tools.run, not just asked of the AI.
- The free instant answers are skipped (some read your reminders or notes).
- Alerts (emails, reminders, suggestions) are held back and shown when demo mode ends.
- The HUD clears the comms log, hides the agenda and activity panels, and shows a DEMO MODE badge.

It's meant for showing Jarvis off, not as a lock: anyone at the PC can say "demo mode off". It's not saved, so a
restart always comes back in normal mode.
"""
from . import tools
from .tools import B, tool

# Tools that can't change anything or show anything private
ALLOWED = {"get_datetime", "get_weather", "get_headlines", "show_hologram", "hologram_control", "show_image",
           "system_status", "take_screenshot", "whats_this", "media_control", "media_session", "spotify_play",
           "spotify_control", "show_me_where", "teach_next", "teach_stop", "run_simulation", "demo_mode"}

state = {"on": False}


def active():
    return state["on"]


def allowed(name):
    return not state["on"] or name in ALLOWED


@tool("Guest / demo mode, for showing Jarvis to someone or screen-sharing: hides personal data (memories, email, "
      "calendar, notes, files) and allows only harmless tools. For 'demo mode on/off', 'guest mode on/off'.",
      {"on": B("True to turn demo mode on, false to turn it off")}, ["on"])
def demo_mode(on):
    on = bool(on)
    if on == state["on"]:
        return "Demo mode is already on, sir." if on else "Demo mode is already off, sir."
    state["on"] = on
    if tools.ui:
        tools.ui.hud({"type": "demo", "on": on})
    if on:
        return ("Demo mode on. I'll keep your private things out of sight and stick to the safe tricks. Say 'demo mode "
                "off' when your guests have gone.")
    if tools.ui and hasattr(tools.ui, "flush_held"):
        tools.ui.flush_held()  # the alerts held back during the demo
    return "Demo mode off, sir. Everything's back to normal."
