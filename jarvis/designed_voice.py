"""An original Jarvis-style voice, designed from a written description (Qwen3-TTS, Apache-2.0). TRIAL, GPU only.

You describe a voice in words; Qwen3-TTS's VoiceDesign model creates a brand-new voice to match. It is NOT a copy of
any actor: descriptions that name a real person or a film character are refused. How it works:
  1. "Design my voice" (once): the 1.7B VoiceDesign model speaks a sample sentence in the described voice; the
     sample is saved in data/designed-voice/ and the big model is unloaded.
  2. From then on the small 0.6B "Base" model speaks everything in that same voice, using the sample as its
     reference. Small enough (~1.5 GB) to share an 8 GB card with the offline brain.
It needs an NVIDIA card, PyTorch with CUDA and the qwen-tts package (SETUP > Graphics card > DESIGNED VOICE).
When it's ready, the all-local voice uses it ahead of Kokoro and the Windows voice. "Use the normal voice" or
deleting data/designed-voice/ goes back.
"""
import io
import json
import os
import re
import threading

from . import config, log
from .tools import S, tool

FOLDER = config.DATA_DIR / "designed-voice"
DESIGN_MODEL = "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign"
SPEAK_MODEL = "Qwen/Qwen3-TTS-12Hz-0.6B-Base"
DEFAULT_DESCRIPTION = ("A calm, dry, mature British man in his fifties with a refined southern English accent. A warm, "
                       "low, smooth voice; measured and unhurried; precise diction; quietly witty and unfailingly polite, "
                       "like a composed, seasoned butler.")
SAMPLE_TEXT = ("Good evening, sir. All systems are online, your schedule is clear, and I've taken the liberty of "
               "preparing a summary of today's messages.")
NOT_ALLOWED = re.compile(r"\b(paul bettany|bettany|tony stark|iron ?man|marvel|avengers|the movie|the film|like jarvis|"
                         r"sound(?:s|ing)? like|impersonat|imitat|clone)\b", re.I)
_s = {"model": None, "prompt": None, "loading": False, "failed": None}
_lock = threading.Lock()
PIP = ["qwen-tts", "soundfile"]
TORCH_CUDA = ["torch", "--index-url", "https://download.pytorch.org/whl/cu124"]


def installed():
    try:
        import qwen_tts  # noqa: F401
        import torch
        return torch.cuda.is_available()
    except Exception:
        return False


def designed():
    return (FOLDER / "sample.wav").exists() and (FOLDER / "voice.json").exists()


def check_description(text):
    """None if fine, else why not: the voice must be original, never someone real or a film character."""
    if NOT_ALLOWED.search(text or ""):
        return ("I can only design an original voice, sir: describe how it should sound (age, accent, tone, pace), "
                "without naming a real person or a film character.")
    return None


def _attn():
    try:
        import flash_attn  # noqa: F401
        return "flash_attention_2"
    except Exception:
        return "sdpa"


def _load(name):
    import torch
    from qwen_tts import Qwen3TTSModel
    return Qwen3TTSModel.from_pretrained(name, device_map="cuda:0", dtype=torch.bfloat16, attn_implementation=_attn())


def design(description=DEFAULT_DESCRIPTION):
    """Step 1, once: make the voice from the description and save its sample."""
    import soundfile as sf
    import torch
    problem = check_description(description)
    if problem:
        return problem
    model = _load(DESIGN_MODEL)
    try:
        wavs, sr = model.generate_voice_design(text=SAMPLE_TEXT, language="English", instruct=description)
    finally:
        del model
        torch.cuda.empty_cache()
    FOLDER.mkdir(parents=True, exist_ok=True)
    sf.write(str(FOLDER / "sample.wav"), wavs[0], sr)
    (FOLDER / "voice.json").write_text(json.dumps({"description": description, "text": SAMPLE_TEXT, "rate": sr}),
                                       encoding="utf-8")
    _s.update(model=None, prompt=None, failed=None)
    return "ready"


def _ready():
    """The small model and the voice prompt, loaded once (in the caller's thread)."""
    with _lock:
        if _s["model"] is None:
            import soundfile as sf
            meta = json.loads((FOLDER / "voice.json").read_text(encoding="utf-8"))
            audio, sr = sf.read(str(FOLDER / "sample.wav"), dtype="float32")
            model = _load(SPEAK_MODEL)
            _s["prompt"] = model.create_voice_clone_prompt(ref_audio=(audio, sr), ref_text=meta["text"])
            _s["model"] = model
        return _s["model"], _s["prompt"]


def usable():
    return designed() and installed() and not _s["failed"]


def speak(text):
    """Text -> WAV bytes in the designed voice, or None if it isn't available."""
    if not usable():
        return None
    try:
        import numpy as np
        import wave
        model, prompt = _ready()
        wavs, sr = model.generate_voice_clone(text=text, language="English", voice_clone_prompt=prompt)
        pcm = (np.clip(np.asarray(wavs[0], dtype=np.float32), -1, 1) * 32767).astype("<i2").tobytes()
        out = io.BytesIO()
        with wave.open(out, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(int(sr))
            w.writeframes(pcm)
        return out.getvalue()
    except Exception as e:
        _s["failed"] = str(e)
        log.quiet(e)
        return None


_job = {"state": None}


def install():
    """Download PyTorch with CUDA and qwen-tts (several GB), in the background."""
    import subprocess
    import sys
    if _job["state"] == "running":
        return "Already installing, sir."

    def run():
        try:
            subprocess.run([sys.executable, "-m", "pip", "install", *TORCH_CUDA], check=True)
            subprocess.run([sys.executable, "-m", "pip", "install", *PIP], check=True)
            _job["state"] = "done"
        except Exception as e:
            _job["state"] = f"failed: {e}"
            log.quiet(e)
    _job["state"] = "running"
    threading.Thread(target=run, daemon=True, name="designed-voice-install").start()
    return ("Installing the designed-voice pack (about 3 GB). When it's done, restart me and say 'design my voice'.")


@tool("The designed voice (trial, needs an NVIDIA GPU): 'design' an original voice from a description of how it "
      "should sound (never a real person or film character), check its 'status', or 'remove' it to go back to the "
      "normal voice.",
      {"action": {"type": "string", "enum": ["design", "status", "remove"]},
       "description": S("For design: how the voice should sound (age, accent, tone, pace). Optional.")}, ["action"])
def designed_voice(action, description=""):
    if action == "remove":
        import shutil
        shutil.rmtree(FOLDER, ignore_errors=True)
        _s.update(model=None, prompt=None)
        return "The designed voice is removed, sir. Back to the normal voice."
    if action == "status":
        if designed():
            meta = json.loads((FOLDER / "voice.json").read_text(encoding="utf-8"))
            state = "in use for the all-local voice" if usable() else "designed, but this PC can't run it"
            return f"Designed voice: {state}. Description: {meta['description']}"
        return "No designed voice yet." + ("" if installed() else " It needs an NVIDIA card and the designed-voice pack.")
    if not installed():
        return ("The designed voice needs an NVIDIA graphics card and its pack: SETUP, Graphics card, DESIGNED VOICE. "
                "On this PC there isn't a suitable card.")
    problem = check_description(description or DEFAULT_DESCRIPTION)
    if problem:
        return problem
    try:
        design(description or DEFAULT_DESCRIPTION)
    except Exception as e:
        return f"Designing the voice failed: {e}"
    from . import voice
    voice.set_local_voice(True)
    return ("Done, sir: a voice of my own, designed from your description. I've switched to the all-local voice so "
            "you hear it. Say 'design my voice' again with a different description to change it.")
