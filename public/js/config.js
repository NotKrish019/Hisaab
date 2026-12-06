/**
 * Backend origin for /api/* calls.
 * Keep '' when frontend and backend share an origin (localhost or Cloud Run),
 * or set to your API's URL (no trailing slash), e.g. a Hugging Face Space:
 *   export const DEFAULT_API_BASE = 'https://your-name-hisaab-api.hf.space';
 * Can also be overridden per-HTML via <meta name="hisaab-api-base" content="https://...">
 */
export const DEFAULT_API_BASE = '';

export function apiUrl(path) {
  const override = globalThis.document?.querySelector?.('meta[name="hisaab-api-base"]')?.content?.trim();
  const base = (override || DEFAULT_API_BASE).replace(/\/+$/, '');
  return `${base}${path}`;
}
