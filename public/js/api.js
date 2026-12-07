import { apiUrl } from './config.js';

let tokenProvider = null;

/** Encodes a Blob/File as raw base64 (without the data-URL prefix). */
export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.readAsDataURL(blob);
  });
}

/** Signed in: `provider(forceRefresh)` returns the Firebase ID token our API checks. */
export function setTokenProvider(provider) {
  tokenProvider = provider;
}

/** Encodes a JSON value into an ASCII base64 header (UTF-8 safe for Devanagari text). */
function encodeHeaderJson(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** POSTs with the sign-in token; a stale token is refreshed once and retried. */
async function postWithAuth(url, makeRequest) {
  const send = async (forceRefresh) => {
    const token = tokenProvider ? await tokenProvider(forceRefresh).catch(() => null) : null;
    const { headers, body } = makeRequest();
    return fetch(url, {
      method: 'POST',
      headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body,
    });
  };
  const response = await send(false);
  return response.status === 401 && tokenProvider ? send(true) : response;
}

const postJson = (url, payload) =>
  postWithAuth(url, () => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }));

const postBinary = (url, { blob, mimeType, headers = {} }) =>
  postWithAuth(url, () => ({
    headers: { 'Content-Type': mimeType || blob.type || 'application/octet-stream', ...headers },
    body: blob,
  }));

/** Asks the server whether AI bill scanning is available. */
export async function fetchStatus(timeoutMs = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(apiUrl('/api/status'), { signal: controller.signal });
    return response.ok
      ? await response.json()
      : { aiEnabled: false, voiceEnabled: false, ttsEnabled: false, offline: true };
  } catch {
    // No answer at all (timeout, no network) is different from a server that answered "no".
    return { aiEnabled: false, voiceEnabled: false, ttsEnabled: false, offline: true, unreachable: true };
  } finally {
    clearTimeout(timer);
  }
}

/** Sends a bill photo to the server and returns the bill details the AI read. */
export async function extractBill({ blob, base64, mimeType, profiles = [] }) {
  let response;
  try {
    // Bill layouts this shop taught Hisaab, so the server can read those suppliers' bills right.
    const encodedProfiles = profiles.length ? encodeHeaderJson(profiles) : '';
    if (blob && encodedProfiles.length <= 16_384) {
      response = await postBinary(apiUrl('/api/bills/extract'), {
        blob,
        mimeType,
        headers: encodedProfiles ? { 'X-Hisaab-Profiles': encodedProfiles } : {},
      });
    } else {
      const imageBase64 = base64 ?? (await blobToBase64(blob));
      response = await postJson(apiUrl('/api/bills/extract'), { imageBase64, mimeType, supplierProfiles: profiles });
    }
  } catch {
    throw new Error(
      navigator.onLine
        ? 'Could not reach the Hisaab server. Please try again, or enter the bill manually.'
        : 'No internet connection. You can enter the bill manually.',
    );
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Could not read the bill.');
  return body.bill;
}

/**
 * Sends a recording to our own speech-to-text (Whisper on our server).
 * @param {{ blob?: Blob, base64?: string, mimeType?: string, hints?: string[], quality?: 'fast' | 'accurate' }} request
 */
export async function transcribeAudio({ blob, base64, mimeType, hints = [], quality = 'accurate' }) {
  let response;
  try {
    const encodedHints = hints.length ? encodeHeaderJson(hints) : '';
    if (blob && encodedHints.length <= 16_384) {
      response = await postBinary(apiUrl('/api/voice/transcribe'), {
        blob,
        mimeType,
        headers: {
          'X-Hisaab-Quality': quality,
          ...(encodedHints ? { 'X-Hisaab-Hints': encodedHints } : {}),
        },
      });
    } else {
      const audioBase64 = base64 ?? (await blobToBase64(blob));
      response = await postJson(apiUrl('/api/voice/transcribe'), { audioBase64, mimeType, hints, quality });
    }
  } catch {
    throw new Error(
      navigator.onLine
        ? 'Could not reach the Hisaab server. Please try again, or type instead.'
        : 'No internet connection. Please type instead.',
    );
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Could not understand the recording.');
  return body;
}

/** Generates natural Hinglish/English speech WAV from our self-hosted Kokoro TTS server. */
export async function synthesizeSpeech({ text, language = 'hi' }) {
  const response = await postJson(apiUrl('/api/voice/speak'), { text, language });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || 'Could not generate speech.');
  }
  return response.blob();
}
