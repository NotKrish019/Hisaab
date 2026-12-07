/** Shared visual pieces: the rupee-note hero, rubber stamps and the cheque. */
import { contactPickerSupported, formatMobile, normalizeMobile, pickContact, whatsappUrl } from '../contacts.js';
import { el, field } from '../dom.js';
import { amountInWords, formatDate, formatINR, todayISO } from '../format.js';
import { countUp } from '../motion.js';

/** A serial number in the style printed on rupee notes, derived from the amount. */
function serialFor(amount) {
  return `7HB ${String(Math.round(amount * 7919) % 1_000_000).padStart(6, '0')}`;
}

/**
 * The hero amount, presented as a rupee note with guilloché, watermark and thread.
 * @param {{ label: string, amount: number, footer?: Node | string, morph?: string | null, issuer?: string }} options
 */
export function rupeeNote({ label, amount, footer, morph = null, issuer = 'हिसाब · SUPPLIER LEDGER' }) {
  const value = el('p', { class: 'note-amount' });
  if (morph) {
    // The amount flies in from the previous page, so it should arrive already counted.
    value.style.viewTransitionName = morph;
    value.textContent = formatINR(amount);
  } else {
    countUp(value, amount, { duration: 1100 });
  }
  return el(
    'section',
    { class: 'rupee-note', 'aria-label': `${label}: ${formatINR(amount)}` },
    el('span', { class: 'note-thread', 'aria-hidden': 'true' }),
    el('span', { class: 'note-watermark', 'aria-hidden': 'true' }, '₹'),
    el(
      'div',
      { class: 'note-top', 'aria-hidden': 'true' },
      el('span', { class: 'note-issuer' }, issuer),
      el('span', { class: 'note-serial' }, serialFor(amount)),
    ),
    el('p', { class: 'note-label', 'aria-hidden': 'true' }, label),
    value,
    footer ? el('p', { class: 'note-footer' }, footer) : null,
  );
}

const STAMP_TEXT = { paid: 'Paid', partial: 'Part paid', unpaid: 'Due' };

/** A rubber stamp. Colour is never the only signal: the word is always there. */
export function stamp(status) {
  return el('span', { class: `stamp stamp-${status}` }, STAMP_TEXT[status]);
}

/** The weekly payment suggestion, drawn as a cheque made out to the supplier. */
export function cheque({ payee, amount, note, href }) {
  const figure = el('span', { class: 'cheque-figure' });
  countUp(figure, amount, { duration: 800, format: (value) => `${formatINR(value)}/-` });
  return el(
    'div',
    { class: 'cheque' },
    el(
      'div',
      { class: 'cheque-top', 'aria-hidden': 'true' },
      el('span', { class: 'cheque-bank' }, 'HISAAB BANK OF BAHI'),
      el('span', { class: 'cheque-date' }, formatDate(todayISO())),
    ),
    el('p', { class: 'cheque-line' }, el('span', { class: 'cheque-key' }, 'Pay'), el('span', { class: 'cheque-payee' }, payee)),
    el('p', { class: 'cheque-line cheque-words' }, amountInWords(amount)),
    el('div', { class: 'cheque-amount-row' }, figure, el('a', { class: 'button gold', href }, 'Record this payment')),
    el('p', { class: 'cheque-note' }, note),
    el('span', { class: 'cheque-micr', 'aria-hidden': 'true' }, '000117  400002050  000042  31'),
  );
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
