"""Starts the Hisaab API inside a free Hugging Face Space.

Docker Spaces are a paid option, so this Space uses the free Gradio type and simply runs our FastAPI server.
The Space repository holds only this file, requirements.txt and the Space's README. Each time the Space starts
it downloads the current code from GitHub, so updating means: push to GitHub, then restart the Space.
"""

from __future__ import annotations

import io
import os
import re
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

REPO = os.environ.get("HISAAB_REPO", "NotKrish019/Hisaab")
REF = os.environ.get("HISAAB_REF", "main")
SOURCE_DIR = Path(os.environ.get("HISAAB_SRC_DIR") or Path(tempfile.gettempdir()) / "hisaab-src")
PORT = int(os.environ.get("PORT", "7860"))

_SAFE = re.compile(r"^[A-Za-z0-9._/-]+$")


def fetch_source() -> Path:
    """Downloads the repository from GitHub and returns the folder that holds app/ and public/."""
    if not (_SAFE.match(REPO) and _SAFE.match(REF)):
        raise SystemExit("HISAAB_REPO and HISAAB_REF may only contain letters, digits and . _ / -")
    url = f"https://codeload.github.com/{REPO}/tar.gz/refs/heads/{REF}"
    with urllib.request.urlopen(url, timeout=120) as response:
        data = response.read()
    SOURCE_DIR.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        archive.extractall(SOURCE_DIR, filter="data")
        top = archive.getnames()[0].split("/")[0]
    return SOURCE_DIR / top


def main() -> None:
    root = fetch_source()
    os.chdir(root)
    sys.path.insert(0, str(root))
    os.environ.setdefault("APP_ENV", "production")
    import uvicorn

    uvicorn.run(
        "app.main:create_production_app",
        factory=True,
        host="0.0.0.0",  # noqa: S104 -- the Space's proxy must reach the container
        port=PORT,
        proxy_headers=True,
        forwarded_allow_ips="*",
    )


if __name__ == "__main__":
    main()
