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

/** True when two readings would produce the same payment or the same question. */
export function sameMeaning(a, b) {
  return (
    a.intent === b.intent &&
    a.supplier?.key === b.supplier?.key &&
    a.amount === b.amount &&
    (a.newSupplier?.name ?? '') === (b.newSupplier?.name ?? '') &&
    (!['record_payment', 'make_payment'].includes(a.intent) || (a.mode === b.mode && a.date === b.date && a.upiApp === b.upiApp))
  );
}

function checkBadge(message) {
  const state = message.checking ? 'checking' : message.checked;
  return state ? el('p', { class: `check-badge is-${state}` }, CHECK_LABELS[state]) : null;
}

/** Editable confirm card for a spoken payment. Nothing is saved without a tap. */
function paymentCard(message, ctx, ledgers) {
  const draft = message.draft;
  if (message.status === 'saved' || message.status === 'cancelled') {
    return el(
      'div',
      { class: `bubble assistant ${message.status === 'saved' ? 'is-saved' : 'is-muted'}` },
      message.status === 'saved' ? el('span', { class: 'saved-tick', 'aria-hidden': 'true' }, '✓') : null,
      el(
        'span',
        {},
        message.resultText,
        message.status === 'saved' && message.payment
          ? el(
              'span',
              { class: 'share-row' },
              whatsappLink(message.payment, message.language, 'Tell the supplier on WhatsApp', supplierPhone(message.payment.supplierName)),
            )
          : null,
      ),
    );
  }

  const supplier = el(
    'select',
    { required: true },
    el('option', { value: '' }, 'Choose supplier…'),
    ledgers.map((ledger) => el('option', { value: ledger.key, selected: ledger.key === draft.supplierKey }, ledger.name)),
  );
  const amount = el('input', { type: 'number', inputmode: 'decimal', min: '1', step: 'any', value: draft.amount ?? '' });
  const mode = el('select', {}, PAYMENT_MODES.map((value) => el('option', { value, selected: value === draft.mode }, MODE_LABELS[value])));
  const date = el('input', { type: 'date', value: draft.date, max: todayISO() });
  const summary = el('p', { class: 'draft-summary', 'aria-live': 'polite' });
  const save = el('button', { type: 'submit', class: 'button small' }, 'Save payment');

  const current = () => {
    const ledger = ledgers.find((item) => item.key === supplier.value);
    return { ledger, amount: cleanAmount(amount.value), mode: mode.value, date: date.value };
  };
  const refresh = () => {
    const { ledger, amount: value, mode: modeValue, date: dateValue } = current();
    message.draft = { supplierKey: supplier.value, amount: value, mode: modeValue, date: dateValue };
    save.disabled = !ledger || !value || !dateValue;
    summary.textContent = ledger && value && dateValue
      ? paymentSummary(
          { supplierName: ledger.name, amount: value, mode: modeValue, date: dateValue },
          previewPayment(getData(), ledger.name, value, dateValue),
          message.language,
        )
      : message.language === 'hi' ? 'Supplier aur amount chuniye.' : 'Choose the supplier and amount.';
  };

  const form = el(
    'form',
    {
      class: 'bubble assistant draft-card',
      'aria-label': 'Confirm payment',
      onInput: () => {
        message.edited = true; // never overwrite what the shopkeeper typed
        refresh();
      },
      onChange: () => {
        message.edited = true;
        refresh();
      },
      onSubmit: (event) => {
        event.preventDefault();
        const { ledger, amount: value, mode: modeValue, date: dateValue } = current();
        if (!ledger || !value) return;
        const result = addPayment({ supplierName: ledger.name, amount: value, mode: modeValue, date: dateValue, note: 'Voice entry' });
        if (!result.ok) {
          summary.textContent = result.errors.join(' ');
          return;
        }
        message.status = 'saved';
        message.resultText = `Saved. ${summary.textContent}`;
        message.payment = { supplierName: ledger.name, amount: value, mode: modeValue, date: dateValue };
        ctx.toast(`${formatINR(value)} paid to ${ledger.name}.`);
        ctx.refresh();
      },
    },
    el('p', { class: 'draft-title' }, message.language === 'hi' ? 'Payment likh doon?' : 'Record this payment?'),
    checkBadge(message),
    el('div', { class: 'grid-2' }, field({ label: 'Supplier', control: supplier }), field({ label: 'Amount (₹)', control: amount })),
    el('div', { class: 'grid-2' }, field({ label: 'Paid by', control: mode }), field({ label: 'Date', control: date })),
    summary,
    el(
      'div',
      { class: 'row' },
      save,
      el(
        'button',
        {
          type: 'button',
          class: 'button ghost small',
          onClick: () => {
            message.status = 'cancelled';
            message.resultText = message.language === 'hi' ? 'Theek hai, payment nahi likha.' : 'Okay, nothing was saved.';
            ctx.refresh();
          },
        },
        'Cancel',
      ),
    ),
  );
  refresh();
  return form;
}

/** Confirm card for "add a new supplier". Nothing is saved without a tap. */
function supplierCard(message, ctx, { remember, onSupplierSaved }) {
  const hi = message.language === 'hi';
  const draft = message.draft;
  if (message.status === 'saved' || message.status === 'cancelled') {
    const saved = message.status === 'saved';
    return el(
      'div',
      { class: `bubble assistant ${saved ? 'is-saved' : 'is-muted'}` },
      saved ? el('span', { class: 'saved-tick', 'aria-hidden': 'true' }, '✓') : null,
      el(
        'span',
        {},
        message.resultText,
        saved
          ? el(
              'span',
              { class: 'follow-up row' },
              el(
                'button',
                {
                  type: 'button',
                  class: 'button small',
                  onClick: () => {
                    remember({
                      role: 'assistant',
                      kind: 'payment',
                      language: message.language,
                      status: 'pending',
                      draft: { supplierKey: message.savedKey, amount: null, mode: 'cash', date: todayISO() },
                    });
                    ctx.refresh();
                  },
                },
                hi ? 'Payment likho' : 'Record a payment',
              ),
              el('a', { class: 'button ghost small', href: '#/add' }, hi ? 'Bill scan karo' : 'Scan a bill'),
            )
          : null,
      ),
    );
  }

  const name = el('input', { type: 'text', required: true, maxlength: '120', autocomplete: 'off', value: draft.name });
  const phone = phoneField({
    value: draft.phone,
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
    if (badNumber) {
      summary.textContent = hi ? '10 digit ka mobile number daaliye.' : 'Enter a 10-digit mobile number.';
    } else if (message.similar) {
      summary.textContent = hi
        ? `Kya yeh ${message.similar.name} hi hai? Wo pehle se khate mein hai.`
        : `Is this ${message.similar.name}? That supplier is already in the khata.`;
    } else if (phone.read()) {
      summary.textContent = hi
        ? 'Har payment ke baad WhatsApp seedha isi number ki chat kholega.'
        : 'After each payment, WhatsApp opens this supplier’s chat directly.';
    } else {
      summary.textContent = hi
        ? 'Number daal denge to WhatsApp seedha unki chat kholega.'
        : 'Add a number so WhatsApp opens their chat directly.';
    }
  };

  const form = el(
    'form',
    {
      class: 'bubble assistant draft-card',
      'aria-label': 'Confirm new supplier',
      onInput: () => {
        message.edited = true;
        refresh();
      },
      onSubmit: (event) => {
        event.preventDefault();
        const result = saveSupplier({ name: name.value, phone: phone.read() });
        if (!result.ok) {
          summary.textContent = result.errors.join(' ');
          return;
        }
        const { record } = result;
        onSupplierSaved(record.key);
        message.status = 'saved';
        message.savedKey = record.key;
        const number = record.phone ? ` (${formatMobile(record.phone)})` : '';
        const short = record.name.split(' ')[0];
        message.resultText = hi
          ? `${record.name}${number} khate mein jud gaya. Kya abhi koi payment ya bill likhna hai? Aise bhi bol sakte hain: "${short} ko 5000 diye".`
          : `${record.name}${number} is in the khata. Record a payment or a bill now? You can also say "Paid 5000 to ${short}".`;
        ctx.toast(hi ? `${record.name} jud gaya.` : `${record.name} added.`);
        ctx.refresh();
      },
    },
    el('p', { class: 'draft-title' }, hi ? 'Naya supplier jod doon?' : 'Add this supplier?'),
    checkBadge(message),
    field({ label: 'Supplier name', control: name }),
    phone.wrap,
    summary,
    el(
      'div',
      { class: 'row' },
      save,
      el(
        'button',
        {
          type: 'button',
          class: 'button ghost small',
          onClick: () => {
            message.status = 'cancelled';
            message.resultText = hi ? 'Theek hai, supplier nahi joda.' : 'Okay, no supplier was added.';
            ctx.refresh();
          },
        },
        'Cancel',
      ),
    ),
  );
  refresh();
  return form;
}

/** Renders a user bubble, payment/supplier confirmation card, or speakable answer bubble. */
export function renderChatMessage(message, ctx, ledgers, hooks) {
  if (message.role === 'user') {
    return el('li', { class: 'chat-row user' }, el('p', { class: 'bubble user' }, message.text));
  }
  if (message.kind === 'payment') return el('li', { class: 'chat-row' }, paymentCard(message, ctx, ledgers));
  if (message.kind === 'supplier') return el('li', { class: 'chat-row' }, supplierCard(message, ctx, hooks));
  if (ctx.ttsEnabled && !message.checking && message.text) prefetchSpeech(message.text, message.language);
  return el(
    'li',
    { class: 'chat-row' },
    el(
      'div',
      { class: 'bubble assistant' },
      el(
        'span',
        {},
        message.text,
        checkBadge(message),
        message.payNav
          ? el('span', { class: 'share-row' }, el('a', { class: 'button small', href: message.payNav }, 'Open pay screen →'))
          : null,
      ),
      ctx.ttsEnabled || globalThis.speechSynthesis
        ? el(
            'button',
            {
              type: 'button',
              class: 'speak-button',
              'aria-label': 'Read this answer aloud',
              'aria-pressed': 'false',
              onClick: (event) => speak(message.text, message.language, { ttsEnabled: ctx.ttsEnabled, button: event.currentTarget }),
            },
            svgIcon([
              'M11 5L6 9H3v6h3l5 4z',
              'M15.5 8.5a5 5 0 0 1 0 7',
              'M18 6a8.5 8.5 0 0 1 0 12',
            ]),
          )
        : null,
    ),
  );
}
