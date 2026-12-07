/**
 * Pay a supplier.
 *
 * The screen shows exactly how the amount settles the supplier's bills,
 * oldest first (cleared, part-paid, or still waiting). Cash is saved at once;
 * UPI hands the amount to the phone's UPI app, and when the shopkeeper comes
 * back the app asks whether it went through before writing it in the khata.
 * Either way, a WhatsApp message to the supplier is one tap away.
 */
import { UPI_APP_NAMES, formatMobile, normalizeUpiId, parseUpiQr, upiPayUrl } from '../contacts.js';
import { el, field, svgIcon } from '../dom.js';
import { formatDate, formatINR, todayISO } from '../format.js';
import { t } from '../i18n.js';
import { allocatePayment, amountToClear, buildLedgers, supplierKey } from '../ledger.js';
import {
  addPayment, clearPendingUpi, findSupplier, getData, getPendingUpi, saveSupplier, setPendingUpi,
} from '../store.js';
import { PAYMENT_MODES, cleanAmount, cleanText } from '../validate.js';
import { stamp, whatsappLink } from './components.js';

const MODE_OPTIONS = {
  cash: {
    paths: ['M3 7h18v10H3z', 'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', 'M6 10h.01M18 14h.01'],
    label: 'Cash',
    hint: 'Handed over in person',
  },
  upi: {
    paths: ['M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M10 17h4'],
    label: 'UPI',
    hint: 'PhonePe, Google Pay, Paytm…',
  },
  cheque: {
    paths: ['M4 6h16v12H4z', 'M8 10h8', 'M8 14h5'],
    label: 'Cheque',
    hint: '',
  },
  bank: {
    paths: ['M3 10h18', 'M5 10v8', 'M9 10v8', 'M15 10v8', 'M19 10v8', 'M2 20h20', 'M12 3l9 5H3z'],
    label: 'Bank transfer',
    hint: 'NEFT / IMPS',
  },
};
const UPI_APPS = Object.keys(UPI_APP_NAMES);
const qrSupported = () => typeof globalThis.BarcodeDetector === 'function';

/* ---------- Bill-by-bill split ---------- */

function splitRows(ledger, amount, onPickBill) {
  const plan = allocatePayment(ledger, amount ?? 0);
  if (!plan.rows.length) {
    return el(
      'p',
      { class: 'split-empty' },
      ledger.advance > 0
        ? `No bills due. ${formatINR(ledger.advance)} is already with them as advance; this adds to it.`
        : 'No bills due. This payment will be kept as advance against the next bill.',
    );
  }
  const rows = plan.rows.map((row) => {
    const { bill } = row;
    const outcome = {
      cleared: el('span', { class: 'split-outcome is-cleared' }, '✓ Cleared'),
      partial: el('span', { class: 'split-outcome is-partial' }, `${formatINR(row.dueAfter)} still due`),
      untouched: el('span', { class: 'split-outcome is-waiting' }, 'Waiting'),
    }[row.result];
    return el(
      'li',
      { class: `split-row is-${row.result}` },
      el(
        'button',
        {
          type: 'button',
          class: 'split-pick',
          onClick: () => onPickBill(amountToClear(ledger, bill.id)),
        },
        el('span', { class: 'split-date' }, formatDate(bill.billDate).replace(/ \d{4}$/, '')),
        el(
          'span',
          { class: 'split-text' },
          el('span', { class: 'split-title' }, bill.billNumber ? `Bill ${bill.billNumber}` : 'Bill'),
          el('span', { class: 'split-meta' }, `Due ${formatINR(row.dueBefore)}${row.applied > 0 ? ` · this pays ${formatINR(row.applied)}` : ''}`),
        ),
        outcome,
        el('span', { class: 'visually-hidden' }, ` — pay ${formatINR(amountToClear(ledger, bill.id))} to clear up to this bill`),
      ),
    );
  });
  const footer = plan.dueAfter > 0
    ? `After this: ${plan.clearedCount ? `${plan.clearedCount} bill${plan.clearedCount === 1 ? '' : 's'} cleared, ` : ''}${formatINR(plan.dueAfter)} still due.`
    : `After this: every bill cleared${plan.advance > 0 ? `, ${formatINR(plan.advance)} kept as advance` : ''}.`;
  return el(
    'div',
    {},
    el('ol', { class: 'split-list' }, rows),
    el('p', { class: 'split-footer', 'aria-live': 'polite' }, footer),
    el('p', { class: 'split-hint' }, 'Tap a bill to pay exactly up to it.'),
  );
}

/* ---------- Finished: receipt + WhatsApp ---------- */

/** How it was paid, for the receipt: "UPI · PhonePe", "Cash". */
function paidWith(payment) {
  if (payment.mode !== 'upi') return MODE_OPTIONS[payment.mode].label;
  return payment.upiApp && payment.upiApp !== 'any' ? `UPI · ${UPI_APP_NAMES[payment.upiApp]}` : 'UPI';
}

/** What the payment did to the account: bills cleared, what is still due, or the advance kept. */
export function paymentOutcome(plan) {
  if (plan.dueAfter <= 0) return `All bills cleared${plan.advance > 0 ? `, ${formatINR(plan.advance)} kept as advance` : ''}.`;
  const cleared = plan.clearedCount ? `${plan.clearedCount} bill${plan.clearedCount === 1 ? '' : 's'} cleared. ` : '';
  return `${cleared}${formatINR(plan.dueAfter)} still due.`;
}

function receipt(payment, plan) {
  const reference = payment.reference ? ` · Ref ${payment.reference}` : '';
  return el(
    'section',
    { class: 'receipt enter', 'aria-label': 'Payment receipt' },
    stamp('paid'),
    el('p', { class: 'receipt-amount' }, formatINR(payment.amount)),
    el('p', { class: 'receipt-line' }, `to ${payment.supplierName}`),
    el('p', { class: 'receipt-line muted' }, `${paidWith(payment)} · ${formatDate(payment.date)}${reference}`),
    el('p', { class: 'receipt-result' }, paymentOutcome(plan)),
  );
}

/** Send the payment message to the supplier on WhatsApp (their chat directly when linked). */
function tellSupplierPanel(payment) {
  const phone = findSupplier(payment.supplierName)?.phone ?? '';
  const key = supplierKey(payment.supplierName);
  return el(
    'section',
    { class: 'panel stack enter', 'aria-labelledby': 'tell-heading' },
    el('h2', { id: 'tell-heading' }, 'Tell the supplier'),
    el(
      'p',
      { class: 'small muted' },
      phone
        ? `Opens your WhatsApp chat with ${formatMobile(phone)}, message ready to send.`
        : 'WhatsApp will ask which contact to send it to. Link their number on the supplier page to skip this next time.',
    ),
    el('div', { class: 'whatsapp-cta' }, whatsappLink(payment, 'hi', `Send to ${payment.supplierName} on WhatsApp`, phone)),
    el(
      'div',
      { class: 'row' },
      el('a', { class: 'button', href: `#/supplier/${encodeURIComponent(key)}` }, 'Done'),
      el('a', { class: 'button ghost', href: '#/pay' }, 'Pay someone else'),
    ),
  );
}

function renderDone(view, ctx, { payment, ledgerBefore }) {
  view.replaceChildren(
    el('p', { class: 'eyebrow' }, 'Jama · Payment'),
    el('h1', { tabindex: '-1', class: 'display' }, t('paySavedHeading')),
    receipt(payment, allocatePayment(ledgerBefore, payment.amount)),
    tellSupplierPanel(payment),
  );
  view.querySelector('h1').focus();
  ctx.toast(`${formatINR(payment.amount)} to ${payment.supplierName} saved.`);
}

/** Writes the payment, then shows the receipt. */
function savePayment(view, ctx, ledgers, details) {
  const ledgerBefore = ledgers.find((ledger) => ledger.key === supplierKey(details.supplierName));
  const note = [
    details.mode === 'upi' ? `UPI${details.upiApp && details.upiApp !== 'any' ? ` via ${UPI_APP_NAMES[details.upiApp]}` : ''}` : '',
    details.reference ? `Ref ${details.reference}` : '',
    details.note,
  ].filter(Boolean).join(' · ');
  const result = addPayment({ supplierName: details.supplierName, amount: details.amount, date: details.date, mode: details.mode, note });
  if (!result.ok) return result;
  renderDone(view, ctx, { payment: { ...details, amount: result.record.amount }, ledgerBefore });
  return result;
}

/* ---------- Back from the UPI app ---------- */

function pendingPanel(view, ctx, ledgers, pending) {
  const reference = el('input', {
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'off',
    maxlength: '22',
    placeholder: 'Optional, e.g. 433512345678',
  });
  const error = el('p', { class: 'field-error', role: 'alert' });
  const appName = pending.upiApp && pending.upiApp !== 'any' ? UPI_APP_NAMES[pending.upiApp] : 'your UPI app';
  return el(
    'section',
    { class: 'panel pending-upi stack enter', 'aria-labelledby': 'pending-heading' },
    el('p', { class: 'eyebrow' }, 'Waiting for UPI'),
    el('h2', { id: 'pending-heading' }, `Did ${formatINR(pending.amount)} reach ${pending.supplierName}?`),
    el('p', { class: 'small muted' }, `Finish the payment in ${appName}, then come back here. UPI apps don’t tell websites the result, so please confirm it yourself.`),
    field({ label: 'UPI reference / UTR (from the success screen)', control: reference }),
    error,
    el(
      'div',
      { class: 'row' },
      el(
        'button',
        {
          type: 'button',
          class: 'button',
          onClick: () => {
            const result = savePayment(view, ctx, ledgers, { ...pending, reference: cleanText(reference.value, 22).replace(/\s+/g, '') });
            if (!result.ok) {
              error.textContent = result.errors.join(' ');
              return;
            }
            clearPendingUpi();
          },
        },
        '✓ Yes, payment done',
      ),
      el('a', { class: 'button ghost', href: pending.url, rel: 'noopener' }, `Open ${appName} again`),
      el(
        'button',
        {
          type: 'button',
          class: 'button ghost',
          onClick: () => {
            clearPendingUpi();
            ctx.toast('Okay, nothing was saved.');
            ctx.refresh();
          },
        },
        'It failed / cancel',
      ),
    ),
  );
}

/* ---------- The pay screen ---------- */

/** The supplier to preselect: the one asked for, else the first who is owed money. */
function initialSupplierKey(ledgers, requested) {
  if (ledgers.some((ledger) => ledger.key === requested)) return requested;
  return ledgers.find((ledger) => ledger.balanceDue > 0)?.key ?? ledgers[0].key;
}

/** One-tap amounts: what is owed, and that rounded up to the next ₹500. */
function quickAmounts(ledger) {
  if (!ledger || ledger.balanceDue <= 0) return [];
  const round = Math.ceil(ledger.balanceDue / 500) * 500;
  const choices = [[`Full due ${formatINR(ledger.balanceDue)}`, ledger.balanceDue]];
  if (round !== ledger.balanceDue) choices.push([`Round ${formatINR(round)}`, round]);
  return choices;
}

function submitLabel(mode, money, upiApp) {
  if (!mode) return 'Choose cash or UPI above';
  if (mode === 'cash') return `Cash given · save ${money}`;
  if (mode === 'upi') return `Pay ${money} with ${upiApp === 'any' ? 'UPI' : UPI_APP_NAMES[upiApp]}`;
  return `Save ${money} payment`;
}

/** Payment method: a big choice, preset when it was spoken. */
function createModePicker(requestedMode) {
  const inputs = PAYMENT_MODES.map((mode) =>
    el('input', { type: 'radio', name: 'pay-mode', value: mode, class: 'visually-hidden', id: `pay-mode-${mode}`, checked: mode === requestedMode }),
  );
  const cards = el(
    'fieldset',
    { class: 'mode-choice' },
    el('legend', {}, 'How are you paying?'),
    el('div', { class: 'mode-grid' }, inputs.map((input) => {
      const option = MODE_OPTIONS[input.value];
      return el(
        'label',
        { class: 'mode-card', for: input.id },
        input,
        el('span', { class: 'mode-icon', 'aria-hidden': 'true' }, svgIcon(option.paths)),
        el('span', { class: 'mode-label' }, option.label),
        option.hint ? el('span', { class: 'mode-hint' }, option.hint) : null,
      );
    })),
  );
  return { cards, selected: () => inputs.find((input) => input.checked)?.value ?? null };
}

/** Reads a UPI QR from a photo into the UPI ID field. */
async function readUpiQr(file, { upiId, upiNote }) {
  try {
    const codes = await new globalThis.BarcodeDetector({ formats: ['qr_code'] }).detect(await createImageBitmap(file));
    const found = codes.map((code) => parseUpiQr(code.rawValue)).find(Boolean);
    if (!found) {
      upiNote.textContent = 'No UPI QR found in that photo. Try again closer, or type the UPI ID.';
      return false;
    }
    upiId.value = found.upi;
    upiId.dataset.touched = '1';
    upiNote.textContent = found.name ? `QR belongs to: ${found.name}` : 'UPI ID read from the QR.';
    return true;
  } catch {
    upiNote.textContent = 'Could not read the QR. Type the UPI ID instead.';
    return false;
  }
}

/** UPI details: which app, and the supplier's UPI ID (typed, or scanned from their QR). */
function createUpiPanel({ initialApp, onChange }) {
  let app = initialApp;
  const upiId = el('input', { type: 'text', inputmode: 'email', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: '80', placeholder: 'e.g. radharaman@okaxis' });
  const upiNote = el('p', { class: 'field-hint', 'aria-live': 'polite' });
  upiId.addEventListener('input', () => {
    upiId.dataset.touched = '1';
  });
  const appInputs = UPI_APPS.map((name) =>
    el('input', {
      type: 'radio',
      name: 'upi-app',
      value: name,
      class: 'visually-hidden',
      checked: name === app,
      onChange: () => {
        app = name;
        onChange();
      },
    }),
  );
  const appChips = el(
    'fieldset',
    { class: 'app-choice' },
    el('legend', { class: 'upi-box-title' }, 'Pay with'),
    el('div', { class: 'app-chips' }, appInputs.map((input) => el('label', { class: 'chip app-chip' }, input, el('span', {}, UPI_APP_NAMES[input.value])))),
  );
  const qrInput = el('input', {
    type: 'file', accept: 'image/*', capture: 'environment', hidden: true, 'aria-hidden': 'true',
    onChange: async (event) => {
      const [file] = event.target.files;
      event.target.value = '';
      if (file && (await readUpiQr(file, { upiId, upiNote }))) onChange();
    },
  });
  const box = el(
    'div',
    { class: 'upi-box stack' },
    appChips,
    field({ label: 'Supplier’s UPI ID', control: upiId }),
    qrSupported() ? el('button', { type: 'button', class: 'button ghost small', onClick: () => qrInput.click() }, 'Scan their UPI QR') : null,
    qrInput,
    upiNote,
  );
  return { box, upiId, app: () => app };
}

/** The form's inputs, preset from the link (a spoken "pay Balaji 5000 by UPI" fills them in). */
function createPayFields(ledgers, params) {
  const selectedKey = initialSupplierKey(ledgers, params.get('supplier'));
  return {
    supplier: el('select', { required: true },
      ledgers.map((ledger) => el('option', { value: ledger.key, selected: ledger.key === selectedKey },
        `${ledger.name}${ledger.balanceDue > 0 ? ` (owe ${formatINR(ledger.balanceDue)})` : ''}`)),
    ),
    amount: el('input', {
      type: 'number', inputmode: 'decimal', min: '1', step: 'any', required: true, class: 'amount-input',
      value: cleanAmount(params.get('amount')) ?? '',
    }),
    date: el('input', { type: 'date', required: true, value: todayISO(), max: todayISO() }),
    note: el('input', { type: 'text', maxlength: '120', placeholder: 'e.g. Weekly payment, cheque no.' }),
    modePicker: createModePicker(PAYMENT_MODES.includes(params.get('mode')) ? params.get('mode') : null),
  };
}

/**
 * Hands a UPI payment to the phone's UPI app. Nothing is saved yet: a "did it go through?"
 * panel waits at the top for when the shopkeeper comes back. Returns an error, or ''.
 */
function startUpiPayment(view, ctx, ledgers, { ledger, amount, upiId, app, date, note }) {
  const id = normalizeUpiId(upiId);
  if (!id) return 'Enter the supplier’s UPI ID (like name@okaxis), or scan their UPI QR.';
  saveSupplier({ name: ledger.name, upi: id }); // remembered for next time
  const url = upiPayUrl({ upi: id, name: ledger.name, amount, note: `Hisaab ${ledger.name}`.slice(0, 50), app });
  const pendingPayment = { supplierName: ledger.name, amount, date: date || todayISO(), mode: 'upi', upiApp: app, note: cleanText(note), url };
  setPendingUpi(pendingPayment);
  view.querySelector('.pending-upi')?.remove();
  view.querySelector('h1').after(pendingPanel(view, ctx, ledgers, pendingPayment));
  view.querySelector('.pending-upi')?.scrollIntoView?.({ block: 'start' });
  el('a', { href: url, rel: 'noopener' }).click(); // Android opens the UPI app (or its app chooser)
  return '';
}

function payFormLayout(fields, { quick, split, upi, errorBox, submit }) {
  return [
    field({ label: 'Supplier', control: fields.supplier }),
    field({ label: 'Amount (₹)', control: fields.amount }),
    quick,
    el('section', { class: 'split-section', 'aria-label': 'How this pays the bills' }, el('p', { class: 'split-heading' }, 'Bills it clears, oldest first'), split),
    fields.modePicker.cards,
    upi.box,
    el(
      'details',
      { class: 'more-details' },
      el('summary', {}, 'Date and note'),
      el('div', { class: 'grid-2' }, field({ label: 'Date', control: fields.date }), field({ label: 'Note (optional)', control: fields.note })),
    ),
    errorBox,
    submit,
  ];
}

/** The payment form: pick a supplier, an amount and how it was paid. */
function renderPayForm(view, ctx, ledgers, params) {
  const fields = createPayFields(ledgers, params);
  const split = el('div', { class: 'split', 'aria-live': 'polite' });
  const quick = el('div', { class: 'quick-amounts', role: 'group', 'aria-label': 'Quick amounts' });
  const errorBox = el('div', { class: 'error-list', role: 'alert', tabindex: '-1' });
  const submit = el('button', { type: 'submit', class: 'button block pay-submit' });
  const upi = createUpiPanel({ initialApp: UPI_APPS.includes(params.get('app')) ? params.get('app') : 'any', onChange: () => refresh() });
  /** The supplier, amount and mode as chosen right now. */
  const current = () => ({
    ledger: ledgers.find((ledger) => ledger.key === fields.supplier.value),
    amount: cleanAmount(fields.amount.value),
    mode: fields.modePicker.selected(),
  });
  const setAmount = (sum) => {
    fields.amount.value = String(sum);
    refresh();
  };

  function refresh() {
    const { ledger, amount, mode } = current();
    split.replaceChildren(ledger ? splitRows(ledger, amount, setAmount) : '');
    quick.replaceChildren(...quickAmounts(ledger).map(([label, sum]) => el('button', { type: 'button', class: 'chip', onClick: () => setAmount(sum) }, label)));
    upi.box.hidden = mode !== 'upi';
    if (ledger && !upi.upiId.dataset.touched) upi.upiId.value = ledger.upi || '';
    submit.disabled = !ledger || !amount || !mode;
    submit.textContent = submitLabel(mode, amount ? formatINR(amount) : '', upi.app());
  }

  const onSubmit = (event) => {
    event.preventDefault();
    errorBox.replaceChildren();
    const { ledger, amount, mode } = current();
    if (!ledger || !amount || !mode) return;
    const details = { date: fields.date.value, note: fields.note.value };
    if (mode === 'upi') {
      const error = startUpiPayment(view, ctx, ledgers, { ledger, amount, upiId: upi.upiId.value, app: upi.app(), ...details });
      if (error) {
        errorBox.replaceChildren(el('p', {}, error));
        upi.upiId.focus();
      }
      return;
    }
    const result = savePayment(view, ctx, ledgers, { supplierName: ledger.name, amount, mode, date: details.date, note: cleanText(details.note) });
    if (!result.ok) {
      errorBox.replaceChildren(el('ul', {}, result.errors.map((error) => el('li', {}, error))));
      errorBox.focus();
    }
  };

  view.append(el(
    'form',
    { class: 'card stack pay-form', novalidate: true, 'aria-label': 'Payment details', onInput: refresh, onChange: refresh, onSubmit },
    ...payFormLayout(fields, { quick, split, upi, errorBox, submit }),
  ));
  refresh();
  if (params.get('voice') && !fields.amount.value) fields.amount.focus();
}

export function renderPayment(view, ctx, params) {
  const { bills, payments, suppliers } = getData();
  const ledgers = buildLedgers(bills, payments, suppliers);
  view.append(el('p', { class: 'eyebrow' }, t('payEyebrow')), el('h1', { tabindex: '-1', class: 'display' }, t('payHeading')));

  const pending = getPendingUpi();
  if (pending) view.append(pendingPanel(view, ctx, ledgers, pending));

  if (!ledgers.length) {
    view.append(el('section', { class: 'card' },
      el('p', {}, 'Add a supplier or a bill first, then pay them from here.'),
      el('a', { class: 'button', href: '#/add' }, 'Add a bill'),
    ));
    return;
  }
  renderPayForm(view, ctx, ledgers, params);
}
