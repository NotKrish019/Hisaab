"""Runtime settings from environment variables."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass


def _int(env: dict[str, str], name: str, default: int, low: int, high: int) -> int:
    try:
        value = int(env.get(name, default))
    except (TypeError, ValueError):
        return default
    return value if low <= value <= high else default


_WHISPER_SIZES = {"", "tiny", "base", "small", "medium", "large-v3", "turbo"}


def _model_name(env: dict[str, str], name: str, default: str) -> str:
    value = env.get(name, default).strip().lower()
    return value if value in _WHISPER_SIZES else default


_SAFE_TOKEN = re.compile(r"^[A-Za-z0-9._:-]{1,200}$")
_SAFE_ORIGIN = re.compile(r"^https?://[A-Za-z0-9.-]+(?::\d{1,5})?$")


def _origins(env: dict[str, str], name: str) -> tuple[str, ...]:
    """Comma-separated allowed browser origins (e.g. a Vercel frontend URL)."""
    origins: list[str] = []
    for raw in env.get(name, "").split(","):
        origin = raw.strip().rstrip("/")
        if _SAFE_ORIGIN.match(origin) and origin not in origins:
            origins.append(origin)
    return tuple(origins)


def _token(env: dict[str, str], name: str) -> str:
    """A config value that ends up in the page: plain characters only, never markup."""
    value = env.get(name, "").strip()
    return value if _SAFE_TOKEN.match(value) else ""


@dataclass(frozen=True)
class Settings:
    """Server configuration, read from environment variables."""

    production: bool = False
    allow_anonymous: bool = False  # production refuses unauthenticated AI calls unless opted in
    # Vercel preview deployments (one per branch) skip sign-in: Google sign-in only works on the
    # domains listed in Firebase, and each preview has its own address. Production is unaffected.
    preview: bool = False
    max_body_bytes: int = 7 * 1024 * 1024  # base64 of a 5 MB photo, plus JSON
    max_image_bytes: int = 5 * 1024 * 1024
    scans_per_minute: int = 12
    # Cap on AI requests from ALL callers together, so open (anonymous) demo mode cannot be
    # used to burn the server's CPU from many addresses at once. 0 turns the cap off.
    global_ai_requests_per_minute: int = 120
    max_concurrent_scans: int = 2
    ocr_threads: int = 0  # 0 = choose from CPU count
    trust_proxy: bool = True  # Cloud Run sits behind Google's front end
    voice_fast_model: str = "base"  # live captions; "" disables
    voice_accurate_model: str = (
        "base"  # final transcript; "turbo" (large-v3-turbo) is more accurate but needs ~4 GB; "" disables
    )
    max_voice_bytes: int = 1_500_000  # ~30 s of compressed speech
    voice_requests_per_minute: int = 60  # live captions send a request every few seconds
    voice_threads: int = 0  # 0 = choose from CPU count
    tts_enabled: bool = True
    tts_requests_per_minute: int = 30
    tts_voice_hi: str = "hf_alpha"
    tts_voice_en: str = "af_heart"
    # Firebase web app (Authentication + Firestore). These values are public by design:
    # they identify the project; security comes from Auth and the Firestore rules.
    firebase_api_key: str = ""
    firebase_auth_domain: str = ""
    firebase_project_id: str = ""
    firebase_app_id: str = ""
    firebase_messaging_sender_id: str = ""
    cors_origins: tuple[str, ...] = ()
    # Serve public/ from this server. Off on Vercel, whose CDN serves public/ itself.
    serve_static: bool = True

    @property
    def firebase_web_config(self) -> dict | None:
        """The config the browser needs, or None when sign-in is not set up (local-only mode)."""
        if self.preview:
            return None
        if not (self.firebase_api_key and self.firebase_project_id and self.firebase_app_id):
            return None
        return {
            "apiKey": self.firebase_api_key,
            "authDomain": self.firebase_auth_domain or f"{self.firebase_project_id}.firebaseapp.com",
            "projectId": self.firebase_project_id,
            "appId": self.firebase_app_id,
            "messagingSenderId": self.firebase_messaging_sender_id,
        }

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> Settings:
        """Builds settings from the environment (or the given mapping, for tests)."""
        env = dict(os.environ if env is None else env)
        preview = env.get("VERCEL_ENV", "") == "preview"
        return cls(
            production=env.get("APP_ENV", "").lower() == "production",
            # A preview has no sign-in, so scanning and voice must work without it there.
            allow_anonymous=preview or env.get("ALLOW_ANONYMOUS", "").lower() == "true",
            preview=preview,
            scans_per_minute=_int(env, "SCANS_PER_MINUTE", 12, 1, 1000),
            global_ai_requests_per_minute=_int(env, "GLOBAL_AI_REQUESTS_PER_MINUTE", 120, 0, 100_000),
            max_concurrent_scans=_int(env, "MAX_CONCURRENT_SCANS", 2, 1, 16),
            ocr_threads=_int(env, "OCR_THREADS", 0, 0, 64),
            trust_proxy=env.get("TRUST_PROXY", "true").lower() != "false",
            voice_fast_model=_model_name(env, "VOICE_FAST_MODEL", "base"),
            voice_accurate_model=_model_name(env, "VOICE_ACCURATE_MODEL", "base"),
            voice_threads=_int(env, "VOICE_THREADS", 0, 0, 64),
            tts_enabled=env.get("TTS_ENABLED", "true").lower() != "false",
            tts_requests_per_minute=_int(env, "TTS_REQUESTS_PER_MINUTE", 30, 1, 1000),
            tts_voice_hi=_token(env, "TTS_VOICE_HI") or "hf_alpha",
            tts_voice_en=_token(env, "TTS_VOICE_EN") or "af_heart",
            firebase_api_key=_token(env, "FIREBASE_API_KEY"),
            firebase_auth_domain=_token(env, "FIREBASE_AUTH_DOMAIN"),
            firebase_project_id=_token(env, "FIREBASE_PROJECT_ID"),
            firebase_app_id=_token(env, "FIREBASE_APP_ID"),
            firebase_messaging_sender_id=_token(env, "FIREBASE_MESSAGING_SENDER_ID"),
            cors_origins=_origins(env, "CORS_ORIGINS"),
            serve_static=env.get("SERVE_STATIC", "false" if env.get("VERCEL") else "true").lower() != "false",
        )
