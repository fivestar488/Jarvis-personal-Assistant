"""'Put that on the desk': a window, a snip, a picture or a PDF page floats on the HUD as a glass card.

- "Put that on the desk" / "put Chrome on the desk": a snapshot of the window you were just using (or the one you
  name), even if the HUD is covering it.
- "Put my clipboard on the desk": whatever you last snipped with Win+Shift+S (or copied as a picture).
- "Put my screen on the desk": the whole screen.
- "Put page 3 of the budget PDF on the desk": a page of a PDF, or any picture file, by name.
The card can be grabbed, stretched, spotlighted or thrown in the bin like any other picture. Nothing is sent to
Claude unless you ask a question about it ("put that on the desk and tell me what the total is").
"""
import base64
import ctypes
import ctypes.wintypes as wt
import io
import os
import re
from pathlib import Path

from . import hologram, tools
from .tools import S, tool

user32 = ctypes.WinDLL("user32", use_last_error=True)  # our own copies, so the handle types below stay local
gdi32 = ctypes.WinDLL("gdi32")
for _f in ("GetTopWindow", "GetWindow", "GetWindowDC"):
    getattr(user32, _f).restype = wt.HANDLE
for _f, _a in (("GetWindow", [wt.HANDLE, wt.UINT]), ("IsWindowVisible", [wt.HANDLE]), ("IsIconic", [wt.HANDLE]),
               ("GetWindowTextLengthW", [wt.HANDLE]), ("GetWindowTextW", [wt.HANDLE, wt.LPWSTR, ctypes.c_int]),
               ("GetWindowRect", [wt.HANDLE, ctypes.POINTER(wt.RECT)]), ("GetWindowLongW", [wt.HANDLE, ctypes.c_int]),
               ("GetWindowThreadProcessId", [wt.HANDLE, ctypes.POINTER(wt.DWORD)]), ("GetWindowDC", [wt.HANDLE]),
               ("PrintWindow", [wt.HANDLE, wt.HANDLE, wt.UINT]), ("ReleaseDC", [wt.HANDLE, wt.HANDLE])):
    getattr(user32, _f).argtypes = _a
for _f in ("CreateCompatibleDC", "CreateCompatibleBitmap", "SelectObject"):
    getattr(gdi32, _f).restype = wt.HANDLE
gdi32.CreateCompatibleDC.argtypes = [wt.HANDLE]
gdi32.CreateCompatibleBitmap.argtypes = [wt.HANDLE, ctypes.c_int, ctypes.c_int]
gdi32.SelectObject.argtypes = [wt.HANDLE, wt.HANDLE]
gdi32.DeleteObject.argtypes = [wt.HANDLE]
gdi32.DeleteDC.argtypes = [wt.HANDLE]
gdi32.GetDIBits.argtypes = [wt.HANDLE, wt.HANDLE, wt.UINT, wt.UINT, ctypes.c_void_p, ctypes.c_void_p, wt.UINT]
SKIP_TITLES = ("jarvis", "j.a.r.v.i.s", "program manager", "windows input experience", "settings")


def _title(hwnd):
    n = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(n + 1)
    user32.GetWindowTextW(hwnd, buf, n + 1)
    return buf.value


def _app(hwnd):
    import psutil
    pid = wt.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    try:
        return psutil.Process(pid.value).name().replace(".exe", "").lower()
    except Exception:
        return ""


def _windows():
    """Visible, normal top-level windows, front to back (z-order)."""
    out = []
    GW_HWNDNEXT = 2
    hwnd = user32.GetTopWindow(None)
    while hwnd:
        if user32.IsWindowVisible(hwnd) and not user32.IsIconic(hwnd):
            title = _title(hwnd)
            r = wt.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(r))
            ex = user32.GetWindowLongW(hwnd, -20)  # GWL_EXSTYLE
            if title and r.right - r.left > 200 and r.bottom - r.top > 150 and not ex & 0x80:  # not a tool window
                out.append((hwnd, title))
        hwnd = user32.GetWindow(hwnd, GW_HWNDNEXT)
    return out


def _pick(name=""):
    """The window he means: one named (app or title words), else the frontmost that isn't Jarvis itself."""
    name = (name or "").lower().strip()
    for hwnd, title in _windows():
        t = title.lower()
        if any(s in t for s in SKIP_TITLES):
            continue
        if not name or name in t or name == _app(hwnd) or name in _app(hwnd):
            return hwnd, title
    return None, None


def _grab_window(hwnd):
    """The window's own pixels, even when other windows (the HUD) are on top of it."""
    from PIL import Image
    r = wt.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    w, h = r.right - r.left, r.bottom - r.top
    hdc = user32.GetWindowDC(hwnd)
    mem = gdi32.CreateCompatibleDC(hdc)
    bmp = gdi32.CreateCompatibleBitmap(hdc, w, h)
    gdi32.SelectObject(mem, bmp)
    try:
        ok = user32.PrintWindow(hwnd, mem, 2)  # PW_RENDERFULLCONTENT: works for browsers and modern apps
        if not ok:
            return None

        class BITMAPINFOHEADER(ctypes.Structure):
            _fields_ = [("biSize", wt.DWORD), ("biWidth", wt.LONG), ("biHeight", wt.LONG), ("biPlanes", wt.WORD),
                        ("biBitCount", wt.WORD), ("biCompression", wt.DWORD), ("biSizeImage", wt.DWORD),
                        ("biXPelsPerMeter", wt.LONG), ("biYPelsPerMeter", wt.LONG), ("biClrUsed", wt.DWORD),
                        ("biClrImportant", wt.DWORD)]
        bi = BITMAPINFOHEADER(ctypes.sizeof(BITMAPINFOHEADER), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)
        buf = ctypes.create_string_buffer(w * h * 4)
        gdi32.GetDIBits(mem, bmp, 0, h, buf, ctypes.byref(bi), 0)
        img = Image.frombuffer("RGB", (w, h), buf, "raw", "BGRX", 0, 1)
        if img.getextrema() in (((0, 0), (0, 0), (0, 0)),):  # all black: the app refused to draw itself
            return None
        return img
    finally:
        gdi32.DeleteObject(bmp)
        gdi32.DeleteDC(mem)
        user32.ReleaseDC(hwnd, hdc)


def _pdf_page(path, page):
    import pypdfium2 as pdfium
    pdf = pdfium.PdfDocument(str(path))
    try:
        n = len(pdf)
        page = max(1, min(n, int(page or 1)))
        return pdf[page - 1].render(scale=1.6).to_pil(), page, n
    finally:
        pdf.close()


def _find_file(name):
    p = Path(os.path.expandvars(os.path.expanduser(name.strip('"'))))
    if p.is_file():
        return p
    found = hologram.find_local_image(name)
    if found:
        return found
    words = [w for w in re.findall(r"[a-z0-9]+", name.lower()) if w not in {"the", "a", "my", "pdf", "file", "page"}]
    if not words:
        return None
    home = Path.home()
    for folder in (home / "Desktop", home / "Downloads", home / "Documents", home / "OneDrive" / "Documents",
                   home / "OneDrive" / "Desktop"):
        if not folder.is_dir():
            continue
        for f in sorted(folder.rglob("*.pdf"), key=lambda f: -f.stat().st_mtime)[:400]:
            try:
                if f.stat().st_file_attributes & 0x400000:  # OneDrive online-only: would download
                    continue
            except (OSError, AttributeError):
                pass
            if all(w in f.stem.lower() for w in words):
                return f
    return None


def _data_url(img):
    img = img.convert("RGB")
    img.thumbnail((1800, 1800))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=86)
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode(), out.getvalue()


@tool("Put something on the HUD's desk as a glass picture card he can move, stretch, spotlight or bin: 'window' (the "
      "window he was just using, or the app/title in name), 'clipboard' (a snip from Win+Shift+S or a copied picture), "
      "'screen' (the whole screen), or 'file' (a picture or PDF by name or path; page for PDFs). Use for 'put that on "
      "the desk', 'show this on the holodesk', 'put my snip up'. If he asks something about it, put the question in "
      "question and you'll get to see it.",
      {"what": {"type": "string", "enum": ["window", "clipboard", "screen", "file"]},
       "name": S("For window: an app or words from its title. For file: a path or words from its name"),
       "page": {"type": "integer", "description": "For a PDF: the page number (default 1)"},
       "question": S("Only if he asked something about it")}, ["what"])
def put_on_desk(what="window", name="", page=1, question=""):
    from PIL import ImageGrab
    title, credit = "", ""
    try:
        if what == "clipboard":
            img = ImageGrab.grabclipboard()
            if isinstance(img, list) and img:  # files copied in Explorer
                return put_on_desk("file", img[0], page, question)
            if img is None:
                return "There's no picture on the clipboard, sir. Snip something with Windows+Shift+S first."
            title, credit = "Snip", "clipboard"
        elif what == "screen":
            img = ImageGrab.grab(all_screens=False)
            title, credit = "Screen", "this PC"
        elif what == "file":
            path = _find_file(name or "")
            if not path:
                return f"I couldn't find {name or 'that file'} on the Desktop, Downloads, Documents or Pictures, sir."
            if path.suffix.lower() == ".pdf":
                img, page, n = _pdf_page(path, page)
                title, credit = f"{path.stem}", f"page {page} of {n}"
            else:
                from PIL import Image
                img = Image.open(path)
                title, credit = path.stem, path.parent.name
        else:
            hwnd, wtitle = _pick(name)
            if not hwnd:
                return f"I can't see a window{' called ' + name if name else ''} to put on the desk, sir."
            img = _grab_window(hwnd)
            if img is None:  # the app won't draw itself off-screen: bring it forward and photograph the screen
                r = wt.RECT()
                user32.GetWindowRect(hwnd, ctypes.byref(r))
                img = ImageGrab.grab(bbox=(r.left, r.top, r.right, r.bottom), all_screens=True)
            title, credit = re.sub(r"\s*[-–—|]\s*[^-–—|]+$", "", wtitle)[:60] or wtitle[:60], "window"
    except ModuleNotFoundError:
        return "PDF pages need one more piece: run setup again (or 'pip install pypdfium2') and try again."
    except Exception as e:
        return f"I couldn't capture that, sir: {e}"
    url, jpeg = _data_url(img)
    if not hologram._send({"action": "image", "images": [{"src": url, "title": title, "credit": credit}], "replace": False}):
        return "The desk needs the HUD open. Start Jarvis with jarvis.bat."
    if question:
        return tools._image_result(jpeg, f"It's on the desk ({title}). His question: {question}")
    return f"On the desk, sir: {title}."
