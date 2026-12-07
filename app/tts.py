"""Self-hosted neural text-to-speech for Hinglish and English replies.

Uses Kokoro-82M (Apache-2.0) via kokoro-onnx (int8 on CPU). All synthesis runs
in memory on our server with zero external AI API calls.
"""

from __future__ import annotations

import io
import os
import re
import threading
import urllib.request
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np

from app.security import UploadError

MAX_TTS_CHARS = 500
LANGUAGES = ("hi", "en")
DEFAULT_VOICE_HI = "hf_alpha"
DEFAULT_VOICE_EN = "af_heart"

MODEL_RELEASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
MODEL_FILENAME = "kokoro-v1.0.int8.onnx"
VOICES_FILENAME = "voices-v1.0.bin"

_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_EMOJI = re.compile(r"[\U00010000-\U0010ffff]")
_NUM_COMMAS = re.compile(r"(?<=\d),(?=\d)")
_RUPEE = re.compile(r"₹\s*")
_LANG_TAG = re.compile(r"\([a-z]{2}(?:-[a-z]{2})?\)")
_MULTI_SPACE = re.compile(r"\s+")
_WORD = re.compile(r"\b[A-Za-z]+\b")

# Common Romanized Hindi words used by assistant.js and voice replies. Converting
# these to Devanagari lets espeak-ng (lang="hi") pronounce Hindi naturally while
# seamlessly code-switching to English supplier names and words like UPI / Paytm.
_HINGLISH_WORDS: dict[str, str] = {
    "aaj": "आज",
    "aakhri": "आखिरी",
    "aaya": "आया",
    "abhi": "अभी",
    "aise": "ऐसे",
    "aur": "और",
    "baad": "बाद",
    "baaki": "बाकी",
    "bhejne": "भेजने",
    "boliye": "बोलिए",
    "check": "चेक",
    "chuniye": "चुनिए",
    "daaliye": "डालिए",
    "dena": "देना",
    "dikhega": "दिखेगा",
    "diya": "दिया",
    "diye": "दिए",
    "doon": "दूँ",
    "ek": "एक",
    "gaya": "गया",
    "hai": "है",
    "hain": "हैं",
    "hisaab": "हिसाब",
    "hoon": "हूँ",
    "hua": "हुआ",
    "iske": "इसके",
    "jaise": "जैसे",
    "jud": "जुड़",
    "ka": "का",
    "kab": "कब",
    "kaha": "कहा",
    "kal": "कल",
    "kar": "कर",
    "karna": "करना",
    "karo": "करो",
    "kaunsa": "कौनसा",
    "ke": "के",
    "khata": "खाता",
    "khate": "खाते",
    "khol": "खोल",
    "ki": "की",
    "kisi": "किसी",
    "kitna": "कितना",
    "ko": "को",
    "koi": "कोई",
    "kuch": "कुछ",
    "kul": "कुल",
    "kya": "क्या",
    "likh": "लिख",
    "likha": "लिखा",
    "liye": "लिए",
    "mein": "में",
    "naam": "नाम",
    "nahi": "नहीं",
    "nakad": "नकद",
    "naya": "नया",
    "parso": "परसों",
    "pehle": "पहले",
    "raha": "रहा",
    "rahega": "रहेगा",
    "rupaye": "रुपये",
    "saaf": "साफ़",
    "saare": "सारे",
    "sabka": "सबका",
    "sabse": "सबसे",
    "samajh": "समझ",
    "se": "से",
    "tak": "तक",
    "theek": "ठीक",
    "to": "तो",
    "wahan": "वहाँ",
    "ya": "या",
    "zyada": "ज़्यादा",
}


@dataclass(frozen=True)
class TtsRequest:
    """Text to speak, and its language ("hi" or "en")."""

    text: str
    language: str


def validate_tts_payload(payload: object) -> TtsRequest:
    """Validates {text, language?} for /api/voice/speak."""
    if not isinstance(payload, dict):
        raise UploadError(400, "The request body must be a JSON object.")
    raw_text = payload.get("text")
    if not isinstance(raw_text, str):
        raise UploadError(400, "No text was received.")
    text = _CONTROL.sub(" ", raw_text).strip()
    if not text:
        raise UploadError(400, "No text was received.")
    if len(text) > MAX_TTS_CHARS:
        raise UploadError(400, f"Text must be {MAX_TTS_CHARS} characters or less.")
    language = payload.get("language", "hi")
    if language not in LANGUAGES:
        raise UploadError(400, "Language must be 'hi' or 'en'.")
    return TtsRequest(text=text, language=language)


def prepare_speech_text(text: str, language: str) -> str:
    """Normalizes currency, numbers, and Hinglish words for clear pronunciation."""
    cleaned = _EMOJI.sub("", _CONTROL.sub(" ", text))
    cleaned = _NUM_COMMAS.sub("", cleaned)
    if language == "hi":
        # Replace "₹12500" -> "12500 रुपये" without turning dates or counts like "2 bill" into rupees.
        cleaned = re.sub(r"₹\s*(\d+(?:\.\d+)?)", r"\1 रुपये ", cleaned)
        cleaned = _RUPEE.sub("रुपये ", cleaned)
        cleaned = re.sub(r"रुपये\s+(?:रुपये|rupaye|rupees)\b", "रुपये", cleaned, flags=re.I)
        cleaned = _WORD.sub(lambda m: _HINGLISH_WORDS.get(m.group(0).lower(), m.group(0)), cleaned)
    else:
        cleaned = _RUPEE.sub("rupees ", cleaned)
    return _MULTI_SPACE.sub(" ", cleaned).strip()


def samples_to_wav(samples: np.ndarray, sample_rate: int) -> bytes:
    """Encodes float32 [-1, 1] mono audio to 16-bit PCM WAV bytes in memory."""
    pcm = (np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(pcm.tobytes())
    return buf.getvalue()


def default_cache_dir() -> Path:
    """Where the Kokoro model files are cached (TTS_CACHE_DIR, else HF_HOME)."""
    root = os.environ.get("TTS_CACHE_DIR") or os.environ.get("HF_HOME")
    base = Path(root) if root else Path.home() / ".cache" / "hisaab"
    return base / "kokoro"


def ensure_kokoro_files(cache_dir: Path | None = None) -> tuple[Path, Path]:
    """Ensures the Kokoro ONNX model and voice pack are present locally."""
    target = cache_dir or default_cache_dir()
    target.mkdir(parents=True, exist_ok=True)
    model_path = target / MODEL_FILENAME
    voices_path = target / VOICES_FILENAME
    offline = os.environ.get("HF_HUB_OFFLINE", "").lower() in {"1", "true", "yes"}
    for path, name in ((model_path, MODEL_FILENAME), (voices_path, VOICES_FILENAME)):
        if path.exists() and path.stat().st_size > 0:
            continue
        if offline:
            raise FileNotFoundError(f"Missing offline TTS model file: {path}")
        url = f"{MODEL_RELEASE}/{name}"
        tmp = path.with_suffix(path.suffix + ".part")
        urllib.request.urlretrieve(url, tmp)  # noqa: S310 -- pinned HTTPS GitHub release URL
        tmp.replace(path)
    return model_path, voices_path


class SpeechSynthesizer(Protocol):
    """Anything that turns text into WAV bytes (Kokoro, or a test double)."""

    def synthesize(self, request: TtsRequest) -> bytes:
        """Returns WAV audio for the request."""


class KokoroSynthesizer:
    """Thread-safe Kokoro-82M ONNX synthesizer returning 24 kHz WAV bytes."""

    def __init__(
        self,
        model_path: Path,
        voices_path: Path,
        voice_hi: str = DEFAULT_VOICE_HI,
        voice_en: str = DEFAULT_VOICE_EN,
        threads: int | None = None,
    ) -> None:
        import onnxruntime as ort
        from kokoro_onnx import Kokoro  # lazy import so tests need no ONNX weights

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = threads or min(4, max(1, (os.cpu_count() or 2) // 2))
        opts.inter_op_num_threads = 1
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        session = ort.InferenceSession(str(model_path), sess_options=opts, providers=["CPUExecutionProvider"])
        self._kokoro = Kokoro.from_session(session, str(voices_path))
        self._voice_hi = voice_hi
        self._voice_en = voice_en
        self._lock = threading.Lock()

    def warmup(self) -> None:
        """Runs a tiny synthesis at startup so the first user tap has no cold-start lag."""
        with self._lock:
            self._kokoro.create("hi", voice=self._voice_hi, speed=1.08, lang="hi")

    def synthesize(self, request: TtsRequest) -> bytes:
        """Speaks the text in the requested voice; returns WAV bytes."""
        spoken = prepare_speech_text(request.text, request.language)
        if not spoken:
            raise UploadError(400, "No speakable text was received.")
        lang = "hi" if request.language == "hi" else "en-us"
        voice = self._voice_hi if request.language == "hi" else self._voice_en
        with self._lock:
            # Strip inline espeak-ng language-switch flags such as "(en)" / "(hi)"
            # so Kokoro does not vocalize them literally around code-switched words.
            phonemes = self._kokoro.tokenizer.phonemize(spoken, lang=lang)
            clean_phonemes = _MULTI_SPACE.sub(" ", _LANG_TAG.sub(" ", phonemes)).strip()
            if clean_phonemes:
                samples, sample_rate = self._kokoro.create(
                    clean_phonemes,
                    voice=voice,
                    speed=1.08,
                    is_phonemes=True,
                )
            else:
                samples, sample_rate = self._kokoro.create(spoken, voice=voice, speed=1.08, lang=lang)
        return samples_to_wav(samples, sample_rate)


def load_tts(
    voice_hi: str = DEFAULT_VOICE_HI,
    voice_en: str = DEFAULT_VOICE_EN,
    cache_dir: Path | None = None,
) -> KokoroSynthesizer:
    """Downloads (once) and loads the Kokoro voices."""
    model_path, voices_path = ensure_kokoro_files(cache_dir)
    synth = KokoroSynthesizer(model_path, voices_path, voice_hi=voice_hi, voice_en=voice_en)
    synth.warmup()
    return synth
