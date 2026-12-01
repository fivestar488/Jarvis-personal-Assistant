"""Presence: Jarvis knows when you sit down and when you walk away (opt-in; "learn my face", then "presence on").

- Sit down after a while away: "Welcome back, sir."
- Walk away (no face for JARVIS_WALKAWAY_LOCK seconds, default 90): the PC locks. 0 = never lock.
- Someone else sits down while you're away: the HUD hides the conversation and private panels until you're back.

It uses two small OpenCV models on this PC (YuNet finds faces, MIT licence; SFace recognises yours, Apache-2.0).
Your face is stored only as a list of numbers in data/face.json, never a photo, and never leaves the PC.
Face recognition is easy to fool with a photo, so it is NEVER used to approve anything: it only greets, locks and
hides. "Forget my face" deletes it; "presence off" stops the camera.

The camera: when the HUD's hand tracking is using the webcam, the HUD sends a small picture every couple of
seconds instead (Windows usually lets only one app use a webcam at a time). Security mode takes priority.
"""
import ctypes
import json
import os
import threading
import time
import urllib.request

from . import config, log, tools
from .tools import tool

MODEL_DIR = os.path.join(os.environ.get("LOCALAPPDATA", ""), "JarvisVoice")
MODELS = {"face_detection_yunet_2023mar.onnx": "https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx",
          "face_recognition_sface_2021dec.onnx": "https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx"}
FACE_FILE = config.DATA_DIR / "face.json"
ON_FILE = config.DATA_DIR / "presence-on"
MATCH = 0.40            # SFace cosine score: above this it's you (OpenCV's suggested threshold is 0.363)
GREET_AFTER = 180       # seconds away before a "welcome back"
_s = {"det": None, "rec": None, "owner": None, "seen_owner": 0.0, "seen_any": 0.0, "here": False,
      "stranger": False, "locked_at": 0.0, "hud_camera": False, "hud_frame_at": 0.0, "thread": None}
_lock = threading.Lock()
_stop = threading.Event()


def lock_after():
    return int(os.getenv("JARVIS_WALKAWAY_LOCK", "90") or 0)


def enabled():
    return ON_FILE.exists()


def _models():
    import cv2
    if _s["det"] is None:
        os.makedirs(MODEL_DIR, exist_ok=True)
        for name, url in MODELS.items():
            path = os.path.join(MODEL_DIR, name)
            if not os.path.exists(path):
                req = urllib.request.Request(url, headers={"User-Agent": "JARVIS-desktop-assistant/1.0 (open-source personal assistant)"})
                with urllib.request.urlopen(req, timeout=120) as r, open(path + ".part", "wb") as f:
                    f.write(r.read())
                os.replace(path + ".part", path)
        _s["det"] = cv2.FaceDetectorYN.create(os.path.join(MODEL_DIR, "face_detection_yunet_2023mar.onnx"), "", (320, 240), 0.8)
        _s["rec"] = cv2.FaceRecognizerSF.create(os.path.join(MODEL_DIR, "face_recognition_sface_2021dec.onnx"), "")
    return _s["det"], _s["rec"]


def faces(frame):
    """[(feature vector, face box)] for each face in a BGR frame, biggest first."""
    det, rec = _models()
    h, w = frame.shape[:2]
    det.setInputSize((w, h))
    _, found = det.detect(frame)
    out = []
    for f in (found if found is not None else []):
        aligned = rec.alignCrop(frame, f)
        out.append((rec.feature(aligned), f[:4]))
    out.sort(key=lambda x: -(x[1][2] * x[1][3]))
    return out


def _owner():
    if _s["owner"] is None and FACE_FILE.exists():
        import numpy as np
        _s["owner"] = np.array(json.loads(FACE_FILE.read_text(encoding="utf-8"))["feature"], dtype=np.float32)
    return _s["owner"]


def is_owner(feature):
    owner = _owner()
    if owner is None:
        return False
    _, rec = _models()
    return rec.match(owner.reshape(1, -1), feature, 0) >= MATCH  # 0 = cosine similarity


def _hud(event):
    return bool(tools.ui and hasattr(tools.ui, "hud") and tools.ui.hud(event))


def look(frame, now=None):
    """Update who's at the desk from one camera frame, and act on changes."""
    now = now or time.time()
    found = faces(frame)
    owner_here = any(is_owner(f) for f, _ in found)
    with _lock:
        was_away = now - _s["seen_owner"] if _s["seen_owner"] else None
        if found:
            _s["seen_any"] = now
        if owner_here:
            if was_away is not None and was_away > GREET_AFTER and tools.ui:
                tools.ui.announce(f"Welcome back, {config.USER_NAME}.", level="note")
            _s["seen_owner"], _s["here"] = now, True
            if _s["stranger"]:
                _s["stranger"] = False
                _hud({"type": "privacy", "hide": False})
        elif found and not _s["stranger"]:  # someone who isn't you, and you're not here
            _s["stranger"] = True
            _hud({"type": "privacy", "hide": True})
        away = now - _s["seen_owner"] if _s["seen_owner"] else 0
        if _s["here"] and not owner_here and lock_after() and away > lock_after() and now - _s["locked_at"] > 300:
            _s["here"], _s["locked_at"] = False, now
            ctypes.windll.user32.LockWorkStation()
    return {"faces": len(found), "owner": owner_here}


def hud_frame(jpeg_bytes):
    """A small picture from the HUD (while its hand tracking has the webcam)."""
    if not enabled() or not jpeg_bytes:
        return
    import cv2
    import numpy as np
    frame = cv2.imdecode(np.frombuffer(jpeg_bytes, np.uint8), cv2.IMREAD_COLOR)
    if frame is not None:
        _s["hud_frame_at"] = time.time()
        try:
            look(frame)
        except Exception as e:
            log.quiet(e)


def set_hud_camera(busy):
    _s["hud_camera"] = bool(busy)


def _loop():
    import cv2
    from . import security
    cam = None
    try:
        while not _stop.wait(2):
            busy = _s["hud_camera"] or security.running() or time.time() - _s["hud_frame_at"] < 6
            if busy:
                if cam is not None:
                    cam.release()
                    cam = None
                continue
            if cam is None:
                cam = cv2.VideoCapture(config.CAMERA_INDEX, cv2.CAP_DSHOW)
                cam.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
                cam.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
            ok, frame = cam.read()
            if ok:
                try:
                    look(frame)
                except Exception as e:
                    log.quiet(e)
    finally:
        if cam is not None:
            cam.release()


def start():
    if not enabled() or (_s["thread"] and _s["thread"].is_alive()) or _owner() is None:
        return
    _stop.clear()
    _s["thread"] = threading.Thread(target=_loop, daemon=True, name="presence")
    _s["thread"].start()


def learn(frames=None):
    """Remember his face from a few camera pictures (the average of up to 8 clear, single-face frames)."""
    import cv2
    import numpy as np
    feats = []
    if frames is None:
        cam = cv2.VideoCapture(config.CAMERA_INDEX, cv2.CAP_DSHOW)
        try:
            for _ in range(40):
                ok, frame = cam.read()
                if not ok:
                    continue
                found = faces(frame)
                if len(found) == 1:
                    feats.append(found[0][0])
                if len(feats) >= 8:
                    break
                time.sleep(0.15)
        finally:
            cam.release()
    else:
        feats = [faces(f)[0][0] for f in frames if len(faces(f)) == 1]
    if len(feats) < 3:
        return None
    mean = np.mean(np.vstack(feats), axis=0)
    FACE_FILE.write_text(json.dumps({"feature": mean.astype(float).tolist(), "frames": len(feats)}), encoding="utf-8")
    _s["owner"] = None
    return len(feats)


@tool("Presence (opt-in, needs the webcam): 'learn' his face, turn presence 'on' (greets him when he sits down, "
      "locks the PC when he walks away, hides private panels if someone else sits down) or 'off', 'status', or "
      "'forget' his face. Never used to approve anything.",
      {"action": {"type": "string", "enum": ["learn", "on", "off", "status", "forget"]}}, ["action"])
def presence(action):
    if action == "learn":
        if tools.ui and hasattr(tools.ui, "hud") and _s["hud_camera"]:
            return "Turn hand control off for a moment so I can use the camera, then ask again, sir."
        n = learn()
        if not n:
            return "I couldn't get a clear look at you, sir. Face the camera in good light, alone, and try again."
        return (f"Got it: I'll know you now ({n} clear looks, stored only as numbers on this PC). Say 'presence on' "
                "and I'll greet you and lock the PC when you walk away.")
    if action == "on":
        if not FACE_FILE.exists():
            return "First say 'learn my face', sir, so I know who you are."
        ON_FILE.touch()
        start()
        _hud({"type": "holo", "action": "presence", "on": True})
        lock = f"lock the PC {lock_after()} seconds after you walk away" if lock_after() else "not lock the PC"
        return f"Presence on, sir. I'll greet you when you sit down and {lock}."
    if action == "off":
        ON_FILE.unlink(missing_ok=True)
        _stop.set()
        _hud({"type": "holo", "action": "presence", "on": False})
        _hud({"type": "privacy", "hide": False})
        return "Presence off. The camera's free."
    if action == "forget":
        ON_FILE.unlink(missing_ok=True)
        _stop.set()
        FACE_FILE.unlink(missing_ok=True)
        _s["owner"] = None
        return "Forgotten, sir. Your face data is deleted."
    if not enabled():
        return "Presence is off." + ("" if FACE_FILE.exists() else " I haven't learned your face yet.")
    ago = time.time() - _s["seen_owner"] if _s["seen_owner"] else None
    return f"Presence is on. I last saw you {int(ago)} seconds ago." if ago is not None else "Presence is on; I haven't seen you yet."
