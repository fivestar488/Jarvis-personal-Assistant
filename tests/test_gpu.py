"""The graphics-card planner: the right offline set for the card's memory, only models already downloaded, and
nothing changed when there's no NVIDIA card or the settings were chosen by hand."""
from jarvis import config, gpu

RTX_4060 = {"name": "NVIDIA GeForce RTX 4060", "vram_gb": 8.0, "free_gb": 7.2}


def test_profiles_by_memory():
    assert gpu.profile(RTX_4060)["brain"][0] == "qwen3:8b"
    assert gpu.profile({"name": "x", "vram_gb": 6.0, "free_gb": 5})["brain"][0] == "qwen3:4b"
    assert gpu.profile({"name": "x", "vram_gb": 4.0, "free_gb": 3}) is None


def test_apply_uses_only_downloaded_models(monkeypatch):
    monkeypatch.setattr(gpu, "info", lambda: RTX_4060)
    monkeypatch.setattr(gpu, "installed_models", lambda: ["llama3.1:8b", "qwen3-vl:4b", "moondream:latest"])
    monkeypatch.setattr(gpu, "cuda_speech_ready", lambda: False)
    for var in ("JARVIS_LOCAL_MODEL", "JARVIS_LOCAL_VISION_MODEL"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(config, "LOCAL_MODEL", "llama3.2:3b")
    monkeypatch.setattr(config, "LOCAL_VISION_MODEL", "moondream")
    picked = gpu.apply()
    assert picked["chosen"] == {"brain": "llama3.1:8b", "vision": "qwen3-vl:4b"}
    assert config.LOCAL_MODEL == "llama3.1:8b" and config.LOCAL_VISION_MODEL == "qwen3-vl:4b"


def test_hand_picked_settings_win(monkeypatch):
    monkeypatch.setattr(gpu, "info", lambda: RTX_4060)
    monkeypatch.setattr(gpu, "installed_models", lambda: ["qwen3:8b"])
    monkeypatch.setattr(gpu, "cuda_speech_ready", lambda: False)
    monkeypatch.setenv("JARVIS_LOCAL_MODEL", "mistral:7b")
    monkeypatch.setattr(config, "LOCAL_MODEL", "mistral:7b")
    gpu.apply()
    assert config.LOCAL_MODEL == "mistral:7b"


def test_no_card_changes_nothing(monkeypatch):
    monkeypatch.setattr(gpu, "info", lambda: None)
    assert gpu.apply() is None and gpu.missing() == ([], False)
    assert "No NVIDIA" in gpu.describe()


def test_missing_lists_what_to_download(monkeypatch):
    monkeypatch.setattr(gpu, "info", lambda: RTX_4060)
    monkeypatch.setattr(gpu, "installed_models", lambda: ["qwen3:8b"])
    monkeypatch.setattr(gpu, "cuda_speech_ready", lambda: True)
    monkeypatch.setattr(gpu, "cuda_voice_ready", lambda: False)
    assert gpu.missing() == (["qwen3-vl:8b"], True)
