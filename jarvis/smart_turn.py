"""Knowing when you've finished talking: Smart Turn v3 (pipecat-ai, BSD-2-Clause), an 8 MB model on this PC.

When you pause, Jarvis's own listening (the local voice / Whisper / Moonshine path in the HUD) used to wait a fixed
0.95 s and then assume you were done, so a thinking pause ("remind me to call, um...") cut you off. Now, after a
short pause, it asks this model whether the way you sounded (the tone, not the words) was the end of a sentence:
- finished: your words are sent straight away (sooner than before);
- mid-thought: it waits up to about 2 seconds for you to carry on.
It runs on the PC in a few hundred milliseconds. The model downloads once (8 MB) the first time it's needed.
JARVIS_SMART_TURN=off goes back to the fixed pause.
"""
import os
import threading
import urllib.request

from . import log

MODEL_URL = "https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/main/smart-turn-v3.2-cpu.onnx"
MODEL = os.path.join(os.environ.get("LOCALAPPDATA", ""), "JarvisVoice", "smart-turn-v3.2-cpu.onnx")
SAMPLES = 8 * 16000
_state = {"session": None, "fe": None, "loading": False, "failed": False}
_lock = threading.Lock()


def enabled():
    return os.getenv("JARVIS_SMART_TURN", "on").strip().lower() not in ("off", "0", "false", "no")


def _load():
    try:
        if not os.path.exists(MODEL):
            os.makedirs(os.path.dirname(MODEL), exist_ok=True)
            req = urllib.request.Request(MODEL_URL, headers={"User-Agent": "JARVIS-desktop-assistant/1.0 (open-source personal assistant)"})
            with urllib.request.urlopen(req, timeout=60) as r, open(MODEL + ".part", "wb") as f:
                f.write(r.read())
            os.replace(MODEL + ".part", MODEL)
        import onnxruntime as ort
        from faster_whisper.feature_extractor import FeatureExtractor
        so = ort.SessionOptions()
        so.inter_op_num_threads = 1
        so.intra_op_num_threads = 2
        session = ort.InferenceSession(MODEL, sess_options=so, providers=["CPUExecutionProvider"])
        fe = FeatureExtractor(feature_size=80, sampling_rate=16000, hop_length=160, chunk_length=8, n_fft=400)
        _state.update(session=session, fe=fe)
    except Exception as e:
        _state["failed"] = True
        log.quiet(e)
    finally:
        _state["loading"] = False


def ready():
    """True once the model is loaded; starts loading it (in the background) the first time it's asked."""
    if not enabled() or _state["failed"]:
        return False
    if _state["session"] is None and not _state["loading"]:
        _state["loading"] = True
        threading.Thread(target=_load, daemon=True, name="smart-turn").start()
    return _state["session"] is not None


def features(audio):
    """The last 8 s of 16 kHz audio as the model's input: Whisper-style log-mel features, 80 x 800 (checked to match
    the reference implementation's WhisperFeatureExtractor to within 1e-7)."""
    import numpy as np
    a = np.asarray(audio, dtype=np.float32)[-SAMPLES:]
    a = (a - a.mean()) / np.sqrt(a.var() + 1e-7)
    a = np.pad(a, (0, SAMPLES - len(a)))
    f = _state["fe"](a, padding=0)[:, :800]
    if f.shape[1] < 800:
        f = np.pad(f, ((0, 0), (0, 800 - f.shape[1])))
    return f[None].astype(np.float32)


def probability(pcm):
    """16 kHz mono 16-bit PCM -> the chance (0-1) that the speaker has finished, or None if not available."""
    import numpy as np
    if not ready():
        return None
    audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768
    if len(audio) < 16000 * 0.3:
        return None
    with _lock:
        return float(_state["session"].run(None, {"input_features": features(audio)})[0][0][0])
