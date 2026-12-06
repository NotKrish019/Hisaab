# Deploying Hisaab on Vercel (free Hobby plan)

One Vercel project serves everything from a single address:

- the phone app in `public/` comes from Vercel's CDN;
- the API (`/api/*`, `/healthz`) is a Python function. [`index.py`](../index.py) exposes the FastAPI app, and
  [`vercel.json`](../vercel.json) gives it up to 300 seconds. The Hobby plan allows 2 GB of memory per function.

Because the app and the API share an origin, there is no CORS setup and `DEFAULT_API_BASE` stays empty.

## Steps

1. At [vercel.com/new](https://vercel.com/new), import the GitHub repository. Vercel detects FastAPI from `index.py`.
2. Before the first deploy, add these environment variables (Project, Settings, Environment Variables):

   | Name | Value | Why |
   |---|---|---|
   | `APP_ENV` | `production` | production headers (HSTS) |
   | `ALLOW_ANONYMOUS` | `true` | open demo; leave out and set the `FIREBASE_*` values to require Google sign-in |
   | `TTS_ENABLED` | `false` | skip the 300 MB Kokoro voice model; the phone's own speech is used |
   | `VOICE_ACCURATE_MODEL` | `base` | Whisper base for both live and final transcripts |
   | `OCR_THREADS` | `1` | a function has 1 vCPU |
   | `VOICE_THREADS` | `1` | same |
   | `MAX_CONCURRENT_SCANS` | `1` | one scan needs about 750 MB, so keep two out of one 2 GB instance |
   | `HF_HOME` | `/tmp/hf` | the only writable folder; Whisper's weights are fetched here on a cold start |

3. Deploy. Open `/healthz` (should show `{"status":"ok"}`) and `/api/status` (`aiEnabled` and `voiceEnabled` should be `true`).

If the build says the function is larger than 250 MB, set `VERCEL_SUPPORT_LARGE_FUNCTIONS` to `1` and redeploy. Python functions may be up to 500 MB, and large functions up to 5 GB.

## Optional Google sign-in

Set the five `FIREBASE_*` variables (see `.env.example`) and remove `ALLOW_ANONYMOUS`. In the Firebase console, add the Vercel domain under Authentication, Settings, Authorized domains.

## What to expect on the free plan

- The first request after the function has been idle loads the OCR and speech models, which takes roughly 10 to 30 seconds. Open the app once before showing it.
- A scan takes about 20 seconds.
- A photo upload must be under 4.5 MB. The app shrinks photos to 2,000 px before sending, which is far below that.

## Check it

Open the site with the browser console open (F12): scan a bill photo, say or type a payment command and confirm the card, switch to Hindi, and reload with the network off.

## Other hosts

The [`Dockerfile`](../Dockerfile) runs the same server on Google Cloud Run or any Docker host (see the README). That path also supports the Kokoro voice (`TTS_ENABLED=true`).
