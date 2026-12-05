"""Play Store app (Trusted Web Activity) support: Digital Asset Links and policy pages."""

from fastapi.testclient import TestClient

from app.main import create_app
from app.settings import Settings

FINGERPRINT = ":".join(["AB"] * 32)


def test_asset_links_empty_until_configured():
    client = TestClient(create_app(reader=None, settings=Settings()))
    response = client.get("/.well-known/assetlinks.json")
    assert response.status_code == 200
    assert response.json() == []


def test_asset_links_name_the_app_and_its_signing_keys():
    other = FINGERPRINT.replace("AB", "CD")
    env = {"ANDROID_PACKAGE": "in.hisaab.app", "ANDROID_CERT_SHA256": f"{FINGERPRINT.lower()}, {other}"}
    settings = Settings.from_env(env)
    client = TestClient(create_app(reader=None, settings=settings))
    [statement] = client.get("/.well-known/assetlinks.json").json()
    assert statement["relation"] == ["delegate_permission/common.handle_all_urls"]
    assert statement["target"]["package_name"] == "in.hisaab.app"
    assert statement["target"]["sha256_cert_fingerprints"] == [FINGERPRINT, other]


def test_bad_android_config_is_ignored():
    settings = Settings.from_env({"ANDROID_PACKAGE": "not a package<script>", "ANDROID_CERT_SHA256": "zz:11"})
    assert settings.android_package == ""
    assert settings.android_cert_fingerprints == ()
    assert settings.asset_links == []


def test_privacy_and_deletion_pages_are_public():
    client = TestClient(create_app(reader=None, settings=Settings()))
    for page in ("/privacy.html", "/delete-account.html"):
        response = client.get(page)
        assert response.status_code == 200
        assert "Delete" in response.text
