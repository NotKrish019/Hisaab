"""Tests for self-hosted Kokoro TTS normalization, validation, and /api/voice/speak."""

from __future__ import annotations

import io
import wave

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import Settings
from app.tts import TtsRequest, prepare_speech_text, samples_to_wav, validate_tts_payload


class FakeTts:
    def __init__(self, error: Exception | None = None) -> None:
        self.error = error
        self.calls: list[TtsRequest] = []

    def synthesize(self, request: TtsRequest) -> bytes:
        self.calls.append(request)
        if self.error:
            raise self.error
        return samples_to_wav(np.zeros(2400, dtype=np.float32), 24000)


def test_prepare_speech_text_converts_hinglish_and_rupees():
    out = prepare_speech_text("Glamour Cosmetics ka ₹12,500 baaki hai, 2 bill ka. 🎉", "hi")
    assert "Glamour Cosmetics" in out
    assert "12500 रुपये" in out
    assert "का" in out and "बाकी है" in out
    assert "2 bill" in out
    assert "2 रुपये" not in out
    assert "🎉" not in out


def test_prepare_speech_text_english_replaces_rupee_symbol():
    out = prepare_speech_text("You owe Glamour ₹12,500 across 2 bills.", "en")
    assert out == "You owe Glamour rupees 12500 across 2 bills."


def test_samples_to_wav_produces_valid_24khz_mono_wav():
    wav_bytes = samples_to_wav(np.array([0.0, 0.5, -0.5], dtype=np.float32), 24000)
    with wave.open(io.BytesIO(wav_bytes), "rb") as reader:
        assert reader.getnchannels() == 1
        assert reader.getsampwidth() == 2
        assert reader.getframerate() == 24000
        assert reader.getnframes() == 3


@pytest.mark.parametrize(
    "payload",
    [
        [],
        {},
        {"text": "   "},
        {"text": 123},
        {"text": "x" * 501},
        {"text": "hello", "language": "fr"},
    ],
)
def test_validate_tts_payload_rejects_bad_inputs(payload):
    from app.security import UploadError

    with pytest.raises(UploadError) as exc:
        validate_tts_payload(payload)
    assert exc.value.status == 400


def test_speak_endpoint_returns_wav_and_reports_status():
    tts = FakeTts()
    client = TestClient(create_app(reader=None, tts=tts))
    assert client.get("/api/status").json()["ttsEnabled"] is True

    response = client.post("/api/voice/speak", json={"text": "Glamour ka ₹500 baaki hai.", "language": "hi"})
    assert response.status_code == 200
    assert response.headers["content-type"] == "audio/wav"
    assert response.content[:4] == b"RIFF"
    assert tts.calls == [TtsRequest(text="Glamour ka ₹500 baaki hai.", language="hi")]


def test_speak_endpoint_errors_and_rate_limit():
    disabled = TestClient(create_app(reader=None, tts=None))
    assert disabled.get("/api/status").json()["ttsEnabled"] is False
    assert disabled.post("/api/voice/speak", json={"text": "hi"}).status_code == 503

    failing = TestClient(create_app(reader=None, tts=FakeTts(RuntimeError("secret"))))
    err = failing.post("/api/voice/speak", json={"text": "hi"})
    assert err.status_code == 502
    assert "secret" not in err.text

    limited = TestClient(create_app(reader=None, settings=Settings(tts_requests_per_minute=2), tts=FakeTts()))
    statuses = [limited.post("/api/voice/speak", json={"text": "hi"}).status_code for _ in range(3)]
    assert statuses == [200, 200, 429]
