/** Shared visual pieces: amount cards, status pills, the payment suggestion and WhatsApp links. */
import { contactPickerSupported, formatMobile, normalizeMobile, pickContact, whatsappUrl } from '../contacts.js';
import { el, field } from '../dom.js';
import { formatDate, formatINR } from '../format.js';
import { countUp } from '../motion.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** A small SVG element with attributes. */
function svgNode(tag, attributes = {}, text = '') {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  if (text) node.textContent = text;
  return node;
}

/** The big number: counts up on first view, or arrives already counted when it flies in from the list. */
function bigAmount(amount, morph, extraClass = '') {
  const value = el('p', { class: `summary-amount ${extraClass}`.trim() });
  if (morph) {
    value.style.viewTransitionName = morph;
    value.textContent = formatINR(amount);
  } else {
    countUp(value, amount, { duration: 900 });
  }
  return value;
}

/**
 * The home page summary: what you owe in all, and a few numbers under it.
 * @param {{ label: string, amount: number, stats?: Array<[string, string]>, footer?: string }} options
 */
export function summaryCard({ label, amount, stats = [], footer = '' }) {
  return el(
    'section',
    { class: 'summary-card', 'aria-label': `${label}: ${formatINR(amount)}` },
    el('p', { class: 'summary-label', 'aria-hidden': 'true' }, label),
    bigAmount(amount, null, amount === 0 ? 'is-settled' : ''),
    stats.length ? el('dl', { class: 'summary-stats' }, stats.map(([term, value]) => el('div', {}, el('dt', {}, term), el('dd', {}, value)))) : null,
    footer ? el('p', { class: 'summary-footer' }, footer) : null,
  );
}

/**
 * One supplier's balance, in a plain card.
 * @param {{ label: string, amount: number, morph?: string | null }} options
 */
export function amountCard({ label, amount, morph = null }) {
  return el(
    'section',
    { class: `amount-card${amount > 0 ? '' : ' is-settled'}`, 'aria-label': `${label}: ${formatINR(amount)}` },
    el('p', { class: 'summary-label', 'aria-hidden': 'true' }, label),
    bigAmount(amount, morph),
  );
}

const STAMP_TEXT = { paid: 'Paid', partial: 'Part paid', unpaid: 'Due' };

/** A status pill. Colour is never the only signal: the word is always there. */
export function stamp(status) {
  return el('span', { class: `stamp stamp-${status}` }, STAMP_TEXT[status]);
}

/** The suggested payment: how much, to whom, and a button to record it. */
export function suggestionCard({ payee, amount, note, href }) {
  const figure = el('span', { class: 'suggestion-amount' });
  countUp(figure, amount, { duration: 700 });
  return el(
    'div',
    { class: 'suggestion' },
    el('p', { class: 'suggestion-to' }, `Pay ${payee}`),
    figure,
    el('p', { class: 'suggestion-note' }, note),
    el('a', { class: 'button', href }, 'Record this payment'),
  );
}

/** A simple drawing of an open khata with a rupee coin, for empty pages. */
export function emptyArt() {
  const svg = svgNode('svg', { viewBox: '0 0 120 120', class: 'empty-art', 'aria-hidden': 'true' });
  svg.append(
    svgNode('rect', { class: 'art-book', x: 14, y: 26, width: 82, height: 70, rx: 10 }),
    svgNode('rect', { class: 'art-page', x: 22, y: 32, width: 66, height: 58, rx: 6 }),
    ...[46, 58, 70].map((y) => svgNode('line', { class: 'art-line', x1: 32, y1: y, x2: 76, y2: y })),
    svgNode('circle', { class: 'art-coin', cx: 92, cy: 30, r: 17 }),
    svgNode('text', { class: 'art-coin-text', x: 92, y: 37, 'text-anchor': 'middle' }, '₹'),
  );
  return svg;
}

const MODE_WORDS = {
  hi: { cash: 'nakad', upi: 'UPI se', cheque: 'cheque se', bank: 'bank transfer se' },
  en: { cash: 'in cash', upi: 'by UPI', cheque: 'by cheque', bank: 'by bank transfer' },
};

/** The message a shopkeeper would send a supplier after paying them. */
export function paymentMessage({ supplierName, amount, mode, date, reference = '' }, language = 'hi') {
  const when = formatDate(date).replace(/ \d{4}$/, '');
  const ref = reference ? ` (UPI Ref: ${reference})` : '';
  if (language === 'hi') {
    const how = mode === 'upi'
      ? `UPI se aapke account mein bheje hain${ref}`
      : mode === 'cash' ? 'nakad diye hain' : `${MODE_WORDS.hi[mode] ?? ''} bheje hain`;
    return `Namaste ${supplierName} ji, ${when} ko ${formatINR(amount)} ${how}. Kripya hisaab mein jama kar lijiye.`;
  }
  const how = mode === 'upi' ? `by UPI to your account${ref}` : MODE_WORDS.en[mode] ?? '';
  return `Hello ${supplierName}, I have paid ${formatINR(amount)} ${how} on ${when}. Please update your ledger. Thank you.`;
}

/**
 * A WhatsApp link for a payment. With the supplier's number it opens their
 * chat directly; without one, WhatsApp asks which contact to send it to.
 */
export function whatsappLink(payment, language, label = 'Send on WhatsApp', phone = '') {
  return el(
    'a',
    {
      class: 'whatsapp-link',
      href: whatsappUrl(phone, paymentMessage(payment, language)),
      target: '_blank',
      rel: 'noopener noreferrer',
      'aria-label': phone ? `${label}: opens the chat with ${formatMobile(phone)}` : `${label}: choose the contact in WhatsApp`,
    },
    el('span', { class: 'whatsapp-dot', 'aria-hidden': 'true' }),
    label,
  );
}

/** A WhatsApp number field with a "pick from contacts" button where the phone allows it. */
/** @param {{ value?: string, onPicked?: (contact: object) => void, label?: string }} [options] */
export function phoneField({ value = '', onPicked = (_contact) => {}, label = 'WhatsApp number (optional)' } = {}) {
  const input = el('input', {
    type: 'tel',
    inputmode: 'tel',
    autocomplete: 'tel',
    maxlength: '16',
    placeholder: '98765 43210',
    value: value ? formatMobile(value) : '',
  });
  const note = el('p', { class: 'field-hint', 'aria-live': 'polite' });
  const pick = contactPickerSupported()
    ? el(
        'button',
        {
          type: 'button',
          class: 'button ghost small contact-pick',
          onClick: async () => {
            try {
              const contact = await pickContact();
              if (!contact) return;
              if (!contact.phone) {
                note.textContent = contact.hadNumbers ? 'That contact has no Indian mobile number.' : 'That contact has no number.';
                return;
              }
              input.value = formatMobile(contact.phone);
              note.textContent = contact.name ? `From your contacts: ${contact.name}` : '';
              onPicked(contact);
              input.dispatchEvent(new Event('input', { bubbles: true }));
            } catch {
              note.textContent = 'Could not open your contacts. Type the number instead.';
            }
          },
        },
        'Pick from contacts',
      )
    : null;
  const wrap = el('div', { class: 'phone-field' }, field({ label, control: input }), pick, note);
  return { wrap, input, read: () => (input.value.trim() ? normalizeMobile(input.value) : '') };
}
