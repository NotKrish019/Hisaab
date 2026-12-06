# Security

Hisaab handles shopkeepers' bills and payment records, so the server is built to keep as little as possible and to refuse anything unexpected.

## What is protected, and from whom

| Risk | Defence | Where |
|---|---|---|
| Someone reads another shop's khata | Firestore rules allow a user to touch only `users/{their uid}`, and check record shapes and sizes | [`firestore.rules`](firestore.rules) |
| Someone calls the AI endpoints without signing in | Firebase ID tokens are verified on every request (signature, project, issuer, expiry) | [`app/auth.py`](app/auth.py) |
| Malicious or oversized uploads | Type allow-list, magic-byte check, strict base64, size limit enforced while streaming, audio container checks | [`app/security.py`](app/security.py), [`app/voice.py`](app/voice.py) |
| Using the open demo to burn server CPU | Per-caller rate limits, **one shared global budget** for all callers, concurrency caps, `Retry-After` on refusals | `AccessGate` in [`app/gate.py`](app/gate.py) |
| Script injection (XSS) | Strict CSP (no inline script or style), all text written with `textContent`, every stored or cloud record re-validated | [`app/security.py`](app/security.py), `public/js/` |
| Clickjacking, sniffing, referrer leaks | `frame-ancestors 'none'`, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, HSTS in production | [`app/security.py`](app/security.py) |
| Cross-site calls to the API | CORS allows only the exact origins listed in `CORS_ORIGINS`; origins are format-checked | [`app/settings.py`](app/settings.py) |
| Spreadsheet formula injection | CSV export neutralises cells starting with `=`, `+`, `-`, `@` | `public/js/csvExport.js` |
| Leaked credentials | None in the repo: `.env` is git-ignored; Firebase web config is public by design and secured by Auth and rules | `.env.example` |
| Stack traces to attackers | Generic error messages; details go to server logs only | [`app/main.py`](app/main.py) |
| Vulnerable dependencies | Dependabot updates, `npm audit` and `pip-audit` in CI, CodeQL code scanning | [`.github/`](.github) |
| Container takeover | Runs as an unprivileged user; models are read-only | [`Dockerfile`](Dockerfile) |

Bill photos and voice clips are processed in memory and are never written to disk or logged.

## The demo is intentionally open

A public demo deployment sets `ALLOW_ANONYMOUS=true` so anyone can try scanning without a Google account. That is a deliberate trade-off, and it is bounded:

- each address has its own rate limit;
- all callers together share `GLOBAL_AI_REQUESTS_PER_MINUTE` (default 120; `0` turns it off);
- at most a few scans and voice jobs run at once.

For real use, set the `FIREBASE_*` variables and leave `ALLOW_ANONYMOUS` unset. The AI endpoints then require a signed-in user.

## Known limits

- Rate-limit counters live in memory, one set per server instance. Running several instances multiplies the budget.
- The phone app and API share one origin on Vercel, so the CSP allows no third-party API host and no CORS origins are needed.

## Reporting a problem

Use GitHub's private [security advisory form](https://github.com/NotKrish019/Hisaab/security/advisories/new) (also listed in [`security.txt`](public/.well-known/security.txt)), or open an issue for anything that is not sensitive. Please include steps to reproduce and do not include real shop data.
