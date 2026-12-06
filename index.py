"""Vercel entry point: Vercel looks for a FastAPI instance called `app` in this file.

On Vercel the static phone app in public/ is served by the CDN and every other path (the /api/* routes and
/healthz) reaches this function. The OCR and speech models load once per function instance.
"""

from app.main import create_production_app

app = create_production_app()
