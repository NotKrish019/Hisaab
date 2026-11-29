/**
 * Motion helpers: count-up amounts, word-by-word headings, staggered lists and
 * page transitions. Every effect is skipped when the user asks for reduced motion.
 */
import { formatINR } from './format.js';

const motionQuery = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : null;
export const prefersReducedMotion = () => Boolean(motionQuery?.matches);

const easeOutExpo = (t) => (t === 1 ? 1 : 1 - 2 ** (-10 * t));

/**
 * Rolls an amount up from zero like a cash counter. The final value is set as
 * the accessible label straight away, so screen readers never hear partial numbers.
 */
export function countUp(node, amount, { duration = 900, format = formatINR } = {}) {
  const finalText = format(amount);
  node.setAttribute('aria-label', finalText);
  if (prefersReducedMotion() || !amount) {
    node.textContent = finalText;
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    node.textContent = format(Math.round(amount * easeOutExpo(progress)));
    if (progress < 1) requestAnimationFrame(step);
    else node.textContent = finalText;
  };
  node.textContent = format(0);
  requestAnimationFrame(step);
}

/** Splits a heading into words that rise into place one after another. */
export function riseWords(node) {
  const text = node.textContent;
  node.setAttribute('aria-label', text);
  node.replaceChildren(
    ...text.split(' ').flatMap((word, index) => {
      const span = document.createElement('span');
      span.className = 'rise-word';
      span.setAttribute('aria-hidden', 'true');
      span.textContent = word;
      span.style.setProperty('--i', String(index));
      return index ? [document.createTextNode(' '), span] : [span];
    }),
  );
  return node;
}

/** Gives children an increasing --i so CSS can stagger their entrance. */
export function stagger(nodes, offset = 0) {
  [...nodes].forEach((node, index) => node.style.setProperty('--i', String(index + offset)));
}

/** Stable view-transition name, so an element can morph into its twin on the next page. */
export function morphName(key, part) {
  let hash = 0;
  for (const char of String(key)) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return `${part}-${hash.toString(36)}`;
}

/**
 * Runs a DOM update inside a View Transition when the browser supports it,
 * so pages slide and shared elements (like a supplier's amount) morph.
 */
export function transition(update, direction = 'forward') {
  if (!document.startViewTransition || prefersReducedMotion()) {
    update();
    return;
  }
  document.documentElement.dataset.nav = direction;
  const viewTransition = document.startViewTransition(update);
  // A quick second navigation skips this animation; the page itself still updates.
  viewTransition.ready.catch(() => {});
  viewTransition.finished.catch(() => {});
}

/** Cycles status messages while a long task runs; returns a stop function. */
export function cycleText(node, messages, intervalMs = 1600) {
  let index = 0;
  node.textContent = messages[0];
  const timer = setInterval(() => {
    index = (index + 1) % messages.length;
    node.textContent = messages[index];
  }, intervalMs);
  return () => clearInterval(timer);
}

/** Rupee-note colours (₹10 brown … ₹2000 magenta) to tell suppliers apart. */
const NOTE_COLOURS = ['note-100', 'note-200', 'note-2000', 'note-50', 'note-500', 'note-10', 'note-20'];

/**
 * Each supplier keeps the same note colour on every page. Colours are dealt out
 * in alphabetical order of all suppliers, so the first seven are always distinct.
 */
export function noteColour(key, allKeys = [key]) {
  const index = [...allKeys].sort().indexOf(key);
  return NOTE_COLOURS[Math.max(0, index) % NOTE_COLOURS.length];
}

export function initials(name) {
  const words = String(name).split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || '₹';
}
