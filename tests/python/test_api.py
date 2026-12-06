import base64

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.pipeline import ImageDecodeError
from app.security import RateLimiter, client_id
from app.settings import Settings

JPEG = base64.b64encode(b"\xff\xd8\xff\xe0" + b"\x00" * 20).decode()
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 20).decode()
WEBP = base64.b64encode(b"RIFF\x00\x00\x00\x00WEBP" + b"\x00" * 8).decode()


class FakeReader:
    def __init__(self, error: Exception | None = None):
        self.error = error
        self.received: list[bytes] = []

    def read(self, data: bytes, profiles=()) -> dict:
        self.received.append(data)
        if self.error:
            raise self.error
        return {"supplierName": "Glamour Cosmetics", "total": 1768.0}


def client_for(reader=None, **settings) -> TestClient:
    return TestClient(create_app(reader, Settings(**settings)))


@pytest.fixture
def client():
    return client_for(FakeReader())


def scan(client, body):
    return client.post("/api/bills/extract", json=body)


def test_health_and_status(client):
    assert client.get("/healthz").json() == {"status": "ok"}
    assert client.get("/api/status").json()["aiEnabled"] is True


def test_serves_the_app_with_security_headers(client):
    for path in ("/", "/login"):
        response = client.get(path)
        assert response.status_code == 200
        assert "<title>Hisaab" in response.text
        assert "default-src 'self'" in response.headers["content-security-policy"]
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["cache-control"] == "no-cache"
        assert "strict-transport-security" not in response.headers


def test_production_adds_hsts_and_caches_assets():
    client = client_for(FakeReader(), production=True)
    assert "max-age" in client.get("/").headers["strict-transport-security"]
    assert client.get("/styles.css").headers["cache-control"] == "public, max-age=3600"


@pytest.mark.parametrize(("data", "mime"), [(JPEG, "image/jpeg"), (PNG, "image/png"), (WEBP, "image/webp")])
def test_scans_valid_images(data, mime):
    reader = FakeReader()
    response = scan(client_for(reader), {"imageBase64": data, "mimeType": mime})
    assert response.status_code == 200
    assert response.json() == {"bill": {"supplierName": "Glamour Cosmetics", "total": 1768.0}}
    assert reader.received == [base64.b64decode(data)]


@pytest.mark.parametrize(
    "body",
    [
        {"imageBase64": JPEG, "mimeType": "application/pdf"},
        {"mimeType": "image/jpeg"},
        {"imageBase64": "@@@@", "mimeType": "image/jpeg"},
        {"imageBase64": "abc", "mimeType": "image/jpeg"},
        {"imageBase64": PNG, "mimeType": "image/jpeg"},  # declared type does not match the bytes
        ["not", "an", "object"],
    ],
)
def test_rejects_bad_uploads(client, body):
    response = scan(client, body)
    assert response.status_code == 400
    assert isinstance(response.json()["error"], str)


def test_rejects_invalid_json(client):
    response = client.post("/api/bills/extract", content=b"{broken", headers={"content-type": "application/json"})
    assert response.status_code == 400


def test_rejects_oversized_uploads(client):
    response = scan(client, {"imageBase64": "A" * (8 * 1024 * 1024), "mimeType": "image/jpeg"})
    assert response.status_code == 413


def test_rejects_large_decoded_images():
    big = base64.b64encode(b"\xff\xd8\xff" + b"\x00" * 3000).decode()
    response = scan(client_for(FakeReader(), max_image_bytes=1000), {"imageBase64": big, "mimeType": "image/jpeg"})
    assert response.status_code == 413


def test_undecodable_image_is_a_400():
    response = scan(client_for(FakeReader(ImageDecodeError("bad"))), {"imageBase64": JPEG, "mimeType": "image/jpeg"})
    assert response.status_code == 400


def test_reader_failure_is_a_friendly_502_without_internals():
    response = scan(
        client_for(FakeReader(RuntimeError("secret stack detail"))), {"imageBase64": JPEG, "mimeType": "image/jpeg"}
    )
    assert response.status_code == 502
    assert "secret" not in response.text


def test_without_a_reader_scanning_is_unavailable():
    client = client_for(None)
    assert client.get("/api/status").json()["aiEnabled"] is False
    assert scan(client, {"imageBase64": JPEG, "mimeType": "image/jpeg"}).status_code == 503


def test_unknown_api_routes_are_json_404(client):
    response = client.get("/api/nope")
    assert response.status_code == 404
    assert response.json() == {"error": "Not found."}


def test_rate_limit_per_client():
    client = client_for(FakeReader(), scans_per_minute=3)
    statuses = [scan(client, {"imageBase64": JPEG, "mimeType": "image/jpeg"}).status_code for _ in range(4)]
    assert statuses == [200, 200, 200, 429]


def test_rate_limiter_window_slides():
    limiter = RateLimiter(limit=2, window_seconds=60)
    assert limiter.allow("a", now=0) and limiter.allow("a", now=1)
    assert not limiter.allow("a", now=2)
    assert limiter.allow("b", now=2)
    assert limiter.allow("a", now=61)


def test_rate_limiter_memory_is_bounded():
    limiter = RateLimiter(limit=1, window_seconds=10, max_clients=5)
    for i in range(20):
        limiter.allow(f"client-{i}", now=i * 100)
    assert len(limiter._hits) <= 6


def test_client_id_uses_the_proxy_appended_address():
    headers = {"x-forwarded-for": "6.6.6.6, 203.0.113.9"}
    assert client_id(headers, "10.0.0.1", trust_proxy=True) == "203.0.113.9"
    assert client_id(headers, "10.0.0.1", trust_proxy=False) == "10.0.0.1"
    assert client_id({}, None, trust_proxy=True) == "unknown"


def test_settings_from_env():
    settings = Settings.from_env({"APP_ENV": "production", "SCANS_PER_MINUTE": "30", "OCR_THREADS": "nope"})
    assert settings.production and settings.scans_per_minute == 30 and settings.ocr_threads == 0
    assert Settings.from_env({"SCANS_PER_MINUTE": "-5"}).scans_per_minute == 12


def test_scans_binary_image_with_profiles_and_gzip():
    import json

    class ProfilesReader(FakeReader):
        def read(self, data: bytes, profiles=()) -> dict:
            self.received.append(data)
            self.profiles = list(profiles)
            return {"supplierName": "Glamour Cosmetics", "total": 1768.0, "notes": "x" * 700}

    reader = ProfilesReader()
    client = client_for(reader)
    raw = base64.b64decode(JPEG)
    profiles_b64 = base64.b64encode(
        json.dumps([{"name": "Glamour Cosmetics", "columns": {"qty": "qty", "rate": "rate"}}]).encode()
    ).decode()
    response = client.post(
        "/api/bills/extract",
        content=raw,
        headers={
            "content-type": "image/jpeg",
            "x-hisaab-profiles": profiles_b64,
            "accept-encoding": "gzip",
        },
    )
    assert response.status_code == 200
    assert response.headers.get("content-encoding") == "gzip"
    assert reader.received == [raw]
    assert len(reader.profiles) == 1 and reader.profiles[0].name == "Glamour Cosmetics"

    bad = client.post("/api/bills/extract", content=base64.b64decode(PNG), headers={"content-type": "image/jpeg"})
    assert bad.status_code == 400


def test_cors_origins_and_cross_origin_headers():
    settings = Settings.from_env(
        {"CORS_ORIGINS": " https://hisaab.vercel.app/ , javascript:alert(1) , http://localhost:3000 "}
    )
    assert settings.cors_origins == ("https://hisaab.vercel.app", "http://localhost:3000")

    client = TestClient(create_app(FakeReader(), settings))
    preflight = client.options(
        "/api/bills/extract",
        headers={"origin": "https://hisaab.vercel.app", "access-control-request-method": "POST"},
    )
    assert preflight.status_code == 200
    assert preflight.headers["access-control-allow-origin"] == "https://hisaab.vercel.app"

    allowed = client.get("/api/status", headers={"origin": "https://hisaab.vercel.app"})
    assert allowed.status_code == 200
    assert allowed.headers["access-control-allow-origin"] == "https://hisaab.vercel.app"
    assert allowed.headers["cross-origin-resource-policy"] == "cross-origin"

    denied = client.get("/api/status", headers={"origin": "https://evil.example.com"})
    assert "access-control-allow-origin" not in denied.headers


def test_rate_limited_replies_say_when_to_retry():
    client = client_for(FakeReader(), scans_per_minute=1)
    body = {"imageBase64": JPEG, "mimeType": "image/jpeg"}
    scan(client, body)
    limited = scan(client, body)
    assert limited.status_code == 429
    assert limited.headers["Retry-After"] == "30"


def test_global_cap_limits_all_callers_together():
    client = client_for(FakeReader(), global_ai_requests_per_minute=2)
    body = {"imageBase64": JPEG, "mimeType": "image/jpeg"}
    statuses = []
    for address in ("1.1.1.1", "2.2.2.2", "3.3.3.3"):
        # Different callers each stay under their own limit; only the shared budget runs out.
        statuses.append(client.post("/api/bills/extract", json=body, headers={"x-forwarded-for": address}).status_code)
    assert statuses == [200, 200, 429]
    assert "busy" in client.post("/api/bills/extract", json=body).json()["error"]


def test_global_cap_can_be_switched_off():
    client = client_for(FakeReader(), global_ai_requests_per_minute=0)
    body = {"imageBase64": JPEG, "mimeType": "image/jpeg"}
    assert all(scan(client, body).status_code == 200 for _ in range(5))
