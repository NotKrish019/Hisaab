/**
 * Backend origin for /api/* calls.
 * Keep '' when frontend and backend share an origin (localhost, Cloud Run, or Vercel rewrites),
 * or set to your Render backend URL (no trailing slash), e.g.:
 *   export const DEFAULT_API_BASE = 'https://hisaab-api.onrender.com';
 * Can also be overridden per-HTML via <meta name="hisaab-api-base" content="https://...">
 */
export const DEFAULT_API_BASE = '';

export function apiUrl(path) {
  const override = globalThis.document?.querySelector?.('meta[name="hisaab-api-base"]')?.content?.trim();
  const base = (override || DEFAULT_API_BASE).replace(/\/+$/, '');
  return `${base}${path}`;
}
