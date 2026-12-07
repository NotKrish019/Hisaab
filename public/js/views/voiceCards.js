/**
 * Interactive confirmation cards and message bubbles rendered inside the voice chat.
 * Every payment or new-supplier action waits for a single explicit tap before saving.
 */
import { paymentSummary, previewPayment } from '../assistant.js';
import { formatMobile } from '../contacts.js';
import { el, field, svgIcon } from '../dom.js';
import { formatINR, todayISO } from '../format.js';
import { supplierKey } from '../ledger.js';
import { prefetchSpeech, speak } from '../speech.js';
import { addPayment, getData, saveSupplier, supplierPhone } from '../store.js';
import { MODE_LABELS, PAYMENT_MODES, cleanAmount } from '../validate.js';
import { phoneField, whatsappLink } from './components.js';

const CHECK_LABELS = {
  checking: 'Double-checking with a closer listen…',
  confirmed: '✓ Double-checked',
  corrected: 'Corrected after a closer listen',
};

export function draftFrom(understood) {
  return {
    supplierKey: understood.supplier ? supplierKey(understood.supplier.name) : '',
    amount: understood.amount,
    mode: understood.mode,
    date: understood.date,
  };
}

const PAYMENT_INTENTS = new Set(['record_payment', 'make_payment']);

/** The parts of a reading that decide what happens: for payments, also how and when. */
const meaningOf = (reading) => {
  const core = [reading.intent, reading.supplier?.key, reading.amount, reading.newSupplier?.name ?? ''];
  return PAYMENT_INTENTS.has(reading.intent) ? [...core, reading.mode, reading.date, reading.upiApp] : core;
};

/** True when two readings would produce the same payment or the same question. */
export function sameMeaning(a, b) {
  const [left, right] = [meaningOf(a), meaningOf(b)];
  return left.length === right.length && left.every((part, i) => part === right[i]);
}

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
  if (!payment) return language === 'hi' ? 'Supplier aur amount chuniye.' : 'Choose the supplier and amount.';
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

  const hi = message.language === 'hi';
  const form = draftCard({
    message,
    ctx,
    label: 'Confirm payment',
    title: hi ? 'Payment likh doon?' : 'Record this payment?',
    fields: [
      el('div', { class: 'grid-2' }, field({ label: 'Supplier', control: fields.supplier }), field({ label: 'Amount (₹)', control: fields.amount })),
      el('div', { class: 'grid-2' }, field({ label: 'Paid by', control: fields.mode }), field({ label: 'Date', control: fields.date })),
    ],
    summary,
    save,
    cancelText: hi ? 'Theek hai, payment nahi likha.' : 'Okay, nothing was saved.',
    onInput: refresh,
    onSubmit,
  });
  refresh();
  return form;
}

/* ---------- New-supplier card ---------- */

/** The hint under the new-supplier card. */
export function supplierHint({ badNumber, similarName, hasPhone }, hi) {
  if (badNumber) return hi ? '10 digit ka mobile number daaliye.' : 'Enter a 10-digit mobile number.';
  if (similarName) {
    return hi
      ? `Kya yeh ${similarName} hi hai? Wo pehle se khate mein hai.`
      : `Is this ${similarName}? That supplier is already in the khata.`;
  }
  if (hasPhone) {
    return hi
      ? 'Har payment ke baad WhatsApp seedha isi number ki chat kholega.'
      : 'After each payment, WhatsApp opens this supplier’s chat directly.';
  }
  return hi ? 'Number daal denge to WhatsApp seedha unki chat kholega.' : 'Add a number so WhatsApp opens their chat directly.';
}

/** The reply once a supplier is added, suggesting what to say next. */
export function supplierSavedText(record, hi) {
  const number = record.phone ? ` (${formatMobile(record.phone)})` : '';
  const short = record.name.split(' ')[0];
  return hi
    ? `${record.name}${number} khate mein jud gaya. Kya abhi koi payment ya bill likhna hai? Aise bhi bol sakte hain: "${short} ko 5000 diye".`
    : `${record.name}${number} is in the khata. Record a payment or a bill now? You can also say "Paid 5000 to ${short}".`;
}

/** After a supplier is added: record a payment to them, or scan their bill. */
function supplierFollowUp(message, ctx, remember) {
  const hi = message.language === 'hi';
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
    el('button', { type: 'button', class: 'button small', onClick: recordPayment }, hi ? 'Payment likho' : 'Record a payment'),
    el('a', { class: 'button ghost small', href: '#/add' }, hi ? 'Bill scan karo' : 'Scan a bill'),
  );
}

/** Confirm card for "add a new supplier". Nothing is saved without a tap. */
function supplierCard(message, ctx, { remember, onSupplierSaved }) {
  const hi = message.language === 'hi';
  if (isSettled(message)) return settledBubble(message, supplierFollowUp(message, ctx, remember));

  const name = el('input', { type: 'text', required: true, maxlength: '120', autocomplete: 'off', value: message.draft.name });
  const phone = phoneField({
    value: message.draft.phone,
    onPicked: (contact) => {
      if (!name.value.trim() && contact.name) name.value = contact.name;
    },
  });
  const summary = el('p', { class: 'draft-summary', 'aria-live': 'polite' });
  const save = el('button', { type: 'submit', class: 'button small' }, hi ? 'Supplier jodo' : 'Add supplier');
  const refresh = () => {
    message.draft = { name: name.value, phone: phone.input.value };
    const badNumber = Boolean(phone.input.value.trim()) && !phone.read();
    save.disabled = !name.value.trim() || badNumber;
    summary.textContent = supplierHint({ badNumber, similarName: message.similar?.name, hasPhone: Boolean(phone.read()) }, hi);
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
    Object.assign(message, { status: 'saved', savedKey: record.key, resultText: supplierSavedText(record, hi) });
    ctx.toast(hi ? `${record.name} jud gaya.` : `${record.name} added.`);
    ctx.refresh();
  };

  const form = draftCard({
    message,
    ctx,
    label: 'Confirm new supplier',
    title: hi ? 'Naya supplier jod doon?' : 'Add this supplier?',
    fields: [field({ label: 'Supplier name', control: name }), phone.wrap],
    summary,
    save,
    cancelText: hi ? 'Theek hai, supplier nahi joda.' : 'Okay, no supplier was added.',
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
