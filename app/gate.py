"""Who may use the AI endpoints, and how often: sign-in check plus per-caller and shared rate limits."""

from __future__ import annotations

import logging

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from app.auth import AuthError, FirebaseTokenVerifier
from app.http_io import error_response
from app.security import RateLimiter, client_id
from app.settings import Settings

logger = logging.getLogger("hisaab")


class AccessGate:
    """Shared front door for the three AI endpoints (scan, transcribe, speak)."""

    def __init__(self, settings: Settings, verifier: FirebaseTokenVerifier | None) -> None:
        self.settings = settings
        self.verifier = verifier
        # One shared budget for every caller: bounds total model work even if many addresses are used.
        self._shared = RateLimiter(limit=settings.global_ai_requests_per_minute or 1)
        if verifier is None and settings.production and not settings.allow_anonymous:
            logger.warning(
                "Production mode without Firebase config: AI endpoints require ALLOW_ANONYMOUS=true or Firebase."
            )

    def _caller(self, request: Request) -> str:
        peer = request.client.host if request.client else None
        return client_id(dict(request.headers), peer, self.settings.trust_proxy)

    async def identify(self, request: Request) -> str | None:
        """The rate-limit key: the user's id when signed in, else the caller's address.
        None means "not allowed": sign-in is set up and the token is missing or bad."""
        if self.verifier is None:
            if self.settings.production and not self.settings.allow_anonymous:
                return None
            return self._caller(request)
        try:
            user = await run_in_threadpool(self.verifier.verify, request.headers.get("authorization"))
        except AuthError:
            return None
        return f"user:{user.uid}"

    async def admit(
        self,
        request: Request,
        service: object | None,
        limiter: RateLimiter,
        *,
        unavailable: str,
        sign_in: str,
        too_many: str,
    ) -> JSONResponse | None:
        """The error response to send, or None when the request may go ahead:
        service loaded, caller signed in, within the per-caller and shared limits."""
        if service is None:
            return error_response(503, unavailable)
        who = await self.identify(request)
        if who is None:
            return error_response(401, sign_in)
        if not limiter.allow(who):
            return error_response(429, too_many)
        if self.settings.global_ai_requests_per_minute and not self._shared.allow("all"):
            return error_response(429, "The service is busy right now. Please try again in a moment.")
        return None
