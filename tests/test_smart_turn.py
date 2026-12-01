"""Smart Turn: the end-of-sentence model loads, gives a probability, and is skipped cleanly when switched off."""
import os
import time

import numpy as np
import pytest

from jarvis import smart_turn


@pytest.mark.skipif(not os.path.exists(smart_turn.MODEL), reason="model not downloaded on this machine")
def test_probability_for_speechlike_audio():
    for _ in range(100):
        if smart_turn.ready():
            break
        time.sleep(0.1)
    rng = np.random.default_rng(1)
    t = np.arange(16000 * 2) / 16000
    audio = (0.3 * np.sin(2 * np.pi * 180 * t) * (rng.random(len(t)) > 0.3)).astype(np.float32)
    pcm = (audio * 32767).astype(np.int16).tobytes()
    p = smart_turn.probability(pcm)
    assert p is not None and 0.0 <= p <= 1.0
    assert smart_turn.features(audio).shape == (1, 80, 800)


def test_switched_off(monkeypatch):
    monkeypatch.setenv("JARVIS_SMART_TURN", "off")
    assert smart_turn.probability(b"\0" * 32000) is None and not smart_turn.ready()
