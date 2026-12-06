"""Attack-style tests: each one tries something a hostile caller would, and checks it is refused safely."""

from __future__ import annotations

import base64

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import Settings

JPEG = base64.b64encode(b"\xff\xd8\xff\xe0" + b"\x00" * 20).decode()


class ExplodingReader:
    def read(self, data, profiles=()):
        raise RuntimeError("secret internal detail: /srv/app/models/key.bin")


def make_client(reader=None, **settings) -> TestClient:
    return TestClient(create_app(reader, Settings(**settings)), raise_server_exceptions=False)


@pytest.mark.parametrize("path", ["/../app/main.py", "/..%2fapp%2fmain.py", "/%2e%2e/app/main.py", "/.env"])
def test_static_files_cannot_escape_the_public_folder(path):
    response = make_client().get(path)
    assert "create_app" not in response.text
    assert "FIREBASE" not in response.text


def test_other_websites_get_no_cors_permission():
    client = make_client(cors_origins=("https://hisaab.example",))
    allowed = client.options(
        "/api/bills/extract",
        headers={"Origin": "https://hisaab.example", "Access-Control-Request-Method": "POST"},
    )
    assert allowed.headers.get("access-control-allow-origin") == "https://hisaab.example"
    blocked = client.options(
        "/api/bills/extract",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert "access-control-allow-origin" not in blocked.headers


def test_internal_errors_never_reach_the_caller():
    client = make_client(ExplodingReader())
    response = client.post("/api/bills/extract", json={"imageBase64": JPEG, "mimeType": "image/jpeg"})
    assert response.status_code == 502
    assert "secret" not in response.text and "/srv/" not in response.text


@pytest.mark.parametrize(
    ("mime", "payload"),
    [
        ("image/jpeg", base64.b64encode(b"<?php system($_GET['c']); ?>" + b"\x00" * 16).decode()),
        ("image/svg+xml", base64.b64encode(b"<svg onload=alert(1)>" + b"\x00" * 16).decode()),
        ("text/html", base64.b64encode(b"<script>alert(1)</script>").decode()),
    ],
)
def test_files_pretending_to_be_images_are_refused(mime, payload):
    response = make_client(FakeOk()).post("/api/bills/extract", json={"imageBase64": payload, "mimeType": mime})
    assert response.status_code == 400


class FakeOk:
    def read(self, data, profiles=()):
        return {"total": 1.0}


def test_non_object_and_broken_json_bodies_are_refused():
    client = make_client(FakeOk())
    assert (
        client.post("/api/bills/extract", content=b"[1,2,3]", headers={"content-type": "application/json"}).status_code
        == 400
    )
    assert (
        client.post(
            "/api/bills/extract", content=b"{not json", headers={"content-type": "application/json"}
        ).status_code
        == 400
    )


def test_oversized_upload_is_refused_before_it_is_read():
    client = make_client(FakeOk(), max_body_bytes=1000)
    response = client.post("/api/bills/extract", content=b"x" * 5000, headers={"content-type": "application/json"})
    assert response.status_code == 413


def test_every_page_carries_clickjacking_and_sniffing_protection():
    response = make_client().get("/")
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert "frame-ancestors 'none'" in response.headers["content-security-policy"]
    assert "unsafe-inline" not in response.headers["content-security-policy"]
    assert "unsafe-eval" not in response.headers["content-security-policy"]


def test_signed_in_mode_rejects_requests_without_a_token():
    settings = {
        "firebase_api_key": "key",
        "firebase_project_id": "demo-project",
        "firebase_app_id": "app",
        "production": True,
    }
    client = make_client(FakeOk(), **settings)
    response = client.post(
        "/api/bills/extract",
        json={"imageBase64": JPEG, "mimeType": "image/jpeg"},
        headers={"Authorization": "Bearer forged.token.value"},
    )
    assert response.status_code == 401


def test_production_without_sign_in_or_opt_in_refuses_ai_calls():
    client = make_client(FakeOk(), production=True, allow_anonymous=False)
    response = client.post("/api/bills/extract", json={"imageBase64": JPEG, "mimeType": "image/jpeg"})
    assert response.status_code == 401


def test_vercel_config_sends_the_same_browser_protections_as_the_server():
    """vercel.json protects the static app, so its headers must match what the API itself sends."""
    import json
    from pathlib import Path

    from app.security import CONTENT_SECURITY_POLICY

    vercel = json.loads((Path(__file__).resolve().parents[2] / "vercel.json").read_text(encoding="utf-8"))
    headers = {h["key"]: h["value"] for h in vercel["headers"][0]["headers"]}
    assert headers["Content-Security-Policy"] == CONTENT_SECURITY_POLICY
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert headers["X-Frame-Options"] == "DENY"
    assert vercel["functions"]["index.py"]["maxDuration"] <= 300


def test_static_files_are_left_to_the_cdn_on_vercel():
    assert Settings.from_env({"VERCEL": "1"}).serve_static is False
    assert Settings.from_env({"VERCEL": "1", "SERVE_STATIC": "true"}).serve_static is True
    assert Settings.from_env({}).serve_static is True
    api_only = TestClient(create_app(None, Settings(serve_static=False)))
    assert api_only.get("/healthz").json() == {"status": "ok"}
    assert api_only.get("/").status_code == 404
    assert api_only.get("/api/status").status_code == 200


def test_pyproject_and_requirements_list_the_same_dependencies():
    """Vercel installs from pyproject.toml and Docker from requirements.txt; a mismatch breaks one deploy."""
    import tomllib
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    declared = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf-8"))["project"]["dependencies"]
    lines = (root / "requirements.txt").read_text(encoding="utf-8").splitlines()
    pinned = [line.split("#")[0].strip() for line in lines if line.split("#")[0].strip()]
    assert declared == pinned


def test_vercelignore_keeps_files_the_server_reads_at_runtime():
    """The parser loads its rules from knowledge/*.md; ignoring *.md everywhere broke it on Vercel."""
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    patterns = (root / ".vercelignore").read_text(encoding="utf-8").split()
    assert "*.md" not in patterns and "knowledge" not in patterns
    assert list((root / "knowledge").rglob("*.md"))
