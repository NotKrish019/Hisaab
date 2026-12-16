/**
 * Light and dark themes, switched by pulling the lamp cord in the header (or from Settings),
 * and the text size. Both are remembered on the phone; boot.js applies them before first paint.
 *
 * The cord can be dragged down and let go, tapped, or pressed with Enter/Space.
 */
import { t } from './i18n.js';
import { prefersReducedMotion } from './motion.js';

const THEME_KEY = 'hisaab:theme:v1';
const SIZE_KEY = 'hisaab:text-size:v1';
const REST_LENGTH = 54;
const MAX_STRETCH = 46;
const PULL_TO_SWITCH = 22;
const THEME_COLORS = { light: '#f6f4ef', dark: '#121513' };

const html = () => document.documentElement;
const store = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage full or blocked: the choice lasts for this visit only */
  }
};

/** 'light' or 'dark', as the page shows it now. */
export const getTheme = () => (html().dataset.theme === 'dark' ? 'dark' : 'light');

/** The text size: 'md', 'lg' or 'xl'. */
export const getTextSize = () => html().dataset.text || 'md';

/** Sets the text size and remembers it. */
export function setTextSize(size) {
  const next = size === 'lg' || size === 'xl' ? size : 'md';
  html().dataset.text = next;
  store(SIZE_KEY, next);
  return next;
}

function syncThemeChrome() {
  const lamp = document.getElementById('lamp');
  const theme = getTheme();
  if (lamp) {
    lamp.setAttribute('aria-pressed', String(theme === 'dark'));
    lamp.dataset.ariaLabel = theme === 'dark' ? 'lampOff' : 'lampOn';
    lamp.setAttribute('aria-label', t(lamp.dataset.ariaLabel));
  }
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute('content', THEME_COLORS[theme]);
}

/** Lamp-click sound, made on the spot (no audio file to download). */
function click() {
  try {
    const AudioCtx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.03), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value = 0.18;
    source.buffer = noise;
    source.connect(gain).connect(ctx.destination);
    source.start();
    source.onended = () => ctx.close();
  } catch {
    /* no sound is fine */
  }
}

/**
 * Sets the theme. With `from` (the lamp's position), the new colours spread out from the lamp.
 * @param {'light' | 'dark'} theme
 * @param {{ from?: { x: number, y: number } }} [options]
 */
export function setTheme(theme, { from } = {}) {
  const next = theme === 'dark' ? 'dark' : 'light';
  store(THEME_KEY, next);
  const apply = () => {
    html().dataset.theme = next;
    syncThemeChrome();
  };
  if (!from || !document.startViewTransition || prefersReducedMotion()) {
    apply();
    return next;
  }
  html().style.setProperty('--lamp-x', `${from.x}px`);
  html().style.setProperty('--lamp-y', `${from.y}px`);
  html().classList.add('theme-switching');
  const switching = document.startViewTransition(apply);
  switching.finished.finally(() => html().classList.remove('theme-switching')).catch(() => {});
  return next;
}

/** Flips the theme from the lamp, with the click, the swing and the spreading light. */
function pullLamp(lamp) {
  const box = lamp.getBoundingClientRect();
  click();
  navigator.vibrate?.(12);
  setTheme(getTheme() === 'dark' ? 'light' : 'dark', { from: { x: box.left + box.width / 2, y: box.top + 12 } });
  lamp.classList.remove('is-swinging');
  void lamp.offsetWidth; // restart the swing
  lamp.classList.add('is-swinging');
}

/** Drag the bead down and let go; a short tap works too. */
function attachCord(lamp) {
  let startY = null;
  let stretch = 0;
  const setLength = (extra) => lamp.style.setProperty('--cord', `${REST_LENGTH + extra}px`);

  lamp.addEventListener('pointerdown', (event) => {
    startY = event.clientY;
    stretch = 0;
    lamp.setPointerCapture(event.pointerId);
    lamp.classList.add('is-pulling');
  });
  lamp.addEventListener('pointermove', (event) => {
    if (startY === null) return;
    const pulled = Math.max(0, event.clientY - startY);
    stretch = MAX_STRETCH * (1 - Math.exp(-pulled / MAX_STRETCH)); // stiffens as it stretches
    setLength(stretch);
  });
  const release = (event) => {
    if (startY === null) return;
    const moved = Math.abs(event.clientY - startY);
    startY = null;
    lamp.classList.remove('is-pulling');
    setLength(0);
    if (event.type === 'pointerup' && (stretch >= PULL_TO_SWITCH || moved < 6)) pullLamp(lamp);
  };
  lamp.addEventListener('pointerup', release);
  lamp.addEventListener('pointercancel', release);
  // Keyboard: Enter and Space give a click event with no pointer.
  lamp.addEventListener('click', (event) => {
    if (event.detail === 0) pullLamp(lamp);
  });
}

/** Wires up the lamp and keeps it in step with the theme. */
export function initTheme() {
  const lamp = document.getElementById('lamp');
  if (lamp) attachCord(lamp);
  syncThemeChrome();
}

/** Re-labels the lamp after a language change. */
export const refreshLampLabel = syncThemeChrome;
