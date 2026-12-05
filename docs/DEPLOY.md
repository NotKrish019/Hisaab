# Deploying Hisaab on Google Cloud Run

Hisaab is packaged as a **single unified container** (`Dockerfile`): FastAPI serves the entire PWA (`public/`), bill OCR (`RapidOCR` PP-OCRv6), Hinglish speech-to-text (`faster-whisper` `base` + `turbo`), and neural TTS (`Kokoro-82M`).

Do **not** split the frontend onto Vercel/Netlify and the backend onto Render:
- **Cors & CSP safety**: Keeping frontend + `/api/*` on one Cloud Run origin keeps strict `'self'` CSP intact and avoids cross-origin issues.
- **ML memory**: Render's free tier (`512 MB` RAM) and serverless platforms cannot hold `RapidOCR` + `Whisper` + `Kokoro` in memory; Cloud Run provides `4Gi` cleanly while still scaling to zero when idle.
- **Event rule compliance**: Submission requires an official **Google Cloud Run URL** (`*.run.app`).

---

## Option A — Fastest Deploy via Google Cloud Shell (No local `gcloud` needed)

Since `gcloud` CLI is not installed on Windows yet, Cloud Shell in your browser is the fastest path (~4 minutes):

1. Open [Google Cloud Console](https://console.cloud.google.com/) and ensure billing is enabled on your project (Cloud Run stays within free-tier quotas at low traffic).
2. Click the **Activate Cloud Shell** icon (`>_`) in the top-right bar.
3. Clone and deploy in Cloud Shell:

```bash
git clone https://github.com/NotKrish019/Hisaab.git
cd Hisaab
gcloud config set project YOUR_GCP_PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
```

### Choose ONE Environment Mode

#### Mode 1 — Open Demo Mode (Recommended if reviewers should test without Google sign-in)
No login gate — visitors can tap **Try a sample shop**, test Hinglish voice/TTS, Hindi UI toggle, bill edit, and OCR immediately:

```bash
gcloud run deploy hisaab \
  --source . \
  --region asia-south1 \
  --memory 4Gi \
  --cpu 2 \
  --cpu-boost \
  --concurrency 4 \
  --max-instances 2 \
  --min-instances 0 \
  --timeout 300 \
  --allow-unauthenticated \
  --set-env-vars ALLOW_ANONYMOUS=true
```

#### Mode 2 — Full Firebase Sign-In + Firestore Cloud Sync Mode
Users sign in with Google at `/login` and sync khatas across devices (note: unauthenticated visitors see `/login` first). Pass the values from your local `.env`:

```bash
gcloud run deploy hisaab \
  --source . \
  --region asia-south1 \
  --memory 4Gi \
  --cpu 2 \
  --cpu-boost \
  --concurrency 4 \
  --max-instances 2 \
  --min-instances 0 \
  --timeout 300 \
  --allow-unauthenticated \
  --set-env-vars "FIREBASE_API_KEY=...,FIREBASE_AUTH_DOMAIN=...,FIREBASE_PROJECT_ID=...,FIREBASE_APP_ID=...,FIREBASE_MESSAGING_SENDER_ID=..."
```

> **Important for Mode 2:** Right after deploy prints your Service URL (`https://hisaab-xxxx-el.a.run.app`), go to **Firebase Console → Authentication → Settings → Authorized domains** and add that exact `*.run.app` hostname (without `https://`), or Google sign-in popups will fail on the deployed site.

---

## Option B — Verify Deployment After Build

Once `gcloud run deploy` outputs the Service URL (`https://...run.app`):

1. Health check:
   ```bash
   curl https://YOUR_CLOUD_RUN_URL/healthz
   # {"status":"ok"}
   ```
2. AI readiness check:
   ```bash
   curl https://YOUR_CLOUD_RUN_URL/api/status
   # Confirm aiEnabled: true, voiceEnabled: true, ttsEnabled: true
   ```
3. Open the URL in Chrome/mobile:
   - Test **Try a sample shop** (Mode 1) or **Continue with Google** (Mode 2).
   - Switch **हिन्दी / English** in the header.
   - Test **Bol ke hisaab** + speaker playback (`Kokoro-82M`).
   - Test **Edit bill** on a supplier's page.
