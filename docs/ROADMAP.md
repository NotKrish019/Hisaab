# Hisaab: road to a real Play Store app

_Written 1 Dec 2026. The hackathon is no longer the goal: this plan is for shipping Hisaab
to real shopkeepers on Google Play and keeping it running at no cost._

## Where Hisaab stands

**What already works:**
- Scanning a supplier bill with self-hosted OCR (PP-OCRv6 plus our own bill parser),
  including learned supplier formats.
- Voice entry (Whisper).
- Khata milan, price watch and "money found".
- Google sign-in with Firestore sync, and full offline use.
- Tests: 327 Python and 238 JS.

**What makes it different from Khatabook, OkCredit and Vyapar:** they are customer-udhar
ledgers or GST billing tools. None of them reads the **supplier's bill**, checks its
maths, or catches overcharges and balance mismatches. Hisaab's lane is the
**purchase side of the shop**: what you owe suppliers, and whether their bills are right.

## Constraints we plan around

| Constraint | Consequence |
| --- | --- |
| No spending (Firebase Spark, no Blaze) | No Cloud Functions or SMS. Use only the free tiers of Cloud Run, Firestore, Auth and FCM. |
| No external AI APIs | All OCR and speech stays self-hosted, or moves onto the phone (phase 3). |
| New **personal** Play developer account | You must run a **closed test with 12+ testers for 14 continuous days** before the app can go to production. Start recruiting testers now. |
| Play User Data policy | You must have a privacy policy, account deletion both in the app and on the web, and an accurate Data safety form. **Done in phase 0 below.** |

---

## Phase 0: Play Store groundwork (✅ done tonight, not committed)

- [x] **Account page** (`#/account`), reached from the top-right avatar (or ⚙ without sign-in):
  - shows who is signed in;
  - sign out;
  - CSV export of bills, bill items and payments for the accountant, guarded against
    spreadsheet formula injection;
  - privacy summary;
  - **Delete account**: type DELETE, confirm with Google again, then all Firestore data
    and the Firebase user are deleted.
- [x] `firestore.rules` now lets a user delete their own `users/{uid}` document.
  **You must publish the rules again in the Firebase console.**
- [x] `public/privacy.html` and `public/delete-account.html`: the public URLs Play Console asks for.
- [x] `/.well-known/assetlinks.json`, served from the `ANDROID_PACKAGE` and
  `ANDROID_CERT_SHA256` env vars. This is what removes the URL bar in the app.
- [x] Full web manifest:
  - `id`;
  - PNG icons (192/512) plus **maskable** icons;
  - shortcuts for "Scan a bill" and "Record a payment";
  - categories and orientation.
- [x] `android/twa-manifest.json` and [`android/README.md`](../android/README.md): a
  step-by-step guide to building and releasing with Bubblewrap.
- [x] `.github/workflows/ci.yml`: lint and tests on every push and PR.
- [x] `.gitignore` blocks keystores and Android build output.

## Phase 1: go live on the web (week 1)

1. **Cloud Run deploy.** The Dockerfile exists.
   - Cloud Run's free tier covers roughly 180k vCPU-seconds and 360k GiB-seconds a month,
     which is thousands of scans.
   - It needs a billing account. The free trial is enough, and you can set a **budget
     alert at ₹1**.
   - Settings: `--memory 2Gi --cpu 2 --min-instances 0 --max-instances 2 --concurrency 4`.
   - Expect a cold start of about 10 s on the first scan after an idle period. Phase 3
     removes this.
2. **A domain.** The `*.run.app` URL works. A custom domain (about ₹700 a year) looks
   more trustworthy on the Play listing, but it is optional.
3. **Firebase:**
   - add the domain to Authorized domains;
   - publish the new rules;
   - turn on **App Check** (reCAPTCHA, free tier) so only your app can call Firestore.
4. **Uptime check and logs.** Cloud Monitoring has a free uptime check on `/healthz`,
   with email alerts.
5. **Commit and push** tonight's work. It has not been committed yet.

## Phase 2: Play Store release (weeks 1–4)

1. Create the Play developer account (personal, US$25 one-time). Identity verification
   can take a few days.
2. Run `bubblewrap init` and `bubblewrap build` (see `android/README.md`), then set
   `ANDROID_CERT_SHA256` on Cloud Run with **both** fingerprints: your upload key and
   Play's app-signing key.
3. **Internal testing.** Put it on your own and your dad's phones first.
4. **Closed testing with 12+ testers for 14 days.** Good testers are shopkeepers your
   dad knows, plus friends and family. Ask them to open the app on a few separate days.
   Google looks for real engagement.
5. Store listing:
   - Hindi and English text;
   - 1024×500 feature graphic;
   - 4–6 screenshots: scan, khata, khata milan, price watch, pay on WhatsApp;
   - category Business, 18+, no ads.
6. Data safety form. The answers are written out in `android/README.md`.
7. Apply for production. The review takes about 1–7 days.

## Phase 3: product, ranked by value for a real shop

### A. Must-have for daily use

| Feature | Why | Notes |
| --- | --- | --- |
| **Hindi UI** (then Punjabi and Gujarati) | Most of the target users read Hindi first. Every competitor has 10+ languages. | Move strings into `i18n/{en,hi}.json` and add a language switch on the Account page. |
| **Due dates and reminders** | "Which supplier must I pay this week?" is the daily question. | Per-supplier credit period (e.g. 30 days). The home screen shows "due in 3 days" and "overdue" chips. Push notifications later via FCM (free on Spark). |
| **Undo instead of `confirm()`** | Native dialogs feel like a website, not an app. | A toast with an Undo button for deletions. Keep typed confirmation only for account deletion. |
| **Onboarding** (3 screens) | First-run users don't know what khata milan is. | Scan, then check, then pay. Skippable, shown once. |
| **Statement share** | Shops send a "hisaab" to suppliers on WhatsApp. | A supplier statement as an image or PDF with running balance, shared through the Web Share API. |
| **App lock** | Shop phones are shared with staff. | A PIN, or the phone's fingerprint through WebAuthn, after 5 minutes in the background. |

### B. Differentiators: the purchase-side moat

| Feature | Why |
| --- | --- |
| **On-device scanning** (ONNX Runtime Web running PP-OCR in the browser, WASM/WebGPU) | No server cost, works offline, private by design, and no cold starts. The detector and recogniser are about 15 MB, cached once. The parser then needs porting to JS, or running through Pyodide. Biggest technical project, biggest payoff. |
| **GST input-credit summary** | A month view of tax paid on purchases, by supplier GSTIN, for the CA. Later: match against GSTR-2B (download the JSON from the GST portal and import it) to flag suppliers who didn't file, so the shop's ITC is at risk. No competitor does this for small shops. |
| **Price-rise alerts at scan time** | "This shampoo was ₹120 last month, now ₹128." Already computed in price watch; surface it on the bill form while the shopkeeper is still with the supplier's salesman. |
| **Supplier scorecard** | Overcharges caught, mismatched balances, average payment days. Useful when negotiating. |
| **Multiple shops / staff access** | A family running two counters. Firestore shared workspace with roles (owner, staff can only add bills). |

### C. Polish (UI/UX)

- **Light theme** for outdoor use in a bright shop. The current theme is dark only.
  Follow the system setting, plus a toggle.
- **Bigger touch targets** (48 px minimum) and one primary action per screen.
- **Haptic tick** (`navigator.vibrate(10)`) on save and payment success.
- **Skeleton rows** instead of "Opening your khata…" text.
- **Scan coach:** live hints in the viewfinder ("move closer", "too dark", "hold
  still") from frame brightness and sharpness. This directly fixes the "total not
  read" problem.
- **Edit-in-place review:** after a scan, highlight the cells the OCR was unsure about
  and let the shopkeeper tap to fix only those.
- **Search** across suppliers, items and bill numbers from the home screen.

## Phase 4: production hardening (ongoing)

- **Error reporting.** Errors go to Cloud Logging; add a small `/api/client-error`
  endpoint so phone-side crashes are visible too. Never log bill contents.
- **Backups.** Firestore has no free automated backup. Offer a monthly "download backup"
  reminder, plus optional backup to the user's own Google Drive (later).
- **Rate limits.** Already per user on scans. Add a daily cap per user on the server.
- **Releases.** Tag versions, keep a CHANGELOG, and bump `sw.js` CACHE on every deploy.
  A CI step could fail the build if a cached file is missing from the list.
- **Accessibility pass.** TalkBack on a real phone, and contrast checks once there is a
  light theme.
- **Branching.** Now that the one-branch hackathon rule is gone: `main` is protected,
  work happens on feature branches, CI must pass before merging.

## What only you can do

- [ ] Google Cloud billing account (free trial) and the Cloud Run deploy.
- [ ] Publish the updated `firestore.rules` in the Firebase console.
- [ ] Play developer account (US$25) and identity verification.
- [ ] Find 12+ testers with Android phones.
- [ ] Choose a support email for the Play listing (the privacy page points there).
- [ ] Keep the Android upload keystore and its passwords safe, outside git.
