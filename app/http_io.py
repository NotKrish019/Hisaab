"""Small HTTP helpers shared by the API routes: error responses and bounded body reading."""

from __future__ import annotations

import base64
import binascii
import json

from fastapi import Request
from fastapi.responses import JSONResponse

from app.security import UploadError

RETRY_AFTER_SECONDS = "30"
MAX_HEADER_JSON_CHARS = 32_768


def error_response(status: int, message: str) -> JSONResponse:
    """A JSON error. A 429 also says when to try again."""
    response = JSONResponse({"error": message}, status_code=status)
    if status == 429:
        response.headers["Retry-After"] = RETRY_AFTER_SECONDS
    return response


async def read_body(request: Request, limit: int, too_large_message: str = "The upload is too large.") -> bytes:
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


async def read_json(request: Request, limit: int, too_large_message: str = "The upload is too large.") -> object:
    """Reads a size-limited JSON body; raises UploadError (413 too large, 400 not JSON)."""
    body = await read_body(request, limit, too_large_message)
    try:
        return json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError) as error:
        raise UploadError(400, "The request body is not valid JSON.") from error


def decode_header_json(raw: str | None) -> object:
    """Decodes an optional UTF-8 base64 JSON metadata header sent alongside binary uploads."""
    if not raw or len(raw) > MAX_HEADER_JSON_CHARS:
        return None
    try:
        return json.loads(base64.b64decode(raw, validate=True).decode("utf-8"))
    except (binascii.Error, UnicodeDecodeError, json.JSONDecodeError):
        return None


def media_type(request: Request) -> str:
    """The request's content type without parameters, lower-cased ("" when absent)."""
    return request.headers.get("content-type", "").split(";")[0].strip().lower()
