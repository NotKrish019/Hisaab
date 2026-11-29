let tokenProvider = null;

/** Signed in: `provider(forceRefresh)` returns the Firebase ID token our API checks. */
export function setTokenProvider(provider) {
  tokenProvider = provider;
}

/** POSTs JSON with the sign-in token; a stale token is refreshed once and retried. */
async function postJson(url, payload) {
  const send = async (forceRefresh) => {
    const token = tokenProvider ? await tokenProvider(forceRefresh).catch(() => null) : null;
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(payload),
    });
  };
  const response = await send(false);
  return response.status === 401 && tokenProvider ? send(true) : response;
}

/** Asks the server whether AI bill scanning is available. */
export async function fetchStatus(timeoutMs = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch('/api/status', { signal: controller.signal });
    return response.ok ? await response.json() : { aiEnabled: false, voiceEnabled: false, offline: true };
  } catch {
    return { aiEnabled: false, voiceEnabled: false, offline: true };
  } finally {
    clearTimeout(timer);
  }
}

/** Sends a bill photo to the server and returns the bill details the AI read. */
export async function extractBill({ base64, mimeType, profiles = [] }) {
  let response;
  try {
    // Bill layouts this shop taught Hisaab, so the server can read those suppliers' bills right.
    response = await postJson('/api/bills/extract', { imageBase64: base64, mimeType, supplierProfiles: profiles });
  } catch {
    throw new Error('No internet connection. You can enter the bill manually.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Could not read the bill.');
  return body.bill;
}

/** Sends a recording to our own speech-to-text (Whisper on our server). */
export async function transcribeAudio({ base64, mimeType, hints, quality }) {
  let response;
  try {
    response = await postJson('/api/voice/transcribe', { audioBase64: base64, mimeType, hints, quality });
  } catch {
    throw new Error('No internet connection. Please type instead.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Could not understand the recording.');
  return body;
}
