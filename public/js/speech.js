/**
 * Voice reply synthesis & playback: prefers the server's Kokoro-82M neural TTS
 * with an LRU blob-URL cache and in-flight deduplication, falling back to
 * Web Speech synthesis when server TTS is unavailable or offline.
 */
import { synthesizeSpeech } from './api.js';

const MAX_TTS_CACHE = 12;
const ttsCache = new Map();
const ttsInFlight = new Map();
let activeAudio = null;
let activeSpeakButton = null;

/** Stops any playing neural audio clip or Web Speech utterance. */
export function stopSpeech() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  globalThis.speechSynthesis?.cancel();
  if (activeSpeakButton) {
    activeSpeakButton.setAttribute('aria-pressed', 'false');
    activeSpeakButton.removeAttribute('aria-busy');
    activeSpeakButton = null;
  }
}

function fetchSpeechUrl(text, language) {
  const key = `${language}|${text}`;
  const cached = ttsCache.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = ttsInFlight.get(key);
  if (pending) return pending;

  const job = synthesizeSpeech({ text, language })
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      if (ttsCache.size >= MAX_TTS_CACHE) {
        const oldestKey = ttsCache.keys().next().value;
        URL.revokeObjectURL(ttsCache.get(oldestKey));
        ttsCache.delete(oldestKey);
      }
      ttsCache.set(key, url);
      return url;
    })
    .finally(() => {
      ttsInFlight.delete(key);
    });
  ttsInFlight.set(key, job);
  return job;
}

/** Warms up audio synthesis in the background so playback starts immediately on tap. */
export function prefetchSpeech(text, language) {
  if (!text) return;
  fetchSpeechUrl(text, language).catch(() => {});
}

function browserSpeak(text, language, button) {
  if (!globalThis.speechSynthesis) return;
  const spoken = text.replace(/₹/g, language === 'hi' ? 'rupaye ' : 'rupees ');
  const utterance = new SpeechSynthesisUtterance(spoken);
  const targetLang = language === 'hi' ? 'hi-IN' : 'en-IN';
  utterance.lang = targetLang;
  const voices = globalThis.speechSynthesis.getVoices?.() ?? [];
  const preferred =
    voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase() && /natural|google|swara|neerja/i.test(v.name)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(language === 'hi' ? 'hi' : 'en-in'));
  if (preferred) utterance.voice = preferred;
  if (button) {
    activeSpeakButton = button;
    button.setAttribute('aria-pressed', 'true');
    const clear = () => {
      if (activeSpeakButton === button) {
        button.setAttribute('aria-pressed', 'false');
        activeSpeakButton = null;
      }
    };
    utterance.onend = clear;
    utterance.onerror = clear;
  }
  globalThis.speechSynthesis.speak(utterance);
}

/** Marks a speak button as playing (and loading, until the audio is ready). */
function markPlaying(button, loading) {
  if (!button) return;
  activeSpeakButton = button;
  button.setAttribute('aria-pressed', 'true');
  if (loading) button.setAttribute('aria-busy', 'true');
}

/** Plays our server's voice for the reply; resets the button when it ends or fails. */
async function playServerVoice(text, language, button) {
  const url = await fetchSpeechUrl(text, language);
  if (activeSpeakButton !== button) return; // cancelled or replaced while fetching
  button?.removeAttribute('aria-busy');
  const audio = new Audio(url);
  activeAudio = audio;
  const clear = () => {
    if (activeAudio === audio) activeAudio = null;
    if (activeSpeakButton !== button) return;
    button?.setAttribute('aria-pressed', 'false');
    button?.removeAttribute('aria-busy');
    activeSpeakButton = null;
  };
  audio.addEventListener('ended', clear, { once: true });
  audio.addEventListener('error', clear, { once: true });
  await audio.play();
}

/** Toggles or plays spoken output for an assistant chat reply. */
export async function speak(text, language, { ttsEnabled = false, button = null } = {}) {
  const wasSame = Boolean(button && activeSpeakButton === button);
  stopSpeech();
  if (wasSame) return;
  if (!ttsEnabled) {
    browserSpeak(text, language, button);
    return;
  }
  markPlaying(button, !ttsCache.has(`${language}|${text}`));
  try {
    await playServerVoice(text, language, button);
  } catch {
    // Our voice is unavailable: fall back to the phone's own, unless the user moved on.
    if (activeSpeakButton !== button) return;
    stopSpeech();
    browserSpeak(text, language, button);
  }
}
