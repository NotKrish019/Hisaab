"""Hisaab web server: serves the app and reads bill photos with our own OCR pipeline.

Run locally:   uvicorn --factory app.main:create_production_app --port 8080
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from collections.abc import Sequence
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Protocol

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from app.auth import AuthError, FirebaseTokenVerifier
from app.pipeline import ImageDecodeError
from app.profiles import SupplierProfile, clean_profiles
from app.security import HSTS, SECURITY_HEADERS, RateLimiter, UploadError, client_id, validate_image_payload
from app.settings import Settings
from app.voice import AudioDecodeError, VoiceRequest, validate_voice_payload

PUBLIC_DIR = Path(__file__).resolve().parent.parent / "public"
NO_CACHE_PATHS = {"/", "/index.html", "/sw.js"}
logger = logging.getLogger("hisaab")


class BillReaderLike(Protocol):
    def read(self, data: bytes, profiles: Sequence[SupplierProfile] = ()) -> dict: ...


class VoiceLike(Protocol):
    def transcribe(self, request: VoiceRequest) -> dict: ...


def _error(status: int, message: str) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


async def _read_body(request: Request, limit: int) -> bytes:
    """Reads the body but stops as soon as it exceeds the limit."""
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise UploadError(413, "The image is too large. Please use a photo under 5 MB.")
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise UploadError(413, "The image is too large. Please use a photo under 5 MB.")
        chunks.append(chunk)
    return b"".join(chunks)


async def _read_json(request: Request, limit: int) -> object:
    body = await _read_body(request, limit)
    try:
        return json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise UploadError(400, "The request body is not valid JSON.") from error


def create_app(
    reader: BillReaderLike | None,
    settings: Settings | None = None,
    lifespan=None,
    voice: VoiceLike | None = None,
    verifier: FirebaseTokenVerifier | None = None,
) -> FastAPI:
    """Builds the app. Reader and voice are injected so tests run without loading models."""
    settings = settings or Settings()
    app = FastAPI(title="Hisaab", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.reader = reader
    app.state.voice = voice
    limiter = RateLimiter(limit=settings.scans_per_minute)
    voice_limiter = RateLimiter(limit=settings.voice_requests_per_minute)
    scan_slots = asyncio.Semaphore(settings.max_concurrent_scans)
    voice_slots = asyncio.Semaphore(2)

    auth_config = settings.firebase_web_config
    if verifier is None and auth_config:
        verifier = FirebaseTokenVerifier(auth_config["projectId"])

    def caller(request: Request) -> str:
        peer = request.client.host if request.client else None
        return client_id(dict(request.headers), peer, settings.trust_proxy)

    async def signed_in(request: Request) -> str | None:
        """With sign-in set up, only signed-in users may use the models. Returns the
        rate-limit key: the user's id when signed in, else the caller's address."""
        if verifier is None:
            return caller(request)
        try:
            user = await run_in_threadpool(verifier.verify, request.headers.get("authorization"))
        except AuthError:
            return None
        return f"user:{user.uid}"

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        try:
            response = await call_next(request)
        except Exception:  # never leak a stack trace to the client
            logger.exception("Unhandled error on %s", request.url.path)
            response = _error(500, "Something went wrong. Please try again.")
        response.headers.update(SECURITY_HEADERS)
        if settings.production:
            response.headers["Strict-Transport-Security"] = HSTS
        if request.url.path in NO_CACHE_PATHS:
            response.headers["Cache-Control"] = "no-cache"
        elif not request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "public, max-age=3600" if settings.production else "no-cache"
        return response

    @app.get("/.well-known/assetlinks.json")
    async def asset_links() -> JSONResponse:
        return JSONResponse(settings.asset_links)

    @app.get("/healthz")
    async def health() -> dict:
        return {"status": "ok"}

    @app.get("/api/status")
    async def status() -> dict:
        return {
            "aiEnabled": app.state.reader is not None,
            "voiceEnabled": app.state.voice is not None,
            "engine": "PP-OCRv6 + Hisaab bill parser + Whisper (all self-hosted)",
            # Firebase web config: the app shows its sign-in screen only when this is set.
            "auth": auth_config,
        }

    @app.post("/api/bills/extract")
    async def extract(request: Request) -> JSONResponse:
        if app.state.reader is None:
            return _error(503, "Bill scanning is not available right now. Please enter the bill manually.")
        who = await signed_in(request)
        if who is None:
            return _error(401, "Please sign in again to scan bills.")
        if not limiter.allow(who):
            return _error(429, "Too many bills scanned in a minute. Please wait and try again.")
        try:
            payload = await _read_json(request, settings.max_body_bytes)
            image = validate_image_payload(payload, settings.max_image_bytes)
            # Bill layouts this shop taught Hisaab (see app/profiles.py); validated, never stored.
            profiles = clean_profiles(payload.get("supplierProfiles") if isinstance(payload, dict) else None)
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
        if app.state.voice is None:
            return _error(503, "Voice entry is not available right now. Please type instead.")
        who = await signed_in(request)
        if who is None:
            return _error(401, "Please sign in again to use voice.")
        if not voice_limiter.allow(who):
            return _error(429, "Too many voice requests. Please wait a moment.")
        try:
            # base64 grows data by a third; allow for that plus the JSON wrapper.
            payload = await _read_json(request, settings.max_voice_bytes * 4 // 3 + 16_384)
            voice_request = validate_voice_payload(payload, settings.max_voice_bytes)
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

    @app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    async def api_not_found(path: str) -> JSONResponse:
        return _error(404, "Not found.")

    app.mount("/", StaticFiles(directory=PUBLIC_DIR, html=True), name="static")
    return app


def create_production_app() -> FastAPI:
    """Entry point for uvicorn: loads the OCR and speech models once at startup."""
    from app.ocr import RapidOcrEngine
    from app.pipeline import BillReader
    from app.voice import load_whisper

    logging.basicConfig(level=logging.INFO)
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
        yield

    return create_app(reader=None, settings=settings, lifespan=lifespan)
