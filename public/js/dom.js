/**
 * Tiny DOM helper. Text is always added as text nodes (never innerHTML),
 * so data from bills or the AI can never inject markup.
 */
const isEmpty = (value) => value === undefined || value === null || value === false;

/** Sets one attribute: `class`, an `on…` listener, the live `value`, or a plain attribute. */
function applyAttribute(node, name, value) {
  if (isEmpty(value)) return;
  if (name === 'class') node.className = value;
  else if (name.startsWith('on') && typeof value === 'function') node.addEventListener(name.slice(2).toLowerCase(), value);
  else if (name === 'value') node.value = value;
  else node.setAttribute(name, value === true ? '' : String(value));
}

/**
 * Creates an element. Children may be nodes, text, arrays, or null/false (skipped).
 * @param {string} tag
 * @param {Record<string, any>} [attributes]
 * @param {...any} children
 * @returns {any}
 */
export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) applyAttribute(node, name, value);
  for (const child of children.flat()) {
    if (!isEmpty(child)) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

let idCounter = 0;
/** Unique element ids for pairing labels with inputs. */
export function uid(prefix) {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

/**
 * A labelled form field: <div><label/><input/><hint/></div>.
 * @param {{ label: string, hint?: string, control: HTMLElement }} options
 */
export function field({ label, hint, control }) {
  const id = control.id || uid('field');
  control.id = id;
  const hintNode = hint ? el('span', { class: 'hint', id: `${id}-hint` }, hint) : null;
  if (hintNode) control.setAttribute('aria-describedby', hintNode.id);
  return el('div', { class: 'field' }, el('label', { for: id }, label), control, hintNode);
}

/** Builds a crisp monochrome inline SVG icon from SVG path `d` strings. */
export function svgIcon(paths, attributes = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [name, value] of Object.entries(attributes)) {
    svg.setAttribute(name, String(value));
  }
  for (const d of paths) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

export function debounce(fn, waitMs) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), waitMs);
  };
}
