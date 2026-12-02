"""Ears (microphone -> text, using Whisper locally) and mouth (text -> speech, using Microsoft Edge neural voices,
or a voice made on this PC: see "the all-local voice" below)."""
import asyncio
import os
import re
import tempfile
import threading

from . import config


def speakable(text):
    """Strip markdown and links so the voice doesn't read out symbols."""
    text = re.sub(r"```.*?```", " (code shown on screen) ", text, flags=re.S)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"https?://\S+", "", text)
    text = re.sub(r"[*_#`>|]", "", text)
    from .speech_text import pronounce
    text = pronounce(text)  # his own pronunciation list (data/pronounce.txt)
    return re.sub(r"\s+", " ", text).strip()


class SentenceSplitter:
    """Collects streamed reply text and hands back each complete sentence, so the first one can be spoken while
    the rest is still being written. Very short pieces wait for more ("Okay." on its own sounds clipped)."""
    END = re.compile(r"(?<=[.!?…])[\"')\]]?\s+|\n\s*\n")
    # The first piece may also end at a natural pause (comma, colon, dash), so he starts talking sooner
    PAUSE = re.compile(r"(?<=[,;:—–])\s+")
    MIN_CHARS = 20
    MIN_FIRST_PAUSE_CHARS = 30

    def __init__(self, emit):
        self.emit, self.buf, self.started = emit, "", False

    def feed(self, text):
        self.buf += text
        while True:
            m = next((m for m in self.END.finditer(self.buf) if m.start() >= self.MIN_CHARS), None)
            if not m and not self.started:
                m = next((m for m in self.PAUSE.finditer(self.buf) if m.start() >= self.MIN_FIRST_PAUSE_CHARS), None)
            if not m:
                return
            sentence, self.buf = self.buf[:m.end()].strip(), self.buf[m.end():]
            if speakable(sentence):
                self.started = True
                self.emit(sentence)

    def flush(self):
        rest, self.buf = self.buf.strip(), ""
        if speakable(rest):
            self.emit(rest)


_spoken_cache = {}  # short phrases he says often ("Paused.", "Done.") -> their audio, so they play instantly

# A voice that fits the moment. The free Edge voices don't take speaking styles (whispering, cheerful), so each tone
# is a change of speed (%), volume (%) and pitch (Hz) on top of your JARVIS_VOICE_RATE / _PITCH.
TONES = {
    "night": (-6, -35, -2),   # late at night: slower and much quieter
    "alert": (12, 0, 1),      # warnings: brisk
    "warm": (-3, 0, 2),       # good news: a touch slower and brighter
}
GOOD_NEWS = re.compile(r"\b(congratulations|good news|great news|well done|happy birthday|splendid|excellent news|"
                       r"you did it|nicely done|delivered)\b", re.I)


def tone_for(text, level=None):
    """Which tone to use: an alert's level, else the time of day, else the words themselves. None = normal."""
    if not config.VOICE_TONE:
        return None
    import datetime as dt
    if level in ("warning", "critical"):
        return "alert"
    hour = dt.datetime.now().hour
    if hour >= 23 or hour < 6:
        return "night"
    if GOOD_NEWS.search(text or ""):
        return "warm"
    return None


def _shift(base, delta, unit):
    m = re.fullmatch(r"([+-]?\d+)" + unit, (base or f"+0{unit}").strip())
    value = (int(m.group(1)) if m else 0) + delta
    return f"{value:+d}{unit}"


async def synthesize(text, tone="auto", level=None):
    """Text -> audio bytes (MP3 online, WAV when made locally) in Jarvis's voice. tone: 'auto' (see tone_for),
    None, or a name from TONES."""
    if tone == "auto":
        tone = tone_for(text, level)
    rate_d, volume_d, pitch_d = TONES.get(tone, (0, 0, 0))
    rate, volume = _shift(config.VOICE_RATE, rate_d, "%"), _shift("+0%", volume_d, "%")
    pitch = _shift(config.VOICE_PITCH, pitch_d, "Hz")
    local = local_voice_on()
    key = (speakable(text), "local" if local else config.VOICE, rate, volume, pitch)
    if key in _spoken_cache:
        return _spoken_cache[key]
    if local:
        audio = await asyncio.to_thread(local_tts, text, int(rate.rstrip("%")))
    else:
        try:
            import edge_tts
            audio = bytearray()
            async for chunk in edge_tts.Communicate(key[0], config.VOICE, rate=rate, volume=volume, pitch=pitch).stream():
                if chunk["type"] == "audio":
                    audio.extend(chunk["data"])
            audio = bytes(audio)
            if not audio:
                raise RuntimeError("no audio")
        except Exception:  # Microsoft's voice service unreachable: speak with the local voice instead
            audio = await asyncio.to_thread(local_tts, text, int(rate.rstrip("%")))
    if len(key[0]) <= 40 and audio:
        if len(_spoken_cache) > 200:
            _spoken_cache.pop(next(iter(_spoken_cache)))
        _spoken_cache[key] = audio
    return audio


# ---------- the all-local voice: nothing leaves the PC ----------
# "All local voice on" (or JARVIS_LOCAL_VOICE=on): Jarvis's voice is made on this PC and the HUD listens with
# Whisper on this PC, so no audio goes to Microsoft's online services and it works with no internet at all.
# The voice is Kokoro (a natural British voice; optional: 'pip install kokoro-onnx' and the model files in
# %LOCALAPPDATA%\JarvisVoice) when this PC is fast enough for it, otherwise the voice built into Windows.
# Even with the online voice, if Microsoft's service can't be reached Jarvis falls back to the local one.
LOCAL_FILE = config.DATA_DIR / "local-voice-on"
KOKORO_DIR = os.path.join(os.environ.get("LOCALAPPDATA", ""), "JarvisVoice")
KOKORO_FILES = ("kokoro-v1.0.int8.onnx", "voices-v1.0.bin")
_local = {"kokoro": None, "checked": False, "fast": False}
_local_lock = threading.Lock()


def local_voice_on():
    return config.LOCAL_VOICE or LOCAL_FILE.exists()


def set_local_voice(on):
    if on:
        LOCAL_FILE.touch()
    else:
        LOCAL_FILE.unlink(missing_ok=True)


def _kokoro():
    """Kokoro, if installed and quick enough on this PC (checked once, in the background: it must speak faster than
    real time). Until the check is done, and on a slow PC, the Windows voice is used instead."""
    if not _local["checked"]:
        _local["checked"] = True
        engine = os.getenv("JARVIS_LOCAL_VOICE_ENGINE", "auto").lower()  # auto, kokoro or windows
        from . import gpu
        fast_pc = (os.cpu_count() or 0) >= 8 or gpu.cuda_voice_ready()  # a laptop CPU can't keep up; a GPU can
        if engine == "kokoro" or (engine == "auto" and fast_pc):
            threading.Thread(target=_check_kokoro, daemon=True, name="kokoro-check").start()
        else:
            _local["status"] = "skipped"
    return _local["kokoro"] if _local["fast"] else None


def _check_kokoro():
    try:
        from kokoro_onnx import Kokoro
        model, voices = (os.path.join(KOKORO_DIR, f) for f in KOKORO_FILES)
        if not (os.path.exists(model) and os.path.exists(voices)):
            _local["status"] = "missing"
            return
        import time
        import onnxruntime as ort
        if "CUDAExecutionProvider" in ort.get_available_providers():  # on the graphics card: near-instant
            k = Kokoro.from_session(ort.InferenceSession(model, providers=["CUDAExecutionProvider", "CPUExecutionProvider"]),
                                    voices)
        else:
            k = Kokoro(model, voices)
        t = time.time()
        samples, rate = k.create("Good evening, sir.", voice=config.LOCAL_VOICE_NAME, speed=1.0, lang="en-gb")
        fast = (time.time() - t) < 0.8 * len(samples) / rate
        _local["status"] = "fast" if fast else "slow"
        if fast:  # (a slow PC doesn't keep the model in memory)
            _local["kokoro"], _local["fast"] = k, True
    except Exception:
        _local["status"] = "missing"


KOKORO_URL = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
_kokoro_job = {"state": None}


def install_kokoro():
    """SETUP's 'GET NATURAL VOICE' button: installs kokoro-onnx and downloads its two model files (~120 MB) into
    the JarvisVoice folder in local app data, in the background. Returns a message for the HUD."""
    import subprocess
    import sys
    import urllib.request
    if _kokoro_job["state"] == "running":
        return "Already downloading the natural voice, sir."

    def run():
        try:
            subprocess.run([sys.executable, "-m", "pip", "install", "kokoro-onnx"], check=True,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            os.makedirs(KOKORO_DIR, exist_ok=True)
            for name in KOKORO_FILES:
                path = os.path.join(KOKORO_DIR, name)
                if os.path.exists(path):
                    continue
                req = urllib.request.Request(KOKORO_URL + name, headers={"User-Agent": "JARVIS-desktop-assistant/1.0 (open-source personal assistant)"})
                with urllib.request.urlopen(req, timeout=600) as r, open(path + ".part", "wb") as f:
                    while chunk := r.read(1 << 20):
                        f.write(chunk)
                os.replace(path + ".part", path)
            _local.update(checked=False, fast=False, kokoro=None)
            _local.pop("status", None)
            _kokoro_job["state"] = "done"
        except Exception as e:
            _kokoro_job["state"] = f"failed: {e}"
            from . import log
            log.quiet(e)
    _kokoro_job["state"] = "running"
    threading.Thread(target=run, daemon=True, name="kokoro-install").start()
    fast = (os.cpu_count() or 0) >= 8
    return ("Downloading the natural British voice (about 120 MB). When it's done, say 'all local voice on'." if fast else
            "Downloading the natural British voice (about 120 MB). Note: this PC's processor is too slow for it, so I'll "
            "keep the Windows voice here; it's used on a faster PC or one with an NVIDIA card.")


def kokoro_status():
    """For the setup doctor: 'fast', 'slow' (this PC can't keep up), 'missing', or 'checking'."""
    _kokoro()
    return _local.get("status", "checking")


def _wav(samples, rate):
    import io
    import wave
    import numpy as np
    pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return out.getvalue()


def _sapi(text, rate_pct):
    """The voice built into Windows (no internet needed), as WAV bytes. Prefers a British voice if one is installed."""
    import comtypes
    import comtypes.client
    comtypes.CoInitialize()
    try:
        voice = comtypes.client.CreateObject("SAPI.SpVoice")
        names = [v.GetDescription() for v in voice.GetVoices()]
        british = next((i for i, n in enumerate(names) if any(w in n.lower() for w in
                        ("united kingdom", "george", "hazel", "ryan", "susan"))), None)
        if british is not None:
            voice.Voice = voice.GetVoices().Item(british)
        voice.Rate = max(-10, min(10, round(rate_pct / 10)))
        stream = comtypes.client.CreateObject("SAPI.SpFileStream")
        fd, path = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        try:
            stream.Open(path, 3)  # 3 = create for writing
            voice.AudioOutputStream = stream
            voice.Speak(text)
            stream.Close()
            with open(path, "rb") as f:
                return f.read()
        finally:
            os.remove(path)
    finally:
        comtypes.CoUninitialize()


def local_tts(text, rate_pct=0):
    """Text -> WAV bytes, made entirely on this PC."""
    from .speech_text import for_local_voice
    text = for_local_voice(speakable(text))  # times, money, symbols... in words the local voices read well
    if not text:
        return b""
    with _local_lock:  # one at a time: neither engine likes being used from two threads at once
        from . import designed_voice  # an original voice designed from a description (GPU only, trial)
        if designed_voice.usable():
            audio = designed_voice.speak(text)
            if audio:
                return audio
        k = _kokoro()
        if k:
            samples, rate = k.create(text, voice=config.LOCAL_VOICE_NAME, speed=1 + rate_pct / 100, lang="en-gb")
            return _wav(samples, rate)
        return _sapi(text, rate_pct)


_whisper = {}
_whisper_lock = threading.Lock()


def whisper(name=None):
    """A Whisper model, loaded once. First use downloads it (~75 MB for tiny.en, ~150 MB for base.en)."""
    name = name or config.HUD_WHISPER_MODEL
    with _whisper_lock:
        if name not in _whisper:
            from faster_whisper import WhisperModel
            from . import gpu
            if gpu.cuda_speech_ready():  # an NVIDIA card with the GPU speech pack: much faster, so bigger models
                try:
                    _whisper[name] = WhisperModel(name, device="cuda", compute_type="float16")
                    return _whisper[name]
                except Exception as e:
                    from . import log
                    log.quiet(e)
            _whisper[name] = WhisperModel(name, device="cpu", compute_type="int8")
    return _whisper[name]


def _hotwords():
    """Names Whisper should expect (your apps, contacts, routines, artists...: see vocab.py), or None."""
    try:
        from . import vocab
        return vocab.hint() or None
    except Exception:
        return None


def warm_whisper():
    """Load the HUD's model and run it once, so your first command isn't the slow one."""
    import numpy as np
    try:  # and the end-of-sentence model (smart_turn.py) loads in the background
        from . import smart_turn
        smart_turn.ready()
    except Exception:
        pass
    if _use_moonshine():
        try:
            _moonshine_text(np.zeros(16000, np.float32))
            return
        except Exception as e:
            _moon["failed"] = True
            from . import log
            log.quiet(e)
    segments, _ = whisper().transcribe(np.zeros(16000, np.float32), language="en", vad_filter=True)
    list(segments)


# ---- Moonshine: faster speech recognition on a weak laptop ----
# On a 2-core laptop Moonshine's small model turned a spoken sentence into text in 0.3-0.8 s, against 1.2-1.4 s for
# Whisper, just as accurately. So the HUD's own speech recognition uses it when it's installed (moonshine-voice,
# MIT licence), with the names Jarvis expects (vocab.py) as hints, and falls back to Whisper if anything goes
# wrong. JARVIS_STT_ENGINE=whisper keeps Whisper. (Downloads its ~30 MB model the first time.)
_moon = {"tr": None, "failed": False, "terms": None}
_moon_lock = threading.Lock()


def _use_moonshine():
    return os.getenv("JARVIS_STT_ENGINE", "auto").strip().lower() in ("auto", "moonshine") and not _moon["failed"]


def _moonshine():
    with _moon_lock:
        if _moon["tr"] is None:
            from moonshine_voice import ModelArch, get_model_for_language
            from moonshine_voice.transcriber import Transcriber
            path, arch = get_model_for_language("en", ModelArch.TINY_STREAMING, on_progress=lambda *a: None)
            _moon["tr"] = Transcriber(path, arch)
        try:  # the names Jarvis expects to hear, refreshed when the list changes
            from . import vocab
            terms = [w for w in vocab.hint().split(", ") if w and "," not in w][:60]
            if terms != _moon["terms"]:
                _moon["tr"].set_keyterms(terms)
                _moon["terms"] = terms
        except Exception:
            pass
        return _moon["tr"]


def _moonshine_text(audio):
    tr = _moonshine()
    with _moon_lock:
        result = tr.transcribe_without_streaming(audio.tolist())
    return " ".join(line.text.strip() for line in result.lines).strip()


def transcribe_pcm(pcm):
    """16 kHz mono 16-bit PCM bytes (what the HUD sends) -> text. Empty if it was just noise."""
    import numpy as np
    from .vocab import fix
    audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768
    if len(audio) < 16000 * 0.3:
        return ""
    if _use_moonshine():
        try:
            return fix(_moonshine_text(audio))
        except Exception as e:  # not installed, or the model couldn't load: Whisper from now on
            _moon["failed"] = True
            from . import log
            log.quiet(e)
    segments, _ = whisper().transcribe(audio, language="en", beam_size=1, vad_filter=True, hotwords=_hotwords(),
                                       initial_prompt="A conversation with Jarvis.", condition_on_previous_text=False)
    # Whisper "hears" words like "Thank you." in background noise; drop segments it isn't sure contain speech.
    return fix(" ".join(s.text.strip() for s in segments if s.no_speech_prob < 0.6).strip())


class Ears:
    def __init__(self):
        import speech_recognition as sr

        self.sr = sr
        self.recognizer = sr.Recognizer()
        self.recognizer.pause_threshold = 0.8          # seconds of silence that end a sentence
        self.recognizer.dynamic_energy_threshold = True
        self.mic = sr.Microphone(sample_rate=16000)
        with self.mic as source:
            self.recognizer.adjust_for_ambient_noise(source, duration=1)
        self.model = whisper(config.WHISPER_MODEL)

    def listen(self, timeout=None, phrase_limit=15):
        """Wait for speech and return the transcript, or None if nobody spoke within `timeout` seconds."""
        with self.mic as source:
            try:
                audio = self.recognizer.listen(source, timeout=timeout, phrase_time_limit=phrase_limit)
            except self.sr.WaitTimeoutError:
                return None
        import numpy as np
        samples = np.frombuffer(audio.get_raw_data(convert_rate=16000, convert_width=2), np.int16).astype(np.float32) / 32768
        segments, _ = self.model.transcribe(samples, language="en", beam_size=1, vad_filter=True, hotwords=_hotwords())
        text = " ".join(s.text for s in segments).strip()
        return text or None


class Mouth:
    def __init__(self):
        self.lock = threading.Lock()  # reminders can fire from another thread; don't talk over ourselves
        self.engine = None
        try:
            import pygame
            pygame.mixer.init()
            self.pygame = pygame
        except Exception:
            self.pygame = None

    def say(self, text):
        if not text:
            return
        with self.lock:
            try:
                self._say_edge(text)
            except Exception:
                self._say_offline(text)  # no internet, or edge-tts failed

    def _say_edge(self, text):
        if not self.pygame:
            raise RuntimeError("pygame unavailable")
        audio = asyncio.run(synthesize(text))
        fd, path = tempfile.mkstemp(suffix=".wav" if audio[:4] == b"RIFF" else ".mp3")
        os.close(fd)
        try:
            with open(path, "wb") as f:
                f.write(audio)
            music = self.pygame.mixer.music
            music.load(path)
            music.play()
            while music.get_busy():
                self.pygame.time.wait(50)
            music.unload()
        finally:
            os.remove(path)

    def _say_offline(self, text):
        import pyttsx3
        if self.engine is None:
            self.engine = pyttsx3.init()
        self.engine.say(speakable(text))
        self.engine.runAndWait()
