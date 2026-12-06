# Deploying Hisaab for free

Two pieces, both on free plans, no card needed:

| Piece | Host | Why |
|---|---|---|
| The phone app (`public/`) | **Netlify** | Static files, free CDN, security headers from `netlify.toml`. |
| The API (OCR, speech, voice replies) | **Hugging Face Space** (Docker) | Free 2 vCPU and 16 GB RAM. Bill scanning needs about 750 MB per scan, so 512 MB hosts (Render free) run out of memory, and Netlify functions are too small. |

Do the API first, because the app needs its URL.

## 1. The API on a Hugging Face Space

1. Create a free account at [huggingface.co](https://huggingface.co) and make an access token with **Write** access (Settings, Access Tokens).
2. **New Space**: name `hisaab-api`, SDK **Docker** (blank template), hardware **CPU basic (free)**, visibility Public.
3. On your computer, fill the Space with this project. The Space has its own `README.md` (with the Space settings); keep it.
   ```bash
   git clone https://huggingface.co/spaces/YOUR-NAME/hisaab-api hf-space
   cd hf-space
   git remote add github https://github.com/NotKrish019/Hisaab.git
   git fetch github main
   git checkout github/main -- .
   git checkout HEAD -- README.md
   git add -A && git commit -m "Add Hisaab API" && git push
   ```
   When asked for a password, paste your access token. Make sure the Space's `README.md` starts with:
   ```
   ---
   title: Hisaab API
   sdk: docker
   app_port: 7860
   ---
   ```
4. In the Space, **Settings, Variables and secrets**, add these as variables:
   | Name | Value |
   |---|---|
   | `ALLOW_ANONYMOUS` | `true` (open demo; leave out and set the `FIREBASE_*` values for sign-in) |
   | `OCR_THREADS` | `2` |
   | `VOICE_THREADS` | `2` |
   | `CORS_ORIGINS` | your Netlify URL, added in step 3 |
5. Wait for the build (several minutes; it downloads the models). When it shows **Running**, your API address is `https://YOUR-NAME-hisaab-api.hf.space`. Check it:
   ```
   https://YOUR-NAME-hisaab-api.hf.space/healthz      {"status":"ok"}
   https://YOUR-NAME-hisaab-api.hf.space/api/status   aiEnabled, voiceEnabled, ttsEnabled should be true
   ```

## 2. Point the app at the API

1. In `public/js/config.js` set `DEFAULT_API_BASE` to the Space URL (no trailing slash).
2. In `netlify.toml` (and `vercel.json` if you use Vercel), change `https://*.hf.space` in `connect-src` to your exact Space URL.
3. Commit and push to GitHub.

## 3. The phone app on Netlify

1. At [app.netlify.com](https://app.netlify.com): **Add new site, Import an existing project**, pick the GitHub repo.
2. Leave the build command empty. The publish folder is `public` (from `netlify.toml`).
3. Deploy, then copy the site URL, for example `https://hisaab.netlify.app`.

## 4. Link them

On the Space, set `CORS_ORIGINS` to the exact Netlify URL (no trailing slash; separate several with commas). The Space restarts by itself.

If you use Google sign-in: set the five `FIREBASE_*` variables on the Space, and add the Netlify domain under Firebase Console, Authentication, Settings, Authorized domains.

## 5. Check it

Open the Netlify URL with the browser console open (F12):
1. No red CORS or CSP errors.
2. Scan a bill photo.
3. Say or type a payment command, and confirm the card.
4. Switch to Hindi.
5. Reload with the network off; the app should still open.

## Free-plan behaviour to expect

- A free Space goes to sleep after about two days with no visits. The first scan after that waits for it to wake (a minute or two). Open the app yourself shortly before showing it to anyone.
- A scan takes several seconds on 2 CPUs.
- Whisper `base` is used for voice. `large-v3-turbo` needs more memory than the free Space comfortably gives.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| CORS error in the console | `CORS_ORIGINS` does not match the Netlify URL exactly (check `https` and trailing slash) |
| `/api/*` returns 404 on Netlify | `DEFAULT_API_BASE` is still empty |
| Scan or voice returns 502 or 503 | Models did not load; read the Space's **Logs** tab |
| App shows an old version | Hard reload once; the service worker cache version is bumped on each release |

## Other hosts

The same Docker image runs on Google Cloud Run (see the README). `vercel.json` is provided if you prefer Vercel for the phone app.
