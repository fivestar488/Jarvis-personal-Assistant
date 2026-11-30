"""Start Jarvis when you sign in to Windows ("start Jarvis with Windows", or the SETUP screen).

It puts a shortcut to jarvis.bat in your Startup folder, set to open minimised, so Jarvis is waiting with the HUD
when you sign in. "Don't start Jarvis with Windows" removes it. Nothing else on the PC is changed.
"""
import os
from pathlib import Path

from . import config
from .tools import tool

STARTUP = Path(os.environ.get("APPDATA", "")) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"
LINK = STARTUP / "JARVIS.lnk"


def enabled():
    return LINK.exists()


def enable():
    import comtypes
    import comtypes.client
    comtypes.CoInitialize()
    try:
        shell = comtypes.client.CreateObject("WScript.Shell", dynamic=True)
        link = shell.CreateShortcut(str(LINK))
        link.TargetPath = str(config.ROOT / "jarvis.bat")
        link.WorkingDirectory = str(config.ROOT)
        link.WindowStyle = 7  # minimised: just the HUD appears
        link.Description = "Start J.A.R.V.I.S."
        icon = config.ROOT / "web" / "icon.ico"
        if icon.exists():
            link.IconLocation = str(icon)
        link.Save()
    finally:
        comtypes.CoUninitialize()
    return LINK.exists()


def disable():
    LINK.unlink(missing_ok=True)
    return not LINK.exists()


@tool("Start Jarvis automatically when he signs in to Windows, or stop doing that.", {"on": {"type": "boolean"}}, ["on"])
def start_with_windows(on):
    if on:
        if enable():
            return ("Done, sir. I'll start by myself when you sign in to Windows, and if I ever crash I'll restart "
                    "and tell you why.")
        return "I couldn't add myself to the Startup folder, sir."
    disable()
    return "Very good. I won't start with Windows any more; double-click jarvis.bat when you want me."
