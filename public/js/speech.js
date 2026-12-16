/**
 * Voice reply synthesis & playback: prefers the server's Kokoro-82M neural TTS
 * with an LRU blob-URL cache and in-flight deduplication, falling back to
 * Web Speech synthesis when server TTS is unavailable or offline.
 */
import { synthesizeSpeech } from './api.js';
import { isHindiSpeech } from './i18n.js';

const MAX_TTS_CACHE = 12;
const AUTO_SPEAK_KEY = 'hisaab:speak:v1';

/** Whether spoken questions are answered out loud (on unless turned off in Settings). */
export function getAutoSpeak() {
  try {
    return globalThis.localStorage?.getItem(AUTO_SPEAK_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Turns spoken answers on or off, and remembers it. */
export function setAutoSpeak(on) {
  try {
    globalThis.localStorage?.setItem(AUTO_SPEAK_KEY, on ? 'on' : 'off');
  } catch {
    /* lasts for this visit only */
  }
  if (!on) stopSpeech();
}
const ttsCache = new Map();
const ttsInFlight = new Map();
let activeAudio = null;
let activeSpeakButton = null;
/** Hooks of the reply being spoken now: its loudness for the orb, and when it ends. */
let activeHooks = null;
let levelTimer = 0;
let audioGraph = null;

/** The voice to use: Hinglish and Hindi replies are both read by a Hindi voice. */
const voiceLanguage = (language) => (isHindiSpeech(language) ? 'hi' : 'en');

function endHooks() {
  clearInterval(levelTimer);
  cancelAnimationFrame(levelTimer);
  const hooks = activeHooks;
  activeHooks = null;
  hooks?.onLevel?.(0);
  hooks?.onEnd?.();
}

/** Follows the loudness of an <audio> clip with an analyser, for the orb. */
function followAudioLevel(audio, onLevel) {
  if (!onLevel) return;
  try {
    const AudioCtx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    audioGraph ??= { ctx: new AudioCtx() };
    const { ctx } = audioGraph;
    const source = ctx.createMediaElementSource(audio);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser).connect(ctx.destination);
    ctx.resume?.();
    const samples = new Uint8Array(analyser.fftSize);
    const step = () => {
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128));
      onLevel(Math.min(1, (peak / 128) * 2.2));
      if (activeAudio === audio) levelTimer = requestAnimationFrame(step);
    };
    levelTimer = requestAnimationFrame(step);
  } catch {
    pulseLevel(onLevel);
  }
}

/** The phone's own voice gives no loudness: pulse gently like speech instead. */
function pulseLevel(onLevel) {
  if (!onLevel) return;
  const start = performance.now();
  clearInterval(levelTimer);
  levelTimer = setInterval(() => {
    const time = (performance.now() - start) / 1000;
    onLevel(0.35 + 0.3 * Math.abs(Math.sin(time * 7.3)) * Math.abs(Math.sin(time * 2.1 + 1)));
  }, 60);
}

/** Stops any playing neural audio clip or Web Speech utterance. */
export function stopSpeech() {
  endHooks();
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

function fetchSpeechUrl(text, replyLanguage) {
  const language = voiceLanguage(replyLanguage);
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

function browserSpeak(text, replyLanguage, button) {
  if (!globalThis.speechSynthesis) {
    endHooks();
    return;
  }
  const language = voiceLanguage(replyLanguage);
  const spoken = text.replace(/₹/g, language === 'hi' ? 'rupaye ' : 'rupees ');
  const utterance = new SpeechSynthesisUtterance(spoken);
  const targetLang = language === 'hi' ? 'hi-IN' : 'en-IN';
  utterance.lang = targetLang;
  const voices = globalThis.speechSynthesis.getVoices?.() ?? [];
  const preferred =
    voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase() && /natural|google|swara|neerja/i.test(v.name)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(language === 'hi' ? 'hi' : 'en-in'));
  if (preferred) utterance.voice = preferred;
  const hooks = activeHooks;
  if (hooks) {
    utterance.addEventListener('start', () => pulseLevel(hooks.onLevel));
    const finished = () => {
      if (activeHooks === hooks) endHooks();
    };
    utterance.addEventListener('end', finished);
    utterance.addEventListener('error', finished);
  }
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
  const hooks = activeHooks;
  const clear = () => {
    if (activeAudio === audio) activeAudio = null;
    if (hooks && activeHooks === hooks) endHooks();
    if (activeSpeakButton !== button) return;
    button?.setAttribute('aria-pressed', 'false');
    button?.removeAttribute('aria-busy');
    activeSpeakButton = null;
  };
  audio.addEventListener('ended', clear, { once: true });
  audio.addEventListener('error', clear, { once: true });
  if (hooks) followAudioLevel(audio, hooks.onLevel);
  await audio.play();
}

/**
 * Toggles or plays spoken output for an assistant reply. `onLevel` gets the loudness (0–1)
 * while it plays and `onEnd` runs once it stops, for the talking orb.
 * @param {string} text
 * @param {string} language reply language: 'en', 'hn' or 'hi'
 * @param {{ ttsEnabled?: boolean, button?: HTMLElement | null, onLevel?: (level: number) => void, onEnd?: () => void }} [options]
 */
export async function speak(text, language, { ttsEnabled = false, button = null, onLevel, onEnd } = {}) {
  const wasSame = Boolean(button && activeSpeakButton === button);
  stopSpeech();
  if (wasSame) return;
  activeHooks = onLevel || onEnd ? { onLevel, onEnd } : null;
  if (!ttsEnabled) {
    browserSpeak(text, language, button);
    return;
  }
  const key = `${voiceLanguage(language)}|${text}`;
  markPlaying(button, !ttsCache.has(key));
  const hooks = activeHooks;
  try {
    await playServerVoice(text, language, button);
  } catch {
    // Our voice is unavailable: fall back to the phone's own, unless the user moved on.
    if (activeSpeakButton !== button || activeHooks !== hooks) return;
    const keep = activeHooks;
    activeHooks = null;
    stopSpeech();
    activeHooks = keep;
    browserSpeak(text, language, button);
  }
}
