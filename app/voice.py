"""Speech-to-text for voice commands, fully self-hosted.

Uses OpenAI's open-source Whisper models through faster-whisper (CTranslate2,
int8 on CPU). No audio leaves our server and no external API is called.

Two quality levels:
  * "fast"     - Whisper base, ~2 s: live captions while the shopkeeper speaks.
  * "accurate" - the final transcript. Same model as "fast" by default; with VOICE_ACCURATE_MODEL=turbo it is
    large-v3-turbo (beam_size=5, hotwords, multilingual).

Prompt biasing: Whisper accepts an "initial prompt" that steers spelling and
script. We pass the shop's own supplier names plus example Hinglish payment
sentences, which turns "Glammer Cosmetics Co.Dars HR Rupel" into
"Glamour Cosmetics ko das hazaar rupaye UPI se diye".
"""

from __future__ import annotations

import base64
import binascii
import io
import re
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

import numpy as np

from app.security import UploadError

SAMPLE_RATE = 16_000
MAX_AUDIO_SECONDS = 30
MAX_HINTS = 40
MAX_HINT_LENGTH = 60
MAX_PROMPT_CHARS = 600  # Whisper's prompt window is ~224 tokens
QUALITIES = ("fast", "accurate")

# Example sentences in romanised Hinglish teach Whisper the shop's vocabulary
# (hazaar, nakad, dhai, kal, baaki) and to write Hindi in Latin letters.
VOCABULARY_PROMPT = (
    "Glamour ko das hazaar rupaye UPI se diye. Balaji ko paanch hazaar nakad diye. "
    "Kanpur Garment ko dhai hazaar kal diye. Dedh hazaar cheque se. "
    "Balaji ka kitna baaki hai? Is hafte kitna dena hai? "
    "Naya supplier add karo Shyam Traders ke naam se. "
    "Balaji ko 2000 Paytm se bhejne hain. PhonePe se pay karna hai."
)

# Container signatures for the formats browsers record in.
_AUDIO_SIGNATURES: dict[str, Callable[[bytes], bool]] = {
    "audio/webm": lambda b: b[:4] == b"\x1a\x45\xdf\xa3",
    "audio/ogg": lambda b: b[:4] == b"OggS",
    "audio/mp4": lambda b: b[4:8] == b"ftyp",
    "audio/wav": lambda b: b[:4] == b"RIFF" and b[8:12] == b"WAVE",
    "audio/mpeg": lambda b: b[:3] == b"ID3" or (len(b) > 1 and b[0] == 0xFF and (b[1] & 0xE0) == 0xE0),
}
_AUDIO_ALIASES = {
    "audio/x-wav": "audio/wav",
    "audio/wave": "audio/wav",
    "audio/mp3": "audio/mpeg",
    "video/webm": "audio/webm",
}
_BASE64 = re.compile(r"^[A-Za-z0-9+/]+={0,2}$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


@dataclass(frozen=True)
class VoiceRequest:
    """A recording to transcribe, with supplier names as hints and the wanted quality."""

    audio: bytes
    mime_type: str
    hints: tuple[str, ...]
    quality: str


def clean_hints(raw: object) -> tuple[str, ...]:
    """Supplier names from the phone, sanitised before they go into the prompt."""
    if not isinstance(raw, list):
        return ()
    hints = []
    for item in raw[:MAX_HINTS]:
        if isinstance(item, str):
            text = _CONTROL.sub(" ", item).strip()[:MAX_HINT_LENGTH]
            if text and text not in hints:
                hints.append(text)
    return tuple(hints)


_SHOP_HOTWORDS = (
    "hazaar",
    "lakh",
    "dhai",
    "dedh",
    "sava",
    "saadhe",
    "paune",
    "rupaye",
    "nakad",
    "cheque",
    "UPI",
    "PhonePe",
    "Paytm",
    "GPay",
    "BHIM",
    "NEFT",
    "baaki",
    "hisaab",
    "supplier",
)
_PREFERRED_LANGUAGES = frozenset({"hi", "en"})


def build_hotwords(hints: tuple[str, ...]) -> str:
    """Supplier names + Indian payment/number terms to steer beam search."""
    parts = [*hints[:20], *_SHOP_HOTWORDS]
    return ", ".join(dict.fromkeys(parts))


def build_prompt(hints: tuple[str, ...]) -> str:
    """Supplier names first (most important for spelling), then the vocabulary."""
    names = ""
    for hint in hints:
        candidate = f"{names}, {hint}" if names else hint
        if len(candidate) + len(VOCABULARY_PROMPT) + 12 > MAX_PROMPT_CHARS:
            break
        names = candidate
    return f"Supplier: {names}. {VOCABULARY_PROMPT}" if names else VOCABULARY_PROMPT


def validate_voice_bytes(
    audio: bytes,
    declared_mime: object,
    raw_hints: object,
    quality: object,
    max_bytes: int,
) -> VoiceRequest:
    """Checks raw audio bytes, container signature, hints, and quality."""
    mime_type = declared_mime.split(";")[0].strip().lower() if isinstance(declared_mime, str) else ""
    mime_type = _AUDIO_ALIASES.get(mime_type, mime_type)
    if mime_type not in _AUDIO_SIGNATURES:
        raise UploadError(400, "Unsupported audio format.")
    if not audio:
        raise UploadError(400, "No audio was received.")
    if len(audio) > max_bytes:
        raise UploadError(413, "The recording is too long. Please keep it under 30 seconds.")
    if len(audio) < 12 or not _AUDIO_SIGNATURES[mime_type](audio):
        raise UploadError(400, "The file does not look like a real recording.")
    if quality not in QUALITIES:
        raise UploadError(400, "Quality must be 'fast' or 'accurate'.")
    return VoiceRequest(audio, mime_type, clean_hints(raw_hints), quality)


def validate_voice_payload(payload: object, max_bytes: int) -> VoiceRequest:
    """Checks {audioBase64, mimeType, hints?, quality?} and decodes the audio bytes."""
    if not isinstance(payload, dict):
        raise UploadError(400, "The request body must be a JSON object.")
    declared = payload.get("mimeType")
    mime_type = declared.split(";")[0].strip().lower() if isinstance(declared, str) else ""
    mime_type = _AUDIO_ALIASES.get(mime_type, mime_type)
    if mime_type not in _AUDIO_SIGNATURES:
        raise UploadError(400, "Unsupported audio format.")
    data = payload.get("audioBase64")
    if not isinstance(data, str) or not data:
        raise UploadError(400, "No audio was received.")
    if len(data) % 4 or not _BASE64.match(data):
        raise UploadError(400, "The audio data is not valid base64.")
    try:
        audio = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as error:
        raise UploadError(400, "The audio data is not valid base64.") from error
    return validate_voice_bytes(audio, declared, payload.get("hints"), payload.get("quality", "accurate"), max_bytes)


class AudioDecodeError(ValueError):
    """The recording could not be decoded."""


def decode_audio(data: bytes) -> np.ndarray:
    """Any browser recording (WebM/Opus, MP4/AAC, Ogg, WAV) -> 16 kHz mono float32."""
    from faster_whisper.audio import decode_audio as whisper_decode  # lazy: tests need no codecs

    try:
        return whisper_decode(io.BytesIO(data), sampling_rate=SAMPLE_RATE)
    except Exception as error:  # PyAV raises many codec-specific errors
        raise AudioDecodeError("The recording could not be decoded.") from error


class SpeechModel(Protocol):
    """A loaded Whisper model."""

    def transcribe(self, audio: np.ndarray, prompt: str, hotwords: str = "") -> tuple[str, str]:
        """Returns the text and the detected language."""


class WhisperSpeechModel:
    """One Whisper model, loaded once. A lock keeps one decode per model at a time."""

    supports_hotwords = True

    def __init__(
        self,
        size: str,
        threads: int,
        *,
        beam_size: int = 1,
        multilingual: bool = False,
        guard_language: bool = False,
    ) -> None:
        from faster_whisper import WhisperModel

        self._model = WhisperModel(size, device="cpu", compute_type="int8", cpu_threads=threads)
        self._beam_size = beam_size
        self._multilingual = multilingual
        self._guard_language = guard_language
        self._lock = threading.Lock()

    def _run(self, audio: np.ndarray, prompt: str, hotwords: str, language: str | None) -> tuple[str, str]:
        # Short clips (<= 6s) decode ~40% faster on CPU with beam=3 without hurting command accuracy.
        beam_size = min(self._beam_size, 3) if len(audio) <= 6 * SAMPLE_RATE else self._beam_size
        segments, info = self._model.transcribe(
            audio,
            language=language,
            beam_size=beam_size,
            multilingual=self._multilingual if language is None else False,
            initial_prompt=prompt,
            hotwords=hotwords or None,
            condition_on_previous_text=False,
            without_timestamps=True,
            vad_filter=True,  # skips silence, which stops Whisper inventing words
        )
        text = " ".join(segment.text.strip() for segment in segments)
        return text.strip(), info.language

    def transcribe(self, audio: np.ndarray, prompt: str, hotwords: str = "") -> tuple[str, str]:
        """Transcribes, retrying pinned to Hindi when a short Hinglish clip is misdetected."""
        with self._lock:
            text, language = self._run(audio, prompt, hotwords, language=None)
            # Short Hinglish clips can misdetect as Urdu/Marathi/Nepali; retry pinned to Hindi.
            if self._guard_language and language not in _PREFERRED_LANGUAGES:
                text, language = self._run(audio, prompt, hotwords, language="hi")
        return text, language


class VoiceTranscriber:
    """Decodes a recording, picks the model for the requested quality and transcribes."""

    def __init__(
        self,
        models: dict[str, SpeechModel],
        decoder: Callable[[bytes], np.ndarray] = decode_audio,
    ) -> None:
        if not models:
            raise ValueError("At least one speech model is required.")
        self._models = models
        self._decode = decoder

    def model_for(self, quality: str) -> SpeechModel:
        """The model for "fast" or "accurate", or whichever one is loaded."""
        # Fall back to whichever model is loaded if the requested one is not.
        return self._models.get(quality) or next(iter(self._models.values()))

    def transcribe(self, request: VoiceRequest) -> dict:
        """Decodes, checks length, and transcribes a recording; returns text and language."""
        audio = self._decode(request.audio)
        seconds = len(audio) / SAMPLE_RATE
        if seconds > MAX_AUDIO_SECONDS + 1:
            raise UploadError(413, "The recording is too long. Please keep it under 30 seconds.")
        if seconds < 0.3 or float(np.abs(audio).max(initial=0.0)) < 1e-3:
            return {"text": "", "language": "", "seconds": round(seconds, 2)}
        model = self.model_for(request.quality)
        prompt = build_prompt(request.hints)
        if getattr(model, "supports_hotwords", False):
            text, language = model.transcribe(audio, prompt, hotwords=build_hotwords(request.hints))
        else:
            text, language = model.transcribe(audio, prompt)
        return {"text": text, "language": language, "seconds": round(seconds, 2)}


def load_whisper(fast_size: str, accurate_size: str, threads: int) -> VoiceTranscriber:
    """Loads the configured models; an empty size disables that quality level."""
    models: dict[str, SpeechModel] = {}
    if fast_size:
        models["fast"] = WhisperSpeechModel(fast_size, threads, beam_size=1)
    if accurate_size:
        models["accurate"] = (
            models["fast"]
            if accurate_size == fast_size and fast_size
            else WhisperSpeechModel(accurate_size, threads, beam_size=5, multilingual=True, guard_language=True)
        )
    return VoiceTranscriber(models)
