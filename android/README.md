# Hisaab on Google Play (Trusted Web Activity)

The Play Store app is a thin Android shell around the Hisaab web app. It uses a
**Trusted Web Activity** (TWA): Chrome draws the app full-screen with no address bar,
so the camera, Google sign-in, offline storage and service worker work exactly as on
the web. Updating the website updates the app; a new Play release is needed only when
this shell changes.

## One-time setup

1. **Deploy the web app on HTTPS at its final domain** (Cloud Run with a custom domain,
   or the `*.run.app` address). The Play listing is tied to this domain.
2. **Put the domain in [`twa-manifest.json`](twa-manifest.json)** (every
   `REPLACE-WITH-YOUR-DOMAIN`). Keep `packageId` (`app.hisaab.khata`) unless it is
   already taken on Play. **It can never change after the first upload.**
3. **Install the tools** (needs JDK 17 and Node 20+; Bubblewrap offers to download the
   JDK and Android SDK itself):
   ```powershell
   npm install -g @bubblewrap/cli
   ```
4. **Generate the Android project and the upload key**, from this folder:
   ```powershell
   bubblewrap init --manifest https://YOUR-DOMAIN/manifest.webmanifest
   ```
   When it asks, reuse the values in `twa-manifest.json`. It creates
   `hisaab-upload.keystore`. **Back that file and its passwords up somewhere safe
   (not in git):** without it you can't sign updates. Play App Signing (on by default)
   lets Google reset a lost upload key, but that takes days.
5. **Build:**
   ```powershell
   bubblewrap build
   ```
   This makes `app-release-bundle.aab` (upload to Play) and `app-release-signed.apk`
   (install on your own phone to test).

## Link the app and the website (Digital Asset Links)

Without this the app shows a URL bar at the top. The server already serves
`/.well-known/assetlinks.json` from two environment variables:

| Variable | Value |
| --- | --- |
| `ANDROID_PACKAGE` | `app.hisaab.khata` |
| `ANDROID_CERT_SHA256` | SHA-256 fingerprints, comma separated: **both** your upload key (`bubblewrap fingerprint list`) and Play's app-signing key (Play Console → Test and release → App integrity → App signing) |

Check it: open `https://YOUR-DOMAIN/.well-known/assetlinks.json`, then Google's
[Statement List tester](https://developers.google.com/digital-asset-links/tools/generator).

## Google sign-in inside the app

Add the app's domain under **Firebase → Authentication → Settings → Authorized
domains**. Sign-in uses a pop-up, which works in a TWA. (Redirect sign-in breaks in
Chrome when `authDomain` differs from the app's domain; the app only falls back to
redirect when pop-ups are blocked.)

## Play Console checklist

- [ ] Developer account (one-time US$25). A **personal** account must run a **closed
      test with at least 12 testers for 14 days in a row** before it may publish to
      production. Line up 12+ friends or family with Android phones early.
- [ ] App content → **Privacy policy**: `https://YOUR-DOMAIN/privacy.html`
- [ ] App content → **Data safety**: collects name, email, user IDs (account), financial
      info such as purchase history (bills, payments), contacts (only the contact picked),
      photos (bill scans, processed and not stored). Encrypted in transit; users can
      request deletion; not shared; no ads.
- [ ] Data safety → **Delete account URL**: `https://YOUR-DOMAIN/delete-account.html`
      (in-app: Account → Delete account).
- [ ] App content → Ads: **No ads**. Target audience: 18+. Category: **Business**.
- [ ] Store listing: icon (`public/img/icon-512.png`), feature graphic 1024×500,
      2–8 phone screenshots, short description (≤80 chars), full description; Hindi
      translation of the listing.
- [ ] Put the contact email in the store listing (the privacy page points to it).
- [ ] Internal testing first (instant, up to 100 testers), then closed testing, then
      production.

## Releasing an update to the shell

Bump `appVersionCode` (+1) and `appVersionName` in `twa-manifest.json`, then
`bubblewrap update` and `bubblewrap build`, and upload the new `.aab`.

## App icons

`public/img/icon-*.png` are rendered from `public/icon.svg` (the maskable ones are the
same art on a full square, so Android can crop it into any shape).
