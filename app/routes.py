"""The AI endpoints: bill scanning, voice transcription and speech playback."""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool

from app.gate import AccessGate
from app.http_io import decode_header_json, error_response, media_type, read_body, read_json
from app.pipeline import ImageDecodeError
from app.profiles import SupplierProfile, clean_profiles
from app.security import RateLimiter, UploadError, validate_image_bytes, validate_image_payload
from app.settings import Settings
from app.tts import validate_tts_payload
from app.voice import AudioDecodeError, VoiceRequest, validate_voice_bytes, validate_voice_payload

logger = logging.getLogger("hisaab")

IMAGE_TOO_LARGE = "The image is too large. Please use a photo under 5 MB."
RECORDING_TOO_LARGE = "The recording is too large. Please keep it under 30 seconds."
PARALLEL_VOICE_JOBS = 2
PARALLEL_SPEECH_JOBS = 2
MAX_SPEECH_REQUEST_BYTES = 4096


def bills_router(settings: Settings, gate: AccessGate) -> APIRouter:
    """POST /api/extract-bill: reads a bill photo (signed-in, rate-limited, one scan at a time)."""
    router = APIRouter()
    limiter = RateLimiter(limit=settings.scans_per_minute)
    slots = asyncio.Semaphore(settings.max_concurrent_scans)  # OCR is CPU-heavy

    async def read_upload(request: Request) -> tuple[bytes, tuple[SupplierProfile, ...]]:
        """The validated image and the bill layouts this shop taught Hisaab (validated, never stored)."""
        content_type = media_type(request)
        if content_type == "application/json" or not content_type:
            payload = await read_json(request, settings.max_body_bytes, IMAGE_TOO_LARGE)
            image = validate_image_payload(payload, settings.max_image_bytes)
            return image, clean_profiles(payload.get("supplierProfiles") if isinstance(payload, dict) else None)
        raw = await read_body(request, settings.max_image_bytes, IMAGE_TOO_LARGE)
        image = validate_image_bytes(raw, content_type, settings.max_image_bytes)
        return image, clean_profiles(decode_header_json(request.headers.get("x-hisaab-profiles")))

    @router.post("/api/bills/extract")
    async def extract(request: Request) -> JSONResponse:
        refused = await gate.admit(
            request,
            request.app.state.reader,
            limiter,
            unavailable="Bill scanning is not available right now. Please enter the bill manually.",
            sign_in="Please sign in again to scan bills.",
            too_many="Too many bills scanned in a minute. Please wait and try again.",
        )
        if refused:
            return refused
        try:
            image, profiles = await read_upload(request)
        except UploadError as error:
            return error_response(error.status, error.message)
        try:
            async with slots:
                bill = await run_in_threadpool(request.app.state.reader.read, image, profiles)
        except ImageDecodeError:
            return error_response(400, "The file could not be opened as an image.")
        except Exception:
            logger.exception("Bill reading failed")
            return error_response(502, "Could not read this bill. Try a clearer photo, or enter it manually.")
        return JSONResponse({"bill": bill})

    return router


def voice_router(settings: Settings, gate: AccessGate) -> APIRouter:
    """POST /api/transcribe: speech-to-text for the voice assistant."""
    router = APIRouter()
    limiter = RateLimiter(limit=settings.voice_requests_per_minute)
    slots = asyncio.Semaphore(PARALLEL_VOICE_JOBS)

    async def read_recording(request: Request) -> VoiceRequest:
        content_type = request.headers.get("content-type", "")
        kind = media_type(request)
        if kind == "application/json" or not kind:
            # base64 grows data by a third; allow for that plus the JSON wrapper.
            payload = await read_json(request, settings.max_voice_bytes * 4 // 3 + 16_384, RECORDING_TOO_LARGE)
            return validate_voice_payload(payload, settings.max_voice_bytes)
        raw = await read_body(request, settings.max_voice_bytes, RECORDING_TOO_LARGE)
        hints = decode_header_json(request.headers.get("x-hisaab-hints"))
        quality = request.headers.get("x-hisaab-quality", "accurate")
        return validate_voice_bytes(raw, content_type, hints, quality, settings.max_voice_bytes)

    @router.post("/api/voice/transcribe")
    async def transcribe(request: Request) -> JSONResponse:
        refused = await gate.admit(
            request,
            request.app.state.voice,
            limiter,
            unavailable="Voice entry is not available right now. Please type instead.",
            sign_in="Please sign in again to use voice.",
            too_many="Too many voice requests. Please wait a moment.",
        )
        if refused:
            return refused
        try:
            voice_request = await read_recording(request)
            async with slots:
                result = await run_in_threadpool(request.app.state.voice.transcribe, voice_request)
        except UploadError as error:
            return error_response(error.status, error.message)
        except AudioDecodeError:
            return error_response(400, "The recording could not be read. Please try again.")
        except Exception:
            logger.exception("Transcription failed")
            return error_response(502, "Could not understand the recording. Please try again or type it.")
        return JSONResponse(result)

    return router


def speech_router(settings: Settings, gate: AccessGate) -> APIRouter:
    """POST /api/speak: text-to-speech for assistant replies."""
    router = APIRouter()
    limiter = RateLimiter(limit=settings.tts_requests_per_minute)
    slots = asyncio.Semaphore(PARALLEL_SPEECH_JOBS)

    @router.post("/api/voice/speak")
    async def speak(request: Request) -> Response:
        refused = await gate.admit(
            request,
            request.app.state.tts,
            limiter,
            unavailable="Voice playback is not available right now.",
            sign_in="Please sign in again to hear replies.",
            too_many="Too many voice playback requests. Please wait a moment.",
        )
        if refused:
            return refused
        try:
            payload = await read_json(request, MAX_SPEECH_REQUEST_BYTES, "The text is too long.")
            tts_request = validate_tts_payload(payload)
            async with slots:
                wav = await run_in_threadpool(request.app.state.tts.synthesize, tts_request)
        except UploadError as error:
            return error_response(error.status, error.message)
        except Exception:
            logger.exception("Speech synthesis failed")
            return error_response(502, "Could not generate speech right now.")
        return Response(content=wav, media_type="audio/wav", headers={"Cache-Control": "no-store"})

    return router
