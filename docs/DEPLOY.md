# Deploying Hisaab (Vercel Frontend + Render Backend, or Single-Container Cloud Run)

Hisaab supports **two deployment architectures** cleanly out of the box:

1. **Split Deploy (Vercel + Render)** — Configured via [`vercel.json`](../vercel.json) + [`render.yaml`](../render.yaml):
   - **Frontend (`public/`) on Vercel**: Instant global CDN for the PWA (`Build Command` empty, `Output Directory: public`, strict CSP & security headers).
   - **Backend (`app/` + ML models) on Render**: Uses Docker ([`Dockerfile`](../Dockerfile)) to run FastAPI, PP-OCRv6 (`RapidOCR`), Hinglish Whisper (`faster-whisper`), and Kokoro-82M neural TTS with CORS + `Cross-Origin-Resource-Policy: cross-origin` preconfigured. *(Netlify serverless functions are too small/short-lived for ONNX + Whisper weights, so Render Docker is the right backend choice.)*
2. **Unified Single-Container Deploy (Google Cloud Run)** — One origin serving both `public/` and `/api/*`.

---

## Option 1 — Deploy Frontend on Vercel + Backend on Render

### Step 1: Deploy Backend on Render
1. Go to [dashboard.render.com](https://dashboard.render.com/) → **New + → Blueprint** (or **New + → Web Service**).
2. Connect your GitHub repository (`NotKrish019/Hisaab`, branch `main`). Render automatically detects [`render.yaml`](../render.yaml) and [`Dockerfile`](../Dockerfile).
3. **Important RAM note for Render:**
   - **Standard (`2 GB` RAM) / Pro (`4 GB` RAM)**: Recommended — holds `RapidOCR` + `Kokoro-82M` + `Whisper base` cleanly (`Whisper large-v3-turbo` needs a 4 GB plan and the Docker build argument `WHISPER_MODELS="base turbo"`).
   - **Free (`512 MB` RAM)**: Too small for the models. If testing on `512 MB`, temporarily set `VOICE_FAST_MODEL=""` and `VOICE_ACCURATE_MODEL=""` (keeping manual/OCR + Web Speech).
4. Keep `ALLOW_ANONYMOUS=true` (for open public/reviewer demo without Google sign-in), or set all 5 `FIREBASE_*` env vars if enabling login.
5. Once live, copy your Render backend URL, e.g.:
   `https://hisaab-api.onrender.com`
6. Verify it in a browser or curl:
   ```bash
   curl https://hisaab-api.onrender.com/healthz   # {"status":"ok"}
   curl https://hisaab-api.onrender.com/api/status
   ```

### Step 2: Point Frontend at Render & Deploy on Vercel
1. Update **one line** in [`public/js/config.js`](../public/js/config.js) to your Render URL (no trailing slash) and push to `main`:
   ```js
   export const DEFAULT_API_BASE = 'https://hisaab-api.onrender.com';
   ```
   *(Direct cross-origin calls avoid Vercel Hobby's 4.5 MB upload proxy cap and 10 s function timeout.)*
2. Go to [vercel.com/new](https://vercel.com/new) → Import `NotKrish019/Hisaab`.
3. [`vercel.json`](../vercel.json) automatically sets `Framework: Other`, empty build command, `Output Directory: public`, `/login` SPA rewrite, and security headers (`connect-src` already permits `https://*.onrender.com`). Deploy!
4. Copy your Vercel URL, e.g. `https://hisaab.vercel.app`.

### Step 3: Allow Your Vercel Origin in Render CORS
1. Go back to **Render Dashboard → hisaab-api → Environment**.
2. Set `CORS_ORIGINS` to your exact Vercel URL (no trailing slash, comma-separated if multiple):
   ```
   https://hisaab.vercel.app
   ```
3. *(If using Firebase Sign-In instead of `ALLOW_ANONYMOUS=true`)*: Add your `hisaab.vercel.app` domain under **Firebase Console → Authentication → Settings → Authorized domains**.
4. Open `https://hisaab.vercel.app` and verify bill scanning, voice transcription, TTS (`Kokoro`), Hindi UI toggle, and bill editing all work end-to-end.

---

## Option 2 — Single-Container Deploy (Google Cloud Run)

If you later want frontend + backend on one `*.run.app` origin (`DEFAULT_API_BASE = ''`), run inside **Google Cloud Shell**:

```bash
git clone https://github.com/NotKrish019/Hisaab.git && cd Hisaab
gcloud run deploy hisaab --source . --region asia-south1 \
  --memory 4Gi --cpu 2 --cpu-boost --concurrency 4 \
  --max-instances 2 --min-instances 0 --timeout 300 \
  --allow-unauthenticated --set-env-vars ALLOW_ANONYMOUS=true
```
