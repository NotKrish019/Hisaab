"""Firebase Authentication on the server: who is calling the scanning and voice APIs.

The browser signs in with Firebase (Google account) and sends its
ID token as "Authorization: Bearer <token>". We check the token ourselves:
Google's RS256 signature (public certificates, cached for as long as Google
says), our project as the audience, the issuer, expiry and a user id. No
service account or private key is needed for this.
"""

from __future__ import annotations

import json
import re
import threading
import time
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass

from google.auth import exceptions as google_exceptions
from google.auth import jwt

CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"
_MAX_AGE = re.compile(r"max-age=(\d+)")
_BEARER = re.compile(r"^Bearer\s+([A-Za-z0-9._-]{20,4096})$")


class AuthError(Exception):
    """The request is not from a signed-in user of this app."""


@dataclass(frozen=True)
class User:
    """A signed-in Firebase user."""

    uid: str
    provider: str  # "google.com"


def _download_certs() -> tuple[dict[str, str], float]:
    with urllib.request.urlopen(CERTS_URL, timeout=10) as response:
        certs = json.loads(response.read())
        match = _MAX_AGE.search(response.headers.get("Cache-Control", ""))
    return certs, float(match.group(1)) if match else 3600.0


class FirebaseTokenVerifier:
    """Verifies Firebase ID tokens for one project."""

    def __init__(
        self,
        project_id: str,
        fetch_certs: Callable[[], tuple[dict[str, str], float]] = _download_certs,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.project_id = project_id
        self._fetch = fetch_certs
        self._clock = clock
        self._certs: dict[str, str] = {}
        self._expires = 0.0
        self._lock = threading.Lock()

    def _current_certs(self) -> dict[str, str]:
        with self._lock:
            if self._clock() >= self._expires:
                self._certs, max_age = self._fetch()
                self._expires = self._clock() + max_age
            return self._certs

    def verify(self, authorization: str | None) -> User:
        """Checks an "Authorization: Bearer <id token>" header and returns its user; raises AuthError."""
        match = _BEARER.match((authorization or "").strip())
        if not match:
            raise AuthError("Please sign in again.")
        try:
            claims = jwt.decode(match.group(1), certs=self._current_certs(), audience=self.project_id)
        except (ValueError, google_exceptions.GoogleAuthError) as error:
            raise AuthError("Your sign-in has expired. Please sign in again.") from error
        except OSError as error:  # certificates could not be downloaded
            raise AuthError("Could not check your sign-in. Please try again.") from error
        uid = claims.get("sub")
        if (
            claims.get("iss") != f"https://securetoken.google.com/{self.project_id}"
            or not isinstance(uid, str)
            or not uid
        ):
            raise AuthError("Please sign in again.")
        if claims.get("auth_time", 0) > self._clock() + 300:
            raise AuthError("Please sign in again.")
        provider = (claims.get("firebase") or {}).get("sign_in_provider", "")
        return User(uid=uid[:128], provider=str(provider))
