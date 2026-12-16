/**
 * Interactive confirmation cards and message bubbles rendered inside the voice chat.
 * Every payment or new-supplier action waits for a single explicit tap before saving.
 */
import { paymentSummary, previewPayment } from '../assistant.js';
import { el, field, svgIcon } from '../dom.js';
import { formatINR, todayISO } from '../format.js';
import { prefetchSpeech, speak } from '../speech.js';
import { addPayment, getData, saveSupplier, supplierPhone } from '../store.js';
import { say } from '../i18n.js';
import { MODE_LABELS, PAYMENT_MODES, cleanAmount } from '../validate.js';
import { supplierHint, supplierSavedText } from '../messages.js';
import { phoneField, whatsappLink } from './components.js';

const CHECK_LABELS = {
  checking: 'Double-checking with a closer listen…',
  confirmed: '✓ Double-checked',
  corrected: 'Corrected after a closer listen',
};

function checkBadge(message) {
  const state = message.checking ? 'checking' : message.checked;
  return state ? el('p', { class: `check-badge is-${state}` }, CHECK_LABELS[state]) : null;
}

const isSettled = (message) => message.status === 'saved' || message.status === 'cancelled';

/** The card once it is saved or cancelled: a tick (when saved), its text and any follow-up. */
function settledBubble(message, followUp) {
  const saved = message.status === 'saved';
  return el(
    'div',
    { class: `bubble assistant ${saved ? 'is-saved' : 'is-muted'}` },
    saved ? el('span', { class: 'saved-tick', 'aria-hidden': 'true' }, '✓') : null,
    el('span', {}, message.resultText, saved ? followUp : null),
  );
}

/** A confirmation card: title, double-check badge, fields, a live summary, Save and Cancel. */
function draftCard({ message, label, title, fields, summary, save, cancelText, ctx, onInput, onSubmit }) {
  const cancel = el(
    'button',
    {
      type: 'button',
      class: 'button ghost small',
      onClick: () => {
        message.status = 'cancelled';
        message.resultText = cancelText;
        ctx.refresh();
      },
    },
    'Cancel',
  );
  const edited = () => {
    message.edited = true; // never overwrite what the shopkeeper typed
    onInput();
  };
  return el(
    'form',
    { class: 'bubble assistant draft-card', 'aria-label': label, onInput: edited, onChange: edited, onSubmit },
    el('p', { class: 'draft-title' }, title),
    checkBadge(message),
    ...fields,
    summary,
    el('div', { class: 'row' }, save, cancel),
  );
}

/* ---------- Payment card ---------- */

function paymentFields(draft, ledgers) {
  return {
    supplier: el(
      'select',
      { required: true },
      el('option', { value: '' }, 'Choose supplier…'),
      ledgers.map((ledger) => el('option', { value: ledger.key, selected: ledger.key === draft.supplierKey }, ledger.name)),
    ),
    amount: el('input', { type: 'number', inputmode: 'decimal', min: '1', step: 'any', value: draft.amount ?? '' }),
    mode: el('select', {}, PAYMENT_MODES.map((value) => el('option', { value, selected: value === draft.mode }, MODE_LABELS[value]))),
    date: el('input', { type: 'date', value: draft.date, max: todayISO() }),
  };
}

/** What the payment would do, or what is still missing. */
export function paymentDraftSummary(payment, language) {
  if (!payment) return say(language, 'Choose the supplier and amount.', 'Supplier aur amount chuniye.', 'सप्लायर और रकम चुनिए।');
  return paymentSummary(payment, previewPayment(getData(), payment.supplierName, payment.amount, payment.date), language);
}

/** Editable confirm card for a spoken payment. Nothing is saved without a tap. */
function paymentCard(message, ctx, ledgers) {
  if (isSettled(message)) {
    const share = message.payment
      ? el(
          'span',
          { class: 'share-row' },
          whatsappLink(message.payment, message.language, 'Tell the supplier on WhatsApp', supplierPhone(message.payment.supplierName)),
        )
      : null;
    return settledBubble(message, share);
  }

  const fields = paymentFields(message.draft, ledgers);
  const summary = el('p', { class: 'draft-summary', 'aria-live': 'polite' });
  const save = el('button', { type: 'submit', class: 'button small' }, 'Save payment');

  /** The payment as entered, or null while the supplier, amount or date is missing. */
  const current = () => {
    const ledger = ledgers.find((item) => item.key === fields.supplier.value);
    const amount = cleanAmount(fields.amount.value);
    const date = fields.date.value;
    return ledger && amount && date ? { supplierName: ledger.name, amount, mode: fields.mode.value, date } : null;
  };
  const refresh = () => {
    message.draft = { supplierKey: fields.supplier.value, amount: cleanAmount(fields.amount.value), mode: fields.mode.value, date: fields.date.value };
    const payment = current();
    save.disabled = !payment;
    summary.textContent = paymentDraftSummary(payment, message.language);
  };
  const onSubmit = (event) => {
    event.preventDefault();
    const payment = current();
    if (!payment) return;
    const result = addPayment({ ...payment, note: 'Voice entry' });
    if (!result.ok) {
      summary.textContent = result.errors.join(' ');
      return;
    }
    Object.assign(message, { status: 'saved', resultText: `Saved. ${summary.textContent}`, payment });
    ctx.toast(`${formatINR(payment.amount)} paid to ${payment.supplierName}.`);
    ctx.refresh();
  };

  const lang = message.language;
  const form = draftCard({
    message,
    ctx,
    label: 'Confirm payment',
    title: say(lang, 'Record this payment?', 'Payment likh doon?', 'भुगतान लिख दूं?'),
    fields: [
      el('div', { class: 'grid-2' }, field({ label: 'Supplier', control: fields.supplier }), field({ label: 'Amount (₹)', control: fields.amount })),
      el('div', { class: 'grid-2' }, field({ label: 'Paid by', control: fields.mode }), field({ label: 'Date', control: fields.date })),
    ],
    summary,
    save,
    cancelText: say(lang, 'Okay, nothing was saved.', 'Theek hai, payment nahi likha.', 'ठीक है, भुगतान नहीं लिखा।'),
    onInput: refresh,
    onSubmit,
  });
  refresh();
  return form;
}

/* ---------- New-supplier card ---------- */

/** After a supplier is added: record a payment to them, or scan their bill. */
function supplierFollowUp(message, ctx, remember) {
  const lang = message.language;
  const recordPayment = () => {
    remember({
      role: 'assistant',
      kind: 'payment',
      language: message.language,
      status: 'pending',
      draft: { supplierKey: message.savedKey, amount: null, mode: 'cash', date: todayISO() },
    });
    ctx.refresh();
  };
  return el(
    'span',
    { class: 'follow-up row' },
    el('button', { type: 'button', class: 'button small', onClick: recordPayment }, say(lang, 'Record a payment', 'Payment likho', 'भुगतान लिखें')),
    el('a', { class: 'button ghost small', href: '#/add' }, say(lang, 'Scan a bill', 'Bill scan karo', 'बिल स्कैन करें')),
  );
}

/** Confirm card for "add a new supplier". Nothing is saved without a tap. */
function supplierCard(message, ctx, { remember, onSupplierSaved }) {
  const lang = message.language;
  if (isSettled(message)) return settledBubble(message, supplierFollowUp(message, ctx, remember));

  const name = el('input', { type: 'text', required: true, maxlength: '120', autocomplete: 'off', value: message.draft.name });
  const phone = phoneField({
    value: message.draft.phone,
    onPicked: (contact) => {
      if (!name.value.trim() && contact.name) name.value = contact.name;
    },
  });
  const summary = el('p', { class: 'draft-summary', 'aria-live': 'polite' });
  const save = el('button', { type: 'submit', class: 'button small' }, say(lang, 'Add supplier', 'Supplier jodo', 'सप्लायर जोड़ें'));
  const refresh = () => {
    message.draft = { name: name.value, phone: phone.input.value };
    const badNumber = Boolean(phone.input.value.trim()) && !phone.read();
    save.disabled = !name.value.trim() || badNumber;
    summary.textContent = supplierHint({ badNumber, similarName: message.similar?.name, hasPhone: Boolean(phone.read()) }, lang);
  };
  const onSubmit = (event) => {
    event.preventDefault();
    const result = saveSupplier({ name: name.value, phone: phone.read() });
    if (!result.ok) {
      summary.textContent = result.errors.join(' ');
      return;
    }
    const { record } = result;
    onSupplierSaved(record.key);
    Object.assign(message, { status: 'saved', savedKey: record.key, resultText: supplierSavedText(record, lang) });
    ctx.toast(`${record.name} added.`);
    ctx.refresh();
  };

  const form = draftCard({
    message,
    ctx,
    label: 'Confirm new supplier',
    title: say(lang, 'Add this supplier?', 'Naya supplier jod doon?', 'नया सप्लायर जोड़ दूं?'),
    fields: [field({ label: 'Supplier name', control: name }), phone.wrap],
    summary,
    save,
    cancelText: say(lang, 'Okay, no supplier was added.', 'Theek hai, supplier nahi joda.', 'ठीक है, सप्लायर नहीं जोड़ा।'),
    onInput: refresh,
    onSubmit,
  });
  refresh();
  return form;
}

/* ---------- Answers ---------- */

function speakButton(message, ctx) {
  if (!ctx.ttsEnabled && !globalThis.speechSynthesis) return null;
  return el(
    'button',
    {
      type: 'button',
      class: 'speak-button',
      'aria-label': 'Read this answer aloud',
      'aria-pressed': 'false',
      onClick: (event) => speak(message.text, message.language, { ttsEnabled: ctx.ttsEnabled, button: event.currentTarget }),
    },
    svgIcon(['M11 5L6 9H3v6h3l5 4z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M18 6a8.5 8.5 0 0 1 0 12']),
  );
}

function answerBubble(message, ctx) {
  if (ctx.ttsEnabled && !message.checking && message.text) prefetchSpeech(message.text, message.language);
  const payLink = message.payNav
    ? el('span', { class: 'share-row' }, el('a', { class: 'button small', href: message.payNav }, 'Open pay screen →'))
    : null;
  return el('div', { class: 'bubble assistant' }, el('span', {}, message.text, checkBadge(message), payLink), speakButton(message, ctx));
}

/** Renders a user bubble, payment/supplier confirmation card, or speakable answer bubble. */
export function renderChatMessage(message, ctx, ledgers, hooks) {
  if (message.role === 'user') {
    return el('li', { class: 'chat-row user' }, el('p', { class: 'bubble user' }, message.text));
  }
  if (message.kind === 'payment') return el('li', { class: 'chat-row' }, paymentCard(message, ctx, ledgers));
  if (message.kind === 'supplier') return el('li', { class: 'chat-row' }, supplierCard(message, ctx, hooks));
  return el('li', { class: 'chat-row' }, answerBubble(message, ctx));
}
