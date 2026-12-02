"""Shared setup: every test run uses a fresh, empty data folder, so your real data is never read or changed, and
nothing here calls the Claude API, opens apps or touches the mouse."""
import os
import sys
import tempfile
from pathlib import Path

_TMP = tempfile.mkdtemp(prefix="jarvis-tests-")
os.environ["JARVIS_DATA_DIR"] = _TMP


def _remove_temp_folder():  # the temporary data folder goes when the tests finish
    import shutil
    shutil.rmtree(_TMP, ignore_errors=True)


import atexit  # noqa: E402
atexit.register(_remove_temp_folder)
os.environ.setdefault("JARVIS_REDACT", "on")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402

from jarvis import config, tools  # noqa: E402  (importing tools registers every tool)


@pytest.fixture
def data_dir():
    return Path(_TMP)


class FakeUI:
    """Stands in for the HUD: records approval questions and answers them with `answer`."""
    def __init__(self, answer):
        self.answer, self.asked = answer, []

    def confirm(self, question):
        self.asked.append(question)
        return self.answer

    def announce(self, *a, **k):
        pass


@pytest.fixture
def ui(monkeypatch):
    def make(answer):
        fake = FakeUI(answer)
        monkeypatch.setattr(tools, "ui", fake)
        return fake
    return make


@pytest.fixture(autouse=True)
def fresh_turn():
    tools.new_turn()
    yield
    tools.new_turn()


assert config.DATA_DIR == Path(_TMP), "tests must never use the real data folder"
