"""Hisaab web server: serves the app and reads bill photos with our own OCR pipeline.

Run locally:   uvicorn --factory app.main:create_production_app --port 8080
"""

from __future__ import annotations

import logging
import os
from collections.abc import AsyncIterator, Awaitable, Callable, Sequence
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from pathlib import Path
from typing import Protocol

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from app.auth import FirebaseTokenVerifier
from app.gate import AccessGate
from app.http_io import error_response
from app.lazy import LazyModel, warm_up_in_order
from app.profiles import SupplierProfile
from app.routes import bills_router, speech_router, voice_router
from app.security import HSTS, SECURITY_HEADERS
from app.settings import Settings
from app.tts import SpeechSynthesizer
from app.voice import VoiceRequest

PUBLIC_DIR = Path(__file__).resolve().parent.parent / "public"
NO_CACHE_PATHS = {"/", "/index.html", "/login", "/sw.js"}
CORS_HEADERS = ["Authorization", "Content-Type", "X-Hisaab-Profiles", "X-Hisaab-Quality", "X-Hisaab-Hints"]
logger = logging.getLogger("hisaab")
Lifespan = Callable[[FastAPI], AbstractAsyncContextManager[None]]


class BillReaderLike(Protocol):
    """Anything that reads a bill photo into a bill dict (the OCR pipeline, or a test double)."""

    def read(self, data: bytes, profiles: Sequence[SupplierProfile] = ()) -> dict:
        """Reads one photo, using known supplier layouts."""


class VoiceLike(Protocol):
    """Anything that turns a recording into text (Whisper, or a test double)."""

    def transcribe(self, request: VoiceRequest) -> dict:
        """Transcribes one recording."""


def _add_security_headers(app: FastAPI, settings: Settings) -> None:
    @app.middleware("http")
    async def security_headers(request: Request, call_next: Callable[[Request], Awaitable[Response]]) -> Response:
        try:
            response = await call_next(request)
        except Exception:  # never leak a stack trace to the client
            logger.exception("Unhandled error on %s", request.url.path)
            response = error_response(500, "Something went wrong. Please try again.")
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


def _add_pages_and_status(app: FastAPI, auth_config: dict | None) -> None:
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


def create_app(
    reader: BillReaderLike | None,
    settings: Settings | None = None,
    lifespan: Lifespan | None = None,
    voice: VoiceLike | None = None,
    verifier: FirebaseTokenVerifier | None = None,
    tts: SpeechSynthesizer | None = None,
) -> FastAPI:
    """Builds the app. Reader, voice and tts are injected so tests run without loading models."""
    settings = settings or Settings()
    app = FastAPI(title="Hisaab", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(GZipMiddleware, minimum_size=500)
    app.state.reader, app.state.voice, app.state.tts = reader, voice, tts

    auth_config = settings.firebase_web_config
    if verifier is None and auth_config:
        verifier = FirebaseTokenVerifier(auth_config["projectId"])
    gate = AccessGate(settings, verifier)

    _add_security_headers(app, settings)
    _add_pages_and_status(app, auth_config)
    for router in (bills_router(settings, gate), voice_router(settings, gate), speech_router(settings, gate)):
        app.include_router(router)

    @app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    async def api_not_found() -> JSONResponse:
        return error_response(404, "Not found.")

    if settings.serve_static:
        app.mount("/", StaticFiles(directory=PUBLIC_DIR, html=True), name="static")
    if settings.cors_origins:
        # Added last so CORS sits outermost and also wraps error/preflight responses.
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(settings.cors_origins),
            allow_methods=["GET", "POST", "OPTIONS"],
            allow_headers=CORS_HEADERS,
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
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.reader = BillReader(RapidOcrEngine(threads=settings.ocr_threads or None))
        logger.info("OCR models loaded")
        # Speech and text-to-speech load in the background: the page and scanning answer at once.
        slow_models = []
        if settings.voice_fast_model or settings.voice_accurate_model:
            voice_threads = settings.voice_threads or min(8, os.cpu_count() or 2)
            app.state.voice = LazyModel(
                "Speech",
                lambda: load_whisper(settings.voice_fast_model, settings.voice_accurate_model, voice_threads),
            )
            slow_models.append(app.state.voice)
        if settings.tts_enabled:
            app.state.tts = LazyModel("TTS", lambda: load_tts(settings.tts_voice_hi, settings.tts_voice_en))
            slow_models.append(app.state.tts)
        warm_up_in_order(slow_models)
        yield

    return create_app(reader=None, settings=settings, lifespan=lifespan)
