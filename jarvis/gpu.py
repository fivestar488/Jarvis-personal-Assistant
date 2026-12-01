"""The graphics card: finds an NVIDIA GPU and picks offline models that fit in its memory together.

An RTX 4060 has 8 GB of video memory. The offline brain, offline eyes (vision) and a GPU voice all want some, and
if they don't fit, things crash or crawl. So at startup Jarvis checks the card (nvidia-smi) and, unless you've
chosen models yourself in .env, uses the best ones that fit AND are already downloaded:

    8 GB (RTX 4060):   brain qwen3:8b,  eyes qwen3-vl:8b (loaded only when needed), voice Kokoro on the GPU,
                       dictation Whisper large-v3-turbo on the GPU
    6 GB:              brain qwen3:4b,  eyes qwen3-vl:4b
    no NVIDIA card:    the laptop set (llama3.2:3b, moondream, the Windows voice, Whisper base)

The SETUP screen's "Graphics card" row shows what was found and has buttons to download the missing models and
the GPU speech pack. Nothing is downloaded without you pressing them.
"""
import glob
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request

from . import config, log

_cache = {"at": 0, "info": None}
PROFILES = [  # (minimum GB, the set): first that fits wins
    (11, {"brain": ["qwen3:14b", "qwen3:8b"], "vision": ["qwen3-vl:8b", "gemma3:4b"], "whisper": "large-v3-turbo",
          "voice": "kokoro"}),
    (7.5, {"brain": ["qwen3:8b", "llama3.1:8b"], "vision": ["qwen3-vl:8b", "qwen3-vl:4b", "gemma3:4b"],
           "whisper": "large-v3-turbo", "voice": "kokoro"}),
    (5.5, {"brain": ["qwen3:4b", "llama3.2:3b"], "vision": ["qwen3-vl:4b", "gemma3:4b", "moondream"],
           "whisper": "small.en", "voice": "kokoro"}),
]
GPU_PACK = ["onnxruntime-gpu", "nvidia-cublas-cu12", "nvidia-cudnn-cu12==9.*"]
VISION_KEEP = "2m"  # on a GPU, the eyes are unloaded soon after use so the brain keeps its room


def info():
    """{name, vram_gb, free_gb} for the first NVIDIA GPU, or None. Cached for a minute."""
    if time.time() - _cache["at"] < 60:
        return _cache["info"]
    found = None
    exe = shutil.which("nvidia-smi") or (r"C:\Windows\System32\nvidia-smi.exe"
                                          if os.path.exists(r"C:\Windows\System32\nvidia-smi.exe") else None)
    if exe:
        try:
            out = subprocess.run([exe, "--query-gpu=name,memory.total,memory.free", "--format=csv,noheader,nounits"],
                                 capture_output=True, text=True, timeout=10,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout.strip().splitlines()
            if out:
                name, total, free = [x.strip() for x in out[0].split(",")]
                found = {"name": name, "vram_gb": round(int(total) / 1024, 1), "free_gb": round(int(free) / 1024, 1)}
        except Exception as e:
            log.quiet(e)
    _cache.update(at=time.time(), info=found)
    return found


def profile(gpu=None):
    gpu = gpu if gpu is not None else info()
    if not gpu:
        return None
    return next((p for minimum, p in PROFILES if gpu["vram_gb"] >= minimum), None)


def installed_models():
    """Ollama models on this PC ('name:tag'), or [] if Ollama isn't running."""
    try:
        with urllib.request.urlopen(f"{config.OLLAMA_URL.rstrip('/')}/api/tags", timeout=3) as r:
            return [m["name"] for m in json.loads(r.read()).get("models", [])]
    except Exception:
        return []


def _pick(wanted, have):
    have_names = set(have) | {h.split(":")[0] + ":latest" for h in have if h.endswith(":latest")}
    return next((w for w in wanted if w in have_names or (":" not in w and f"{w}:latest" in have_names)), None)


def add_cuda_dlls():
    """Let the GPU speech pack's CUDA libraries (pip's nvidia-* packages) be found on Windows."""
    for folder in glob.glob(os.path.join(sys.prefix, "Lib", "site-packages", "nvidia", "*", "bin")):
        try:
            os.add_dll_directory(folder)
            os.environ["PATH"] = folder + os.pathsep + os.environ.get("PATH", "")
        except (OSError, AttributeError):
            pass


def cuda_speech_ready():
    """Can faster-whisper use the GPU? (the GPU pack installed and a card present)"""
    try:
        add_cuda_dlls()
        import ctranslate2
        return ctranslate2.get_cuda_device_count() > 0
    except Exception:
        return False


def cuda_voice_ready():
    try:
        import onnxruntime as ort
        return "CUDAExecutionProvider" in ort.get_available_providers()
    except Exception:
        return False


def apply():
    """At startup: if there's a GPU, use the best downloaded models that fit (unless .env chose them already)."""
    gpu, prof = info(), profile()
    if not prof:
        return None
    add_cuda_dlls()
    have = installed_models()
    chosen = {}
    if not os.getenv("JARVIS_LOCAL_MODEL"):
        pick = _pick(prof["brain"], have)
        if pick:
            config.LOCAL_MODEL = chosen["brain"] = pick
    if not os.getenv("JARVIS_LOCAL_VISION_MODEL"):
        pick = _pick(prof["vision"], have)
        if pick:
            config.LOCAL_VISION_MODEL = chosen["vision"] = pick
    if cuda_speech_ready():
        if not os.getenv("JARVIS_WHISPER_MODEL"):
            config.WHISPER_MODEL = chosen["whisper"] = prof["whisper"]
        if not os.getenv("JARVIS_HUD_WHISPER_MODEL"):  # the HUD's fallback ears get the big model too
            config.HUD_WHISPER_MODEL = prof["whisper"]
    return {"gpu": gpu, "chosen": chosen}


def missing():
    """What the best set for this card still needs: (ollama models to pull, whether the GPU speech pack is needed)."""
    prof = profile()
    if not prof:
        return [], False
    have = installed_models()
    pulls = [wants[0] for wants in (prof["brain"], prof["vision"]) if not _pick(wants, have)]
    return pulls, not (cuda_speech_ready() and cuda_voice_ready())


_jobs = {}


def install(what):
    """Download the missing models ('models') or the GPU speech pack ('pack') in the background."""
    if _jobs.get(what) == "running":
        return "Already downloading, sir."

    def run():
        try:
            if what == "models":
                ollama = shutil.which("ollama") or os.path.expandvars(r"%LOCALAPPDATA%\Programs\Ollama\ollama.exe")
                for model in missing()[0]:
                    subprocess.run([ollama, "pull", model], check=True,
                                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            else:
                py = sys.executable
                # the GPU build of onnxruntime replaces the CPU one (they can't both be installed)
                subprocess.run([py, "-m", "pip", "uninstall", "-y", "onnxruntime"], check=False)
                subprocess.run([py, "-m", "pip", "install", *GPU_PACK], check=True)
                from . import voice
                voice._local.update(checked=False, fast=False, kokoro=None)  # re-check Kokoro on the GPU
            _jobs[what] = "done"
        except Exception as e:
            _jobs[what] = f"failed: {e}"
            log.quiet(e)
    _jobs[what] = "running"
    threading.Thread(target=run, daemon=True, name=f"gpu-{what}").start()
    return ("Downloading now, sir: a few GB, so it'll take a while. Press CHECK AGAIN later, then restart me."
            if what == "models" else
            "Installing the GPU speech pack (about 1 GB). Restart me when it's done, and press CHECK AGAIN.")


def describe():
    gpu = info()
    if not gpu:
        return "No NVIDIA graphics card found, so I'm using the laptop set of offline models."
    pulls, need_pack = missing()
    parts = [f"{gpu['name']} with {gpu['vram_gb']} GB ({gpu['free_gb']} GB free)."]
    if pulls:
        parts.append(f"For the best offline set it needs: {', '.join(pulls)}.")
    if need_pack:
        parts.append("The GPU speech pack isn't installed yet.")
    if not pulls and not need_pack:
        parts.append("Everything's set up to use it.")
    return " ".join(parts)
