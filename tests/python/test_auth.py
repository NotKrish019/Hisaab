"""Firebase ID token checks, with tokens signed by a throwaway key (no network)."""

import datetime as dt
import os
import time

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from fastapi.testclient import TestClient
from google.auth import crypt, jwt

from app.auth import AuthError, FirebaseTokenVerifier
from app.main import create_app
from app.settings import Settings

PROJECT = "hisaab-test"
KID = "test-key"


def _key_and_cert():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "securetoken")])
    now = dt.datetime.now(dt.UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(1)
        .not_valid_before(now - dt.timedelta(days=1))
        .not_valid_after(now + dt.timedelta(days=1))
        .sign(key, hashes.SHA256())
    )
    pem_key = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ).decode()
    return pem_key, cert.public_bytes(serialization.Encoding.PEM).decode()


PEM_KEY, PEM_CERT = _key_and_cert()


def token(**overrides) -> str:
    now = int(time.time())
    claims = {
        "iss": f"https://securetoken.google.com/{PROJECT}",
        "aud": PROJECT,
        "sub": "user-123",
        "iat": now - 10,
        "exp": now + 3600,
        "auth_time": now - 10,
        "firebase": {"sign_in_provider": "google.com"},
    } | overrides
    signer = crypt.RSASigner.from_string(PEM_KEY, key_id=KID)
    return jwt.encode(signer, claims).decode()


class CertSource:
    def __init__(self):
        self.calls = 0

    def __call__(self):
        self.calls += 1
        return {KID: PEM_CERT}, 3600.0


@pytest.fixture
def verifier():
    return FirebaseTokenVerifier(PROJECT, fetch_certs=CertSource())


def test_accepts_a_real_token(verifier):
    user = verifier.verify(f"Bearer {token()}")
    assert (user.uid, user.provider) == ("user-123", "google.com")


@pytest.mark.parametrize(
    "bad",
    [
        {"aud": "someone-elses-project"},
        {"iss": "https://securetoken.google.com/someone-elses-project"},
        {"exp": int(time.time()) - 600, "iat": int(time.time()) - 4000},
        {"sub": ""},
    ],
)
def test_rejects_tokens_for_other_projects_expired_or_without_a_user(verifier, bad):
    with pytest.raises(AuthError):
        verifier.verify(f"Bearer {token(**bad)}")


@pytest.mark.parametrize("header", [None, "", "Basic abc", "Bearer short", f"Token {'x' * 40}"])
def test_rejects_missing_or_malformed_headers(verifier, header):
    with pytest.raises(AuthError):
        verifier.verify(header)


def test_rejects_a_tampered_token(verifier):
    head, _body, signature = token().split(".")
    forged = token(sub="attacker").split(".")[1]
    with pytest.raises(AuthError):
        verifier.verify(f"Bearer {head}.{forged}.{signature}")


def test_google_certificates_are_cached():
    source = CertSource()
    verifier = FirebaseTokenVerifier(PROJECT, fetch_certs=source)
    for _ in range(3):
        verifier.verify(f"Bearer {token()}")
    assert source.calls == 1


class FakeReader:
    def read(self, data: bytes, profiles=()) -> dict:
        return {"supplierName": "Glamour Cosmetics", "total": 1768.0}


FIREBASE = {
    "firebase_api_key": "AIzaTestKey",
    "firebase_project_id": PROJECT,
    "firebase_app_id": "1:123:web:abc",
}
JPEG = "/9j/4AAAAAAAAAAAAAAAAAAAAAAAAAAA"


@pytest.fixture
def signed_in_client(verifier):
    return TestClient(create_app(FakeReader(), Settings(**FIREBASE), verifier=verifier))


def test_status_gives_the_browser_its_firebase_config(signed_in_client):
    auth = signed_in_client.get("/api/status").json()["auth"]
    assert auth == {
        "apiKey": "AIzaTestKey",
        "authDomain": f"{PROJECT}.firebaseapp.com",
        "projectId": PROJECT,
        "appId": "1:123:web:abc",
        "messagingSenderId": "",
    }


def test_scanning_needs_a_signed_in_user(signed_in_client):
    body = {"imageBase64": JPEG, "mimeType": "image/jpeg"}
    assert signed_in_client.post("/api/bills/extract", json=body).status_code == 401
    ok = signed_in_client.post("/api/bills/extract", json=body, headers={"Authorization": f"Bearer {token()}"})
    assert ok.status_code == 200
    assert ok.json()["bill"]["supplierName"] == "Glamour Cosmetics"


def test_voice_needs_a_signed_in_user(signed_in_client):
    assert signed_in_client.post("/api/voice/transcribe", json={}).status_code in (401, 503)


def test_without_firebase_the_app_stays_open_in_dev_and_fails_closed_in_prod():
    dev_client = TestClient(create_app(FakeReader(), Settings()))
    assert dev_client.get("/api/status").json()["auth"] is None
    body = {"imageBase64": JPEG, "mimeType": "image/jpeg"}
    assert dev_client.post("/api/bills/extract", json=body).status_code == 200

    prod_client = TestClient(create_app(FakeReader(), Settings(production=True)))
    assert prod_client.post("/api/bills/extract", json=body).status_code == 401

    opted_in = TestClient(create_app(FakeReader(), Settings(production=True, allow_anonymous=True)))
    assert opted_in.post("/api/bills/extract", json=body).status_code == 200


def test_firebase_settings_come_from_the_environment_and_reject_markup():
    settings = Settings.from_env(
        {"FIREBASE_API_KEY": "AIza-ok_1", "FIREBASE_PROJECT_ID": "p1", "FIREBASE_APP_ID": "<script>"}
    )
    assert settings.firebase_api_key == "AIza-ok_1"
    assert settings.firebase_app_id == ""
    assert settings.firebase_web_config is None  # incomplete config means no sign-in, not a broken one


def test_vercel_preview_skips_sign_in_but_production_keeps_it():
    firebase = {"FIREBASE_API_KEY": "AIza-ok_1", "FIREBASE_PROJECT_ID": "p1", "FIREBASE_APP_ID": "1:2:web:3"}
    body = {"imageBase64": JPEG, "mimeType": "image/jpeg"}

    preview = Settings.from_env({**firebase, "APP_ENV": "production", "VERCEL": "1", "VERCEL_ENV": "preview"})
    assert preview.firebase_web_config is None
    preview_client = TestClient(create_app(FakeReader(), preview))
    assert preview_client.get("/api/status").json()["auth"] is None
    assert preview_client.post("/api/bills/extract", json=body).status_code == 200

    production = Settings.from_env({**firebase, "APP_ENV": "production", "VERCEL": "1", "VERCEL_ENV": "production"})
    assert production.firebase_web_config is not None
    assert production.allow_anonymous is False
    assert TestClient(create_app(FakeReader(), production)).post("/api/bills/extract", json=body).status_code == 401


def test_csp_allows_firebase_and_nothing_wider():
    csp = TestClient(create_app(None, Settings())).get("/").headers["content-security-policy"]
    assert "https://www.gstatic.com" in csp
    assert "frame-src https://*.firebaseapp.com" in csp
    assert "'unsafe-inline'" not in csp and "'unsafe-eval'" not in csp


def test_service_worker_may_fetch_the_firebase_sdk():
    """A worker's fetches obey connect-src: without gstatic there, sign-in breaks on the second visit."""
    csp = TestClient(create_app(None, Settings())).get("/sw.js").headers["content-security-policy"]
    connect = next(part for part in csp.split("; ") if part.startswith("connect-src"))
    assert "https://www.gstatic.com" in connect


def test_load_env_file_sets_missing_keys_only(tmp_path, monkeypatch):
    from app.main import _load_env_file

    env_file = tmp_path / ".env"
    env_file.write_text("# comment\nFOO_TEST_A=from_file\nFOO_TEST_B='quoted_val'\n", encoding="utf-8")
    monkeypatch.setenv("FOO_TEST_A", "existing")
    monkeypatch.delenv("FOO_TEST_B", raising=False)
    _load_env_file(env_file)
    assert os.environ["FOO_TEST_A"] == "existing"
    assert os.environ["FOO_TEST_B"] == "quoted_val"
