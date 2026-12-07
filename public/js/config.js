/**
 * Backend origin for /api/* calls.
 * Keep '' when frontend and backend share an origin (localhost, Vercel or Cloud Run),
 * or set to a separate API's URL (no trailing slash) if you host it elsewhere.
 * Can also be overridden per-HTML via <meta name="hisaab-api-base" content="https://...">
 */
export const DEFAULT_API_BASE = '';

export function apiUrl(path) {
  const override = /** @type {HTMLMetaElement | null | undefined} */ (globalThis.document?.querySelector?.('meta[name="hisaab-api-base"]'))?.content?.trim();
  const base = (override || DEFAULT_API_BASE).replace(/\/+$/, '');
  return `${base}${path}`;
}
