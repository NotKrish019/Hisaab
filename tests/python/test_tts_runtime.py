"""Tests for the Kokoro model loading and synthesis path, using stand-ins for the ONNX libraries."""

from __future__ import annotations

import sys
import types
from pathlib import Path

import numpy as np
import pytest

from app import tts
from app.security import UploadError
from app.tts import KokoroSynthesizer, TtsRequest, default_cache_dir, ensure_kokoro_files, load_tts


class FakeKokoro:
    def __init__(self, phonemes: str = "h e l o") -> None:
        self.calls: list[dict] = []
        self.tokenizer = types.SimpleNamespace(phonemize=lambda text, lang: phonemes)

    def create(self, text, **kwargs):
        self.calls.append({"text": text, **kwargs})
        return np.zeros(240, dtype=np.float32), 24000


@pytest.fixture
def fake_onnx(monkeypatch):
    """Replaces onnxruntime and kokoro_onnx so no model weights are needed."""
    kokoro = FakeKokoro()
    ort = types.SimpleNamespace(
        SessionOptions=lambda: types.SimpleNamespace(),
        GraphOptimizationLevel=types.SimpleNamespace(ORT_ENABLE_ALL=99),
        InferenceSession=lambda path, sess_options, providers: object(),
    )
    kokoro_module = types.SimpleNamespace(Kokoro=types.SimpleNamespace(from_session=lambda session, voices: kokoro))
    monkeypatch.setitem(sys.modules, "onnxruntime", ort)
    monkeypatch.setitem(sys.modules, "kokoro_onnx", kokoro_module)
    return kokoro


def make_synth(tmp_path) -> KokoroSynthesizer:
    return KokoroSynthesizer(tmp_path / "model.onnx", tmp_path / "voices.bin")


def test_english_speech_uses_phonemes_and_english_voice(fake_onnx, tmp_path):
    wav = make_synth(tmp_path).synthesize(TtsRequest(text="Hello", language="en"))
    assert wav.startswith(b"RIFF")
    assert fake_onnx.calls[-1]["is_phonemes"] is True
    assert fake_onnx.calls[-1]["voice"] == tts.DEFAULT_VOICE_EN


def test_hindi_speech_uses_hindi_voice(fake_onnx, tmp_path):
    make_synth(tmp_path).synthesize(TtsRequest(text="नमस्ते", language="hi"))
    assert fake_onnx.calls[-1]["voice"] == tts.DEFAULT_VOICE_HI


def test_falls_back_to_plain_text_when_phonemes_are_empty(fake_onnx, tmp_path):
    fake_onnx.tokenizer = types.SimpleNamespace(phonemize=lambda text, lang: "(en)")
    make_synth(tmp_path).synthesize(TtsRequest(text="Hello", language="en"))
    assert fake_onnx.calls[-1]["lang"] == "en-us"
    assert "is_phonemes" not in fake_onnx.calls[-1]


def test_text_with_nothing_speakable_is_rejected(fake_onnx, tmp_path):
    with pytest.raises(UploadError) as error:
        make_synth(tmp_path).synthesize(TtsRequest(text="🎉🎉", language="en"))
    assert error.value.status == 400


def test_warmup_runs_one_tiny_synthesis(fake_onnx, tmp_path):
    make_synth(tmp_path).warmup()
    assert len(fake_onnx.calls) == 1


def test_default_cache_dir_follows_environment(monkeypatch, tmp_path):
    monkeypatch.delenv("TTS_CACHE_DIR", raising=False)
    monkeypatch.setenv("HF_HOME", str(tmp_path))
    assert default_cache_dir() == tmp_path / "kokoro"
    monkeypatch.setenv("TTS_CACHE_DIR", str(tmp_path / "custom"))
    assert default_cache_dir() == tmp_path / "custom" / "kokoro"


def test_existing_model_files_are_not_downloaded_again(monkeypatch, tmp_path):
    for name in (tts.MODEL_FILENAME, tts.VOICES_FILENAME):
        (tmp_path / name).write_bytes(b"data")
    monkeypatch.setattr(tts.urllib.request, "urlretrieve", lambda *a: pytest.fail("should not download"))
    model, voices = ensure_kokoro_files(tmp_path)
    assert model.exists() and voices.exists()


def test_missing_files_fail_fast_when_offline(monkeypatch, tmp_path):
    monkeypatch.setenv("HF_HUB_OFFLINE", "1")
    with pytest.raises(FileNotFoundError):
        ensure_kokoro_files(tmp_path)


def test_missing_files_are_downloaded_when_online(monkeypatch, tmp_path):
    monkeypatch.delenv("HF_HUB_OFFLINE", raising=False)
    fetched: list[str] = []

    def fake_download(url, target):
        fetched.append(url)
        Path(target).write_bytes(b"data")

    monkeypatch.setattr(tts.urllib.request, "urlretrieve", fake_download)
    model, voices = ensure_kokoro_files(tmp_path)
    assert len(fetched) == 2 and all(url.startswith("https://") for url in fetched)
    assert model.read_bytes() == b"data" and voices.read_bytes() == b"data"


def test_load_tts_builds_and_warms_up_the_synthesizer(fake_onnx, tmp_path):
    for name in (tts.MODEL_FILENAME, tts.VOICES_FILENAME):
        (tmp_path / name).write_bytes(b"data")
    synth = load_tts(cache_dir=tmp_path)
    assert isinstance(synth, KokoroSynthesizer)
    assert len(fake_onnx.calls) == 1
