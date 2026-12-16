/**
 * Puts the screens into Hindi or Hinglish.
 *
 * The screens are built in English. While Hindi or Hinglish is on, every English phrase that
 * appears on the page (text, button labels, placeholders, screen-reader labels, the tab title
 * and confirm dialogs) is swapped for its entry in lang/catalog.js. Phrases with names or
 * amounts in them are catalog patterns like "Paid till {date}": the parts in braces are kept
 * (and translated too, when they are themselves phrases).
 *
 * Text that has no entry stays as it is, so a supplier's name or a bill's item is never changed.
 */
import { getLang } from './i18n.js';
import { CATALOG } from './lang/catalog.js';

const COLUMN = { hi: 1, hn: 2 };
const TRANSLATED_ATTRIBUTES = ['aria-label', 'placeholder', 'title', 'alt'];
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE']);
const MAX_DEPTH = 3;

const HINDI_MONTHS = {
  Jan: 'जन॰', Feb: 'फ़र॰', Mar: 'मार्च', Apr: 'अप्रैल', May: 'मई', Jun: 'जून', June: 'जून', Jul: 'जुल॰', July: 'जुल॰',
  Aug: 'अग॰', Sep: 'सित॰', Sept: 'सित॰', Oct: 'अक्टू॰', Nov: 'नव॰', Dec: 'दिस॰',
};
const DATE_PATTERN = /\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)\b/g;

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const collapse = (text) => text.replace(/\s+/g, ' ').trim();

/**
 * One catalog pattern: "{n} unpaid bill{s}" becomes /^(.+?) unpaid bills?$/ with the names
 * of its slots, so a match can be rewritten with the Hindi or Hinglish template.
 */
function compilePattern(english, translations) {
  const slots = [];
  let source = '^';
  let literal = 0;
  for (const part of english.split(/(\{\w+\})/)) {
    const slot = part.match(/^\{(\w+)\}$/);
    if (!slot) {
      source += escapeRegex(part);
      literal += part.length;
    } else if (slot[1] === 's') {
      source += 's?';
    } else if (slot[1] === 'n') {
      slots.push('n');
      source += '([\\d,]+)'; // {n} is always a count
    } else {
      slots.push(slot[1]);
      // A blank never runs across a " · " separator or into the next sentence: those are
      // separate phrases, translated on their own.
      source += '((?:(?! · |[.?!] ).)+?)';
    }
  }
  return { regex: new RegExp(`${source}$`), slots, translations, literal };
}

let exact = null;
let patterns = null;

function buildTables() {
  exact = new Map();
  patterns = [];
  for (const [english, ...translations] of CATALOG) {
    if (/\{\w+\}/.test(english)) patterns.push(compilePattern(english, translations));
    else exact.set(collapse(english), translations);
  }
  // The most specific pattern (the most fixed words) wins.
  patterns.sort((a, b) => b.literal - a.literal);
}

function fromPattern(text, column, depth) {
  for (const pattern of patterns) {
    const match = text.match(pattern.regex);
    if (!match) continue;
    const values = Object.fromEntries(pattern.slots.map((slot, i) => [slot, translatePhrase(match[i + 1], column, depth + 1)]));
    return pattern.translations[column - 1].replace(/\{(\w+)\}/g, (whole, slot) => values[slot] ?? whole);
  }
  return null;
}

/** A phrase with no surrounding spaces: exact entry, pattern, or pieces split at " · " or sentences. */
function translatePhrase(text, column, depth = 0) {
  if (!text || depth > MAX_DEPTH || !/[A-Za-z]/.test(text)) return text;
  const known = exact.get(collapse(text));
  if (known) return known[column - 1];
  const patterned = fromPattern(text, column, depth);
  if (patterned !== null) return patterned;
  if (text.includes(' · ')) return text.split(' · ').map((part) => translatePhrase(part, column, depth + 1)).join(' · ');
  const sentences = text.split(/(?<=[.?!])\s+(?=\S)/);
  if (sentences.length > 1) return sentences.map((part) => translatePhrase(part, column, depth + 1)).join(' ');
  return text;
}

/**
 * Translates one piece of English UI text into `lang` ('hi' or 'hn'); English and unknown
 * text come back unchanged. Leading and trailing spaces are kept.
 */
export function translateText(text, lang = getLang()) {
  const column = COLUMN[lang];
  if (!column || typeof text !== 'string' || !/[A-Za-z]/.test(text)) return text;
  if (!exact) buildTables();
  const [, before, core, after] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  let result = translatePhrase(core, column);
  if (lang === 'hi') result = result.replace(DATE_PATTERN, (whole, day, month) => `${day} ${HINDI_MONTHS[month] ?? month}`);
  return before + result + after;
}

/** True when the catalog has a translation for this exact phrase (used by tests). */
export function hasTranslation(text) {
  if (!exact) buildTables();
  return exact.has(collapse(text)) || patterns.some((pattern) => pattern.regex.test(collapse(text)));
}

const writtenAttributes = new WeakMap();

function translateElementAttributes(element, lang) {
  const mine = writtenAttributes.get(element) ?? {};
  for (const name of TRANSLATED_ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (!value || mine[name] === value) continue;
    const next = translateText(value, lang);
    if (next !== value) {
      mine[name] = next;
      writtenAttributes.set(element, mine);
      element.setAttribute(name, next);
    }
  }
  if (element instanceof HTMLInputElement && (element.type === 'submit' || element.type === 'button') && element.value) {
    element.value = translateText(element.value, lang);
  }
}

/** What this module last wrote into a node, so its own change is not translated a second time. */
const written = new WeakMap();
const writeText = (node, value) => {
  node.data = value;
  written.set(node, value);
};

const skipped = (element) => Boolean(element.closest?.('[data-no-translate]')) || SKIP_TAGS.has(element.tagName);

function translateTextNode(node, lang) {
  const parent = node.parentElement;
  if (!parent || skipped(parent) || written.get(node) === node.data) return;
  const next = translateText(node.data, lang);
  if (next !== node.data) writeText(node, next);
}

const acceptNode = (node) =>
  node.nodeType === Node.ELEMENT_NODE && skipped(/** @type {Element} */ (node)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;

/** Translates the text and labels inside `root` (an element or a text node). */
export function translateTree(root, lang = getLang()) {
  if (!COLUMN[lang] || !root) return;
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(/** @type {Text} */ (root), lang);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE || skipped(/** @type {Element} */ (root))) return;
  translateElementAttributes(root, lang);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) translateTextNode(/** @type {Text} */ (node), lang);
    else translateElementAttributes(/** @type {Element} */ (node), lang);
  }
}

/**
 * Keeps everything under `roots` translated as screens change. Runs before the browser paints,
 * so English never flashes. Returns a function that stops watching.
 */
export function watchTranslations(roots) {
  const observer = new MutationObserver((mutations) => {
    if (!COLUMN[getLang()]) return;
    for (const mutation of mutations) {
      if (mutation.type === 'characterData') translateTree(mutation.target);
      else if (mutation.type === 'attributes') translateElementAttributes(/** @type {Element} */ (mutation.target), getLang());
      else for (const node of mutation.addedNodes) translateTree(node);
    }
  });
  for (const root of roots) {
    if (!root) continue;
    translateTree(root);
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: TRANSLATED_ATTRIBUTES });
  }
  return () => observer.disconnect();
}

/** confirm() dialogs and the tab title, in the chosen language. */
export function installDialogTranslation() {
  const nativeConfirm = window.confirm.bind(window);
  window.confirm = (message) => nativeConfirm(translateText(String(message ?? '')));
}
