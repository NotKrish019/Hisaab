"""HTTP hardening: upload validation, rate limiting and security headers."""

from __future__ import annotations

import base64
import binascii
import re
import time
from collections import deque
from dataclasses import dataclass

# Firebase Google sign-in needs Google's SDK (gstatic) and the sign-in helper frame
# (apis.google.com, <project>.firebaseapp.com). Firestore and Auth talk to
# *.googleapis.com. Nothing else is allowed.
_GOOGLE_SCRIPTS = "https://www.gstatic.com https://apis.google.com"
_GOOGLE_FRAMES = "https://*.firebaseapp.com https://apis.google.com"
CONTENT_SECURITY_POLICY = "; ".join(
    (
        "default-src 'self'",
        f"script-src 'self' {_GOOGLE_SCRIPTS}",
        "style-src 'self'",
        "img-src 'self' data: blob: https://*.googleusercontent.com https://www.gstatic.com",
        "media-src 'self' blob:",
        # gstatic here too: the service worker fetches (and caches) the Firebase SDK,
        # and a worker's fetches are checked against connect-src, not script-src.
        "connect-src 'self' https://*.googleapis.com https://apis.google.com https://www.gstatic.com",
        f"frame-src {_GOOGLE_FRAMES}",
        "manifest-src 'self'",
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    )
)

SECURITY_HEADERS = {
    "Content-Security-Policy": CONTENT_SECURITY_POLICY,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    # "allow-popups" so the Google sign-in popup can report back to the app.
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(self), microphone=(self), geolocation=()",
}
HSTS = "max-age=31536000; includeSubDomains"

# File signatures ("magic bytes"): the declared type must match the real bytes.
_SIGNATURES = {
    "image/jpeg": lambda b: b[:3] == b"\xff\xd8\xff",
    "image/png": lambda b: b[:4] == b"\x89PNG",
    "image/webp": lambda b: b[:4] == b"RIFF" and b[8:12] == b"WEBP",
}
_BASE64 = re.compile(r"^[A-Za-z0-9+/]+={0,2}$")


class UploadError(ValueError):
    """A rejected request, with the HTTP status to answer it with."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


def validate_image_bytes(image: bytes, mime_type: object, max_bytes: int) -> bytes:
    """Checks magic bytes and size on already-decoded or raw binary image uploads."""
    if not isinstance(mime_type, str) or mime_type not in _SIGNATURES:
        raise UploadError(400, "Only JPEG, PNG or WebP images are accepted.")
    if not image:
        raise UploadError(400, "No image was received.")
    if len(image) > max_bytes:
        raise UploadError(413, "The image is too large. Please use a photo under 5 MB.")
    if len(image) < 12 or not _SIGNATURES[mime_type](image):
        raise UploadError(400, "The file does not look like a real image.")
    return image


def validate_image_payload(payload: object, max_bytes: int) -> bytes:
    """Checks {imageBase64, mimeType} and returns the decoded image bytes."""
    if not isinstance(payload, dict):
        raise UploadError(400, "The request body must be a JSON object.")
    mime_type = payload.get("mimeType")
    data = payload.get("imageBase64")
    if not isinstance(mime_type, str) or mime_type not in _SIGNATURES:
        raise UploadError(400, "Only JPEG, PNG or WebP images are accepted.")
    if not isinstance(data, str) or not data:
        raise UploadError(400, "No image was received.")
    if len(data) % 4 or not _BASE64.match(data):
        raise UploadError(400, "The image data is not valid base64.")
    try:
        image = base64.b64decode(data, validate=True)
    except (binascii.Error, ValueError) as error:
        raise UploadError(400, "The image data is not valid base64.") from error
    return validate_image_bytes(image, mime_type, max_bytes)


@dataclass
class RateLimiter:
    """Sliding-window limit per client, kept in memory (one instance per container)."""

    limit: int
    window_seconds: float = 60.0
    max_clients: int = 10_000

    def __post_init__(self) -> None:
        self._hits: dict[str, deque[float]] = {}

    def allow(self, client: str, now: float | None = None) -> bool:
        """Records a request from `client`; False once it is over the window's limit."""
        now = time.monotonic() if now is None else now
        cutoff = now - self.window_seconds
        if len(self._hits) > self.max_clients:
            # Drop idle clients so memory stays bounded.
            self._hits = {key: hits for key, hits in self._hits.items() if hits and hits[-1] > cutoff}
        hits = self._hits.setdefault(client, deque())
        while hits and hits[0] <= cutoff:
            hits.popleft()
        if len(hits) >= self.limit:
            return False
        hits.append(now)
        return True


def client_id(headers: dict[str, str], peer: str | None, trust_proxy: bool) -> str:
    """The caller's IP. Google's front end appends the real client IP last."""
    forwarded = headers.get("x-forwarded-for", "")
    if trust_proxy and forwarded:
        return forwarded.split(",")[-1].strip()
    return peer or "unknown"
