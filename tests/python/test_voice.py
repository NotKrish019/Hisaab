import base64
import io
import wave

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.security import UploadError
from app.settings import Settings
from app.voice import (
    MAX_PROMPT_CHARS,
    VOCABULARY_PROMPT,
    AudioDecodeError,
    VoiceRequest,
    VoiceTranscriber,
    build_hotwords,
    build_prompt,
    clean_hints,
    validate_voice_payload,
)

WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 40
OGG = b"OggS" + b"\x00" * 40
MP4 = b"\x00\x00\x00\x20ftypM4A " + b"\x00" * 40


def wav_bytes(seconds: float = 1.0, amplitude: float = 0.3) -> bytes:
    samples = (np.sin(np.linspace(0, 440 * 2 * np.pi * seconds, int(16000 * seconds))) * amplitude * 32767).astype(
        "<i2"
    )
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(16000)
        writer.writeframes(samples.tobytes())
    return buffer.getvalue()


def payload(data: bytes, mime: str = "audio/webm;codecs=opus", **extra) -> dict:
    return {"audioBase64": base64.b64encode(data).decode(), "mimeType": mime, **extra}


# --- prompt -------------------------------------------------------------------


def test_prompt_puts_supplier_names_first():
    prompt = build_prompt(("Glamour Cosmetics", "Shree Balaji Hosiery"))
    assert prompt.startswith("Supplier: Glamour Cosmetics, Shree Balaji Hosiery. ")
    assert prompt.endswith(VOCABULARY_PROMPT)


def test_prompt_without_names_is_just_vocabulary():
    assert build_prompt(()) == VOCABULARY_PROMPT


def test_prompt_stays_inside_whispers_window():
    prompt = build_prompt(tuple(f"Supplier Number {i} Wholesale Traders" for i in range(40)))
    assert len(prompt) <= MAX_PROMPT_CHARS
    assert "Supplier Number 0" in prompt


def test_hints_are_cleaned():
    assert clean_hints(["  Glamour\nCosmetics ", "Glamour\nCosmetics", 42, "", "x" * 200]) == (
        "Glamour Cosmetics",
        "x" * 60,
    )
    assert clean_hints("not a list") == ()


# --- payload validation -----------------------------------------------------------


@pytest.mark.parametrize(
    ("data", "mime"),
    [(WEBM, "audio/webm;codecs=opus"), (OGG, "audio/ogg"), (MP4, "audio/mp4"), (wav_bytes(), "audio/wav")],
)
def test_accepts_browser_recording_formats(data, mime):
    request = validate_voice_payload(payload(data, mime, hints=["Glamour"], quality="fast"), 1_000_000)
    assert request.audio == data
    assert request.hints == ("Glamour",)
    assert request.quality == "fast"


@pytest.mark.parametrize(
    ("body", "status"),
    [
        ("not an object", 400),
        (payload(WEBM, "video/mp4"), 400),
        ({"mimeType": "audio/webm"}, 400),
        ({"audioBase64": "@@@@", "mimeType": "audio/webm"}, 400),
        (payload(OGG, "audio/webm"), 400),  # declared type does not match the bytes
        (payload(WEBM, quality="best"), 400),
        (payload(WEBM + b"\x00" * 2000), 413),
    ],
)
def test_rejects_bad_voice_payloads(body, status):
    with pytest.raises(UploadError) as error:
        validate_voice_payload(body, 1000)
    assert error.value.status == status


# --- transcriber -------------------------------------------------------------------


class FakeModel:
    def __init__(self, text="Glamour ko das hazaar diye"):
        self.text = text
        self.prompts: list[str] = []

    def transcribe(self, audio, prompt):
        self.prompts.append(prompt)
        return self.text, "hi"


def request(quality="accurate", hints=("Glamour Cosmetics",)) -> VoiceRequest:
    return VoiceRequest(b"audio", "audio/webm", hints, quality)


def test_transcriber_uses_the_requested_model_with_the_prompt():
    fast, accurate = FakeModel("fast text"), FakeModel("accurate text")
    voice = VoiceTranscriber({"fast": fast, "accurate": accurate}, decoder=lambda _: np.full(16000, 0.2, np.float32))
    assert voice.transcribe(request("fast"))["text"] == "fast text"
    result = voice.transcribe(request("accurate"))
    assert result == {"text": "accurate text", "language": "hi", "seconds": 1.0}
    assert accurate.prompts[0].startswith("Supplier: Glamour Cosmetics.")


def test_transcriber_falls_back_when_one_model_is_missing():
    only_fast = FakeModel("fast text")
    voice = VoiceTranscriber({"fast": only_fast}, decoder=lambda _: np.full(16000, 0.2, np.float32))
    assert voice.transcribe(request("accurate"))["text"] == "fast text"


def test_silence_returns_empty_text_without_running_the_model():
    model = FakeModel()
    voice = VoiceTranscriber({"fast": model}, decoder=lambda _: np.zeros(16000, np.float32))
    assert voice.transcribe(request())["text"] == ""
    assert model.prompts == []


def test_too_long_recordings_are_refused():
    voice = VoiceTranscriber({"fast": FakeModel()}, decoder=lambda _: np.full(16000 * 40, 0.2, np.float32))
    with pytest.raises(UploadError):
        voice.transcribe(request())


def test_transcriber_needs_a_model():
    with pytest.raises(ValueError):
        VoiceTranscriber({})


def test_real_decoder_reads_wav_and_rejects_garbage():
    pytest.importorskip("faster_whisper")
    from app.voice import decode_audio

    audio = decode_audio(wav_bytes(0.5))
    assert audio.dtype == np.float32
    assert abs(len(audio) - 8000) < 200
    with pytest.raises(AudioDecodeError):
        decode_audio(b"RIFF....WAVEgarbage")


# --- endpoint ------------------------------------------------------------------------


class FakeVoice:
    def __init__(self, error: Exception | None = None):
        self.error = error
        self.requests: list[VoiceRequest] = []

    def transcribe(self, voice_request):
        self.requests.append(voice_request)
        if self.error:
            raise self.error
        return {"text": "Glamour ko das hazaar UPI se diye", "language": "hi", "seconds": 2.1}


def voice_client(voice=None, **settings) -> TestClient:
    return TestClient(create_app(None, Settings(**settings), voice=voice))


def test_status_reports_voice():
    assert voice_client(FakeVoice()).get("/api/status").json()["voiceEnabled"] is True
    assert voice_client(None).get("/api/status").json()["voiceEnabled"] is False


def test_transcribe_endpoint():
    voice = FakeVoice()
    response = voice_client(voice).post("/api/voice/transcribe", json=payload(WEBM, hints=["Glamour"], quality="fast"))
    assert response.status_code == 200
    assert response.json()["text"] == "Glamour ko das hazaar UPI se diye"
    assert voice.requests[0].hints == ("Glamour",)


def test_transcribe_endpoint_errors():
    assert voice_client(None).post("/api/voice/transcribe", json=payload(WEBM)).status_code == 503
    assert voice_client(FakeVoice()).post("/api/voice/transcribe", json=payload(OGG, "audio/webm")).status_code == 400
    decode_fail = voice_client(FakeVoice(AudioDecodeError("x")))
    assert decode_fail.post("/api/voice/transcribe", json=payload(WEBM)).status_code == 400
    crash = voice_client(FakeVoice(RuntimeError("secret model detail"))).post(
        "/api/voice/transcribe", json=payload(WEBM)
    )
    assert crash.status_code == 502
    assert "secret" not in crash.text


def test_transcribe_endpoint_is_rate_limited():
    client = voice_client(FakeVoice(), voice_requests_per_minute=2)
    statuses = [client.post("/api/voice/transcribe", json=payload(WEBM)).status_code for _ in range(3)]
    assert statuses == [200, 200, 429]


def test_microphone_is_allowed_for_this_site_only():
    headers = voice_client(FakeVoice()).get("/").headers
    assert "microphone=(self)" in headers["permissions-policy"]


def test_voice_model_names_are_validated():
    settings = Settings.from_env({"VOICE_FAST_MODEL": "tiny", "VOICE_ACCURATE_MODEL": "gpt-9"})
    assert settings.voice_fast_model == "tiny"
    assert settings.voice_accurate_model == "turbo"


def test_build_hotwords_includes_suppliers_and_shop_terms():
    hotwords = build_hotwords(("Glamour Cosmetics", "Balaji Hosiery"))
    assert "Glamour Cosmetics" in hotwords
    assert "hazaar" in hotwords and "UPI" in hotwords and "Paytm" in hotwords


def test_transcriber_passes_hotwords_when_supported():
    class HotwordModel:
        supports_hotwords = True

        def __init__(self):
            self.seen_hotwords = ""

        def transcribe(self, audio, prompt, hotwords=""):
            self.seen_hotwords = hotwords
            return "Glamour ko 5000 UPI se diye", "hi"

    model = HotwordModel()
    voice = VoiceTranscriber({"accurate": model}, decoder=lambda _: np.full(16000, 0.2, np.float32))
    result = voice.transcribe(request("accurate", hints=("Shree Balaji",)))
    assert result["text"] == "Glamour ko 5000 UPI se diye"
    assert "Shree Balaji" in model.seen_hotwords
    assert "Paytm" in model.seen_hotwords


def test_transcribe_endpoint_accepts_binary_audio():
    import json

    voice = FakeVoice()
    hints_b64 = base64.b64encode(json.dumps(["राधा रमन", "Glamour"]).encode("utf-8")).decode()
    response = voice_client(voice).post(
        "/api/voice/transcribe",
        content=WEBM,
        headers={
            "content-type": "audio/webm;codecs=opus",
            "x-hisaab-quality": "fast",
            "x-hisaab-hints": hints_b64,
        },
    )
    assert response.status_code == 200
    assert voice.requests[0].audio == WEBM
    assert voice.requests[0].quality == "fast"
    assert voice.requests[0].hints == ("राधा रमन", "Glamour")
