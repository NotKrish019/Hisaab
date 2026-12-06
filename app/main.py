"""Hisaab web server: serves the app and reads bill photos with our own OCR pipeline.

Run locally:   uvicorn --factory app.main:create_production_app --port 8080
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import json
import logging
import os
from collections.abc import Sequence
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Protocol

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from app.auth import AuthError, FirebaseTokenVerifier
from app.pipeline import ImageDecodeError
from app.profiles import SupplierProfile, clean_profiles
from app.security import (
    HSTS,
    SECURITY_HEADERS,
    RateLimiter,
    UploadError,
    client_id,
    validate_image_bytes,
    validate_image_payload,
)
from app.settings import Settings
from app.tts import SpeechSynthesizer, validate_tts_payload
from app.voice import AudioDecodeError, VoiceRequest, validate_voice_bytes, validate_voice_payload

PUBLIC_DIR = Path(__file__).resolve().parent.parent / "public"
NO_CACHE_PATHS = {"/", "/index.html", "/login", "/sw.js"}
logger = logging.getLogger("hisaab")


class BillReaderLike(Protocol):
    def read(self, data: bytes, profiles: Sequence[SupplierProfile] = ()) -> dict: ...


class VoiceLike(Protocol):
    def transcribe(self, request: VoiceRequest) -> dict: ...


RETRY_AFTER_SECONDS = "30"


def _error(status: int, message: str) -> JSONResponse:
    response = JSONResponse({"error": message}, status_code=status)
    if status == 429:
        response.headers["Retry-After"] = RETRY_AFTER_SECONDS
    return response


async def _read_body(request: Request, limit: int, too_large_message: str = "The upload is too large.") -> bytes:
    """Reads the body but stops as soon as it exceeds the limit."""
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise UploadError(413, too_large_message)
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise UploadError(413, too_large_message)
        chunks.append(chunk)
    return b"".join(chunks)


async def _read_json(
    request: Request,
    limit: int,
    too_large_message: str = "The upload is too large.",
) -> object:
    body = await _read_body(request, limit, too_large_message)
    try:
        return json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise UploadError(400, "The request body is not valid JSON.") from error


def _decode_header_json(raw: str | None) -> object:
    """Decodes an optional UTF-8 base64 JSON metadata header sent alongside binary uploads."""
    if not raw or len(raw) > 32_768:
        return None
    try:
        return json.loads(base64.b64decode(raw, validate=True).decode("utf-8"))
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError):
        return None


def create_app(
    reader: BillReaderLike | None,
    settings: Settings | None = None,
    lifespan=None,
    voice: VoiceLike | None = None,
    verifier: FirebaseTokenVerifier | None = None,
    tts: SpeechSynthesizer | None = None,
) -> FastAPI:
    """Builds the app. Reader, voice and tts are injected so tests run without loading models."""
    settings = settings or Settings()
    app = FastAPI(title="Hisaab", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(GZipMiddleware, minimum_size=500)
    app.state.reader = reader
    app.state.voice = voice
    app.state.tts = tts
    limiter = RateLimiter(limit=settings.scans_per_minute)
    voice_limiter = RateLimiter(limit=settings.voice_requests_per_minute)
    tts_limiter = RateLimiter(limit=settings.tts_requests_per_minute)
    # One shared budget for every caller: bounds total model work even if many addresses are used.
    global_limiter = RateLimiter(limit=settings.global_ai_requests_per_minute or 1)
    scan_slots = asyncio.Semaphore(settings.max_concurrent_scans)
    voice_slots = asyncio.Semaphore(2)
    tts_slots = asyncio.Semaphore(2)

    auth_config = settings.firebase_web_config
    if verifier is None and auth_config:
        verifier = FirebaseTokenVerifier(auth_config["projectId"])
    if verifier is None and settings.production and not settings.allow_anonymous:
        logger.warning(
            "Production mode without Firebase config: AI endpoints require ALLOW_ANONYMOUS=true or Firebase."
        )

    def caller(request: Request) -> str:
        peer = request.client.host if request.client else None
        return client_id(dict(request.headers), peer, settings.trust_proxy)

    async def signed_in(request: Request) -> str | None:
        """With sign-in set up, only signed-in users may use the models. Returns the
        rate-limit key: the user's id when signed in, else the caller's address."""
        if verifier is None:
            if settings.production and not settings.allow_anonymous:
                return None
            return caller(request)
        try:
            user = await run_in_threadpool(verifier.verify, request.headers.get("authorization"))
        except AuthError:
            return None
        return f"user:{user.uid}"

    async def admit(
        request: Request,
        service: object | None,
        limiter: RateLimiter,
        *,
        unavailable: str,
        sign_in: str,
        too_many: str,
    ) -> JSONResponse | None:
        """Shared gate for the AI endpoints: service loaded, caller signed in, within the rate limits.
        Returns the error response to send, or None when the request may go ahead."""
        if service is None:
            return _error(503, unavailable)
        who = await signed_in(request)
        if who is None:
            return _error(401, sign_in)
        if not limiter.allow(who):
            return _error(429, too_many)
        if settings.global_ai_requests_per_minute and not global_limiter.allow("all"):
            return _error(429, "The service is busy right now. Please try again in a moment.")
        return None

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        try:
            response = await call_next(request)
        except Exception:  # never leak a stack trace to the client
            logger.exception("Unhandled error on %s", request.url.path)
            response = _error(500, "Something went wrong. Please try again.")
        response.headers.update(SECURITY_HEADERS)
        if settings.cors_origins:
            response.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
        if settings.production:
            response.headers["Strict-Transport-Security"] = HSTS
        if request.url.path in NO_CACHE_PATHS:
            response.headers["Cache-Control"] = "no-cache"
        elif not request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "public, max-age=3600" if settings.production else "no-cache"
        return response

    @app.get("/login")
    async def login_page() -> FileResponse:
        return FileResponse(PUBLIC_DIR / "index.html")

    @app.get("/healthz")
    async def health() -> dict:
        return {"status": "ok"}

    @app.get("/api/status")
    async def status() -> dict:
        return {
            "aiEnabled": app.state.reader is not None,
            "voiceEnabled": app.state.voice is not None,
            "ttsEnabled": app.state.tts is not None,
            "engine": "PP-OCRv6 + Hisaab bill parser + Whisper + Kokoro TTS (all self-hosted)",
            # Firebase web config: the app shows its sign-in screen only when this is set.
            "auth": auth_config,
        }

    @app.post("/api/bills/extract")
    async def extract(request: Request) -> JSONResponse:
        refused = await admit(
            request,
            app.state.reader,
            limiter,
            unavailable="Bill scanning is not available right now. Please enter the bill manually.",
            sign_in="Please sign in again to scan bills.",
            too_many="Too many bills scanned in a minute. Please wait and try again.",
        )
        if refused:
            return refused
        try:
            content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
            if content_type == "application/json" or not content_type:
                payload = await _read_json(
                    request, settings.max_body_bytes, "The image is too large. Please use a photo under 5 MB."
                )
                image = validate_image_payload(payload, settings.max_image_bytes)
                # Bill layouts this shop taught Hisaab (see app/profiles.py); validated, never stored.
                profiles = clean_profiles(payload.get("supplierProfiles") if isinstance(payload, dict) else None)
            else:
                raw_image = await _read_body(
                    request, settings.max_image_bytes, "The image is too large. Please use a photo under 5 MB."
                )
                image = validate_image_bytes(raw_image, content_type, settings.max_image_bytes)
                profiles = clean_profiles(_decode_header_json(request.headers.get("x-hisaab-profiles")))
        except UploadError as error:
            return _error(error.status, error.message)

        try:
            async with scan_slots:  # OCR is CPU-heavy; cap parallel scans per instance
                bill = await run_in_threadpool(app.state.reader.read, image, profiles)
        except ImageDecodeError:
            return _error(400, "The file could not be opened as an image.")
        except Exception:
            logger.exception("Bill reading failed")
            return _error(502, "Could not read this bill. Try a clearer photo, or enter it manually.")
        return JSONResponse({"bill": bill})

    @app.post("/api/voice/transcribe")
    async def transcribe(request: Request) -> JSONResponse:
        refused = await admit(
            request,
            app.state.voice,
            voice_limiter,
            unavailable="Voice entry is not available right now. Please type instead.",
            sign_in="Please sign in again to use voice.",
            too_many="Too many voice requests. Please wait a moment.",
        )
        if refused:
            return refused
        try:
            raw_content_type = request.headers.get("content-type", "")
            media_type = raw_content_type.split(";")[0].strip().lower()
            if media_type == "application/json" or not media_type:
                # base64 grows data by a third; allow for that plus the JSON wrapper.
                payload = await _read_json(
                    request,
                    settings.max_voice_bytes * 4 // 3 + 16_384,
                    "The recording is too large. Please keep it under 30 seconds.",
                )
                voice_request = validate_voice_payload(payload, settings.max_voice_bytes)
            else:
                raw_audio = await _read_body(
                    request,
                    settings.max_voice_bytes,
                    "The recording is too large. Please keep it under 30 seconds.",
                )
                hints = _decode_header_json(request.headers.get("x-hisaab-hints"))
                quality = request.headers.get("x-hisaab-quality", "accurate")
                voice_request = validate_voice_bytes(
                    raw_audio, raw_content_type, hints, quality, settings.max_voice_bytes
                )
            async with voice_slots:
                result = await run_in_threadpool(app.state.voice.transcribe, voice_request)
        except UploadError as error:
            return _error(error.status, error.message)
        except AudioDecodeError:
            return _error(400, "The recording could not be read. Please try again.")
        except Exception:
            logger.exception("Transcription failed")
            return _error(502, "Could not understand the recording. Please try again or type it.")
        return JSONResponse(result)

    @app.post("/api/voice/speak")
    async def speak(request: Request) -> Response:
        refused = await admit(
            request,
            app.state.tts,
            tts_limiter,
            unavailable="Voice playback is not available right now.",
            sign_in="Please sign in again to hear replies.",
            too_many="Too many voice playback requests. Please wait a moment.",
        )
        if refused:
            return refused
        try:
            payload = await _read_json(request, 4096, "The text is too long.")
            tts_request = validate_tts_payload(payload)
            async with tts_slots:
                wav = await run_in_threadpool(app.state.tts.synthesize, tts_request)
        except UploadError as error:
            return _error(error.status, error.message)
        except Exception:
            logger.exception("Speech synthesis failed")
            return _error(502, "Could not generate speech right now.")
        return Response(content=wav, media_type="audio/wav", headers={"Cache-Control": "no-store"})

    @app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    async def api_not_found(path: str) -> JSONResponse:
        return _error(404, "Not found.")

    if settings.serve_static:
        app.mount("/", StaticFiles(directory=PUBLIC_DIR, html=True), name="static")
    if settings.cors_origins:
        # Added last so CORS sits outermost and also wraps error/preflight responses.
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(settings.cors_origins),
            allow_methods=["GET", "POST", "OPTIONS"],
            allow_headers=[
                "Authorization",
                "Content-Type",
                "X-Hisaab-Profiles",
                "X-Hisaab-Quality",
                "X-Hisaab-Hints",
            ],
            max_age=3600,
        )
    return app


def _load_env_file(path: Path) -> None:
    """Loads KEY=VALUE lines from a local .env file without overwriting real environment vars."""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        if key:
            os.environ.setdefault(key, value)


def create_production_app() -> FastAPI:
    """Entry point for uvicorn: loads the OCR, speech, and TTS models once at startup."""
    from app.ocr import RapidOcrEngine
    from app.pipeline import BillReader
    from app.tts import load_tts
    from app.voice import load_whisper

    logging.basicConfig(level=logging.INFO)
    _load_env_file(Path(".env"))
    settings = Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        threads = settings.ocr_threads or None
        app.state.reader = BillReader(RapidOcrEngine(threads=threads))
        logger.info("OCR models loaded")
        if settings.voice_fast_model or settings.voice_accurate_model:
            try:
                voice_threads = settings.voice_threads or min(8, os.cpu_count() or 2)
                app.state.voice = await run_in_threadpool(
                    load_whisper, settings.voice_fast_model, settings.voice_accurate_model, voice_threads
                )
                logger.info("Speech models loaded")
            except Exception:  # the app still works without voice
                logger.exception("Speech models failed to load; voice entry is disabled")
        if settings.tts_enabled:
            try:
                app.state.tts = await run_in_threadpool(load_tts, settings.tts_voice_hi, settings.tts_voice_en)
                logger.info("TTS model loaded")
            except Exception:  # falls back to browser speechSynthesis
                logger.exception("TTS model failed to load; neural voice playback is disabled")
        yield

    return create_app(reader=None, settings=settings, lifespan=lifespan)
