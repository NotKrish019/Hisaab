import { runChecks } from '../checks.js';
import { formatMobile, normalizeUpiId } from '../contacts.js';
import { debounce, el, field, uid } from '../dom.js';
import { formatINR, todayISO } from '../format.js';
import { describeChanges, learnFormat, learnLayout } from '../layoutLearning.js';
import { addBill, findBill, findSupplier, getData, saveSupplier, supplierPhone, updateBill } from '../store.js';
import { t } from '../i18n.js';
import { buildLedgers, supplierKey } from '../ledger.js';
import { phoneField } from './components.js';
import { normalizeBill, validateBill } from '../validate.js';

const SEVERITY_LABELS = { danger: 'Money at risk', warning: 'Please check', info: 'For your information' };

/** Renders check results, or a reassuring "all good" line. */
export function issueList(issues) {
  if (!issues.length) {
    return el('p', { class: 'all-good' }, '✓ All checks passed: totals add up, no duplicate, no rate change.');
  }
  return el(
    'ul',
    { class: 'issues' },
    issues.map((issue) =>
      el('li', { class: `issue issue-${issue.severity}` }, el('strong', {}, SEVERITY_LABELS[issue.severity]), issue.message),
    ),
  );
}

const numberInput = (value, extra = {}) =>
  el('input', { type: 'number', inputmode: 'decimal', step: 'any', min: '0', value: value ?? '', ...extra });

function itemRow(item, index, onRemove, { mrpPricing = false } = {}) {
  const name = el('input', { type: 'text', value: item.name ?? '', autocomplete: 'off', 'data-key': 'name' });
  const qty = numberInput(item.qty, { 'data-key': 'qty' });
  const unit = el('input', { type: 'text', value: item.unit ?? '', placeholder: 'pcs', 'data-key': 'unit' });
  const rate = numberInput(item.rate, { 'data-key': 'rate' });
  const amount = numberInput(item.amount, { 'data-key': 'amount' });
  // MRP-based bills print the MRP and a discount %; the net rate is what the shop pays.
  const pricing = mrpPricing
    ? [
        field({ label: 'MRP (₹)', control: numberInput(item.mrp, { 'data-key': 'mrp' }) }),
        field({ label: 'Disc %', control: numberInput(item.discountPct, { 'data-key': 'discountPct', max: '100' }) }),
      ]
    : [];

  return el(
    'div',
    { class: 'item-row', role: 'group', 'aria-label': `Item ${index + 1}` },
    el('div', { class: 'item-name' }, field({ label: `Item ${index + 1}`, control: name })),
    field({ label: 'Qty', control: qty }),
    field({ label: 'Unit', control: unit }),
    ...pricing,
    field({ label: mrpPricing ? 'Net rate (₹)' : 'Rate (₹)', control: rate }),
    field({ label: 'Amount (₹)', control: amount }),
    el(
      'div',
      { class: 'item-actions' },
      el('button', { type: 'button', class: 'button danger small', 'aria-label': `Remove item ${index + 1}`, onClick: onRemove }, 'Remove'),
    ),
  );
}

/** The bill's inputs, created once; the form reads them back whenever something changes. */
function createBillFields(bill, initial) {
  const phone = phoneField({ value: supplierPhone(bill.supplierName) || initial.supplierPhone || '', label: 'Supplier’s WhatsApp (optional)' });
  const datalistId = uid('suppliers');
  const supplierName = el('input', { type: 'text', value: bill.supplierName, required: true, list: datalistId, autocomplete: 'off' });
  // A UPI QR printed on the bill: saved with the supplier so they can be paid by UPI later.
  const scannedUpi = normalizeUpiId(initial.supplierUpi);

  let phoneTouched = false;
  phone.input.addEventListener('input', (event) => {
    if (event.isTrusted) phoneTouched = true;
  });
  supplierName.addEventListener('change', () => {
    const saved = supplierPhone(supplierName.value);
    if (saved && !phoneTouched) phone.input.value = formatMobile(saved);
  });

  return {
    datalistId,
    supplierName,
    phone,
    scannedUpi,
    upiNote: scannedUpi ? el('p', { class: 'field-hint' }, `UPI QR on the bill: ${scannedUpi} (saved for paying them)`) : null,
    billNumber: el('input', { type: 'text', value: bill.billNumber, autocomplete: 'off' }),
    billDate: el('input', { type: 'date', value: bill.billDate || todayISO(), required: true, max: '2100-12-31' }),
    subtotal: numberInput(bill.subtotal),
    discount: numberInput(bill.discount || ''),
    tax: numberInput(bill.tax || ''),
    taxIncluded: el('input', { type: 'checkbox', checked: Boolean(bill.taxIncluded) }),
    roundOff: numberInput(bill.roundOff || '', { min: null }),
    // The supplier's own account printed on the bill ("PREV.BAL", "TOTAL O/S"), for khata milan.
    previousBalance: numberInput(bill.previousBalance ?? ''),
    outstanding: numberInput(bill.outstanding ?? ''),
    total: numberInput(bill.total, { required: true }),
    notes: el('textarea', { rows: '2', maxlength: '500' }, bill.notes),
  };
}

/** The editable item rows, with add and remove. `onChange` runs after a row is removed. */
function createItemEditor(items, mrpPricing, onChange) {
  const container = el('div');
  const read = () =>
    [...container.querySelectorAll('.item-row')].map((row) =>
      Object.fromEntries([...row.querySelectorAll('[data-key]')].map((input) => [input.dataset.key, input.value])),
    );
  const render = (list) => {
    container.replaceChildren(
      ...list.map((item, index) =>
        itemRow(item, index, () => {
          const remaining = read().filter((_, i) => i !== index);
          render(remaining.length ? remaining : [{}]);
          onChange();
          container.querySelector('input')?.focus();
        }, { mrpPricing }),
      ),
    );
  };
  render(items.length ? items : [{}]);
  const addButton = el('button', {
    type: 'button',
    class: 'button secondary small',
    onClick: () => {
      render([...read(), {}]);
      container.querySelector('.item-row:last-child input')?.focus();
    },
  }, t('addItem'));
  return { container, read, addButton };
}

const aiNoteFor = (initial, bill) =>
  initial.fromAi
    ? el(
        'div',
        { class: `issue issue-${bill.confidence === 'high' ? 'info' : 'warning'}` },
        el('strong', {}, `Scanned · ${bill.confidence} confidence`),
        bill.notes || (bill.confidence === 'high' ? 'All the totals add up. Glance over the numbers, then save.' : 'Please check every number against the paper bill before saving.'),
      )
    : null;

const errorList = (errors) => el('ul', {}, errors.map((error) => el('li', {}, error)));

function showErrors(errorBox, ...content) {
  errorBox.replaceChildren(...content);
  errorBox.focus();
}

/**
 * What a saved bill teaches about the supplier's printed columns: their format, saved from a
 * first bill, or corrections to a known format. `isNew` says which.
 */
function learnColumns(scannedLayout, record) {
  if (!scannedLayout) return null;
  const knownFormat = Object.keys(findSupplier(record.supplierName)?.layout?.columns ?? {}).length > 0;
  if (!knownFormat) {
    const format = learnFormat(scannedLayout, record.items);
    return format && { ...format, isNew: true };
  }
  const learned = learnLayout(scannedLayout, record.items);
  return learned && { ...learned, isNew: false };
}

function learnedSentence(learned, supplierName) {
  if (!learned) return '';
  return learned.isNew
    ? `Saved the bill format of ${supplierName} (${learned.total} columns): their next bill will be read with it.`
    : `Hisaab learned the bill layout of ${supplierName}: ${describeChanges(learned.changes)}.`;
}

/**
 * After a bill is saved, remembers what it taught: the supplier's phone, UPI and GSTIN, and their
 * printed column layout. Returns a sentence for the confirmation toast, or ''.
 */
function rememberSupplier({ initial, bill, record, number, scannedUpi }) {
  const learned = learnColumns(initial.layout, record);
  const details = { phone: number, upi: scannedUpi, gstin: bill.supplierGstin, layout: learned ? { columns: learned.columns } : undefined };
  if (Object.values(details).some(Boolean)) saveSupplier({ name: record.supplierName, ...details });
  return learnedSentence(learned, record.supplierName);
}

function supplierFieldset(fields, knownSuppliers) {
  return el(
    'fieldset',
    { class: 'stack' },
    el('legend', {}, t('legendSupplierBill')),
    field({ label: t('supplierName'), control: fields.supplierName }),
    fields.phone.wrap,
    fields.upiNote,
    el('datalist', { id: fields.datalistId }, knownSuppliers.map((name) => el('option', { value: name }))),
    el('div', { class: 'grid-2' }, field({ label: t('billNumber'), control: fields.billNumber }), field({ label: t('billDate'), control: fields.billDate })),
  );
}

function totalsFieldset(fields) {
  return el(
    'fieldset',
    { class: 'stack' },
    el('legend', {}, t('legendTotals')),
    el(
      'div',
      { class: 'grid-2' },
      field({ label: t('subtotalLabel'), control: fields.subtotal }),
      field({ label: t('discountLabel'), control: fields.discount }),
      field({ label: t('gstLabel'), control: fields.tax, hint: 'CGST + SGST, or IGST' }),
      field({ label: t('roundOffLabel'), control: fields.roundOff, hint: 'Can be negative' }),
    ),
    el(
      'label',
      { class: 'check-row' },
      fields.taxIncluded,
      el('span', {}, 'GST is already included in the item amounts', el('small', { class: 'muted block' }, 'Tick for MRP-based bills, where the total is just the items plus round-off.')),
    ),
    field({ label: t('billTotalLabel'), control: fields.total, hint: 'The final amount payable on this bill' }),
    field({ label: t('notesLabel'), control: fields.notes }),
  );
}

function supplierAccountFieldset(fields) {
  return el(
    'fieldset',
    { class: 'stack' },
    el('legend', {}, t('legendSupplierAccount')),
    el('p', { class: 'muted small' }, 'Many bills print what the supplier says you owe. Hisaab checks it against your khata (khata milan).'),
    el(
      'div',
      { class: 'grid-2' },
      field({ label: 'Previous balance (₹)', control: fields.previousBalance, hint: 'Printed as PREV.BAL or Old balance' }),
      field({ label: 'Total outstanding (₹)', control: fields.outstanding, hint: 'Printed as TOTAL O/S or Closing balance' }),
    ),
  );
}

/** The bill as currently entered, cleaned the same way it will be saved. */
function readBill(fields, items, bill) {
  const value = (name) => fields[name].value;
  return normalizeBill({
    supplierName: value('supplierName'),
    supplierGstin: bill.supplierGstin,
    billNumber: value('billNumber'),
    billDate: value('billDate'),
    items: items.read(),
    subtotal: value('subtotal'),
    discount: value('discount'),
    tax: value('tax'),
    taxIncluded: fields.taxIncluded.checked,
    roundOff: value('roundOff'),
    total: value('total'),
    previousBalance: value('previousBalance'),
    outstanding: value('outstanding'),
    confidence: bill.confidence,
    notes: value('notes'),
  });
}

/** "Items add up to ₹…" under the item rows, or nothing when no line has an amount. */
export function itemsTotalText(items) {
  const priced = items.filter((item) => item.amount !== null);
  return priced.length ? `Items add up to ${formatINR(priced.reduce((sum, item) => sum + item.amount, 0))}` : '';
}

/**
 * Why the bill cannot be saved yet: field errors, a bad WhatsApp number, or a duplicate the
 * shopkeeper chose not to save. Returns the content to show, an empty list to stop quietly, or null.
 */
function blockingProblem(current, issues, phone) {
  const errors = validateBill(current);
  if (errors.length) return [el('p', {}, 'Please fix:'), errorList(errors)];
  // eslint-disable-next-line no-alert -- native confirm is keyboard and screen-reader friendly.
  if (issues.some((issue) => issue.type === 'duplicate') && !window.confirm('This bill looks like a duplicate. Save it anyway?')) return [];
  if (phone.input.value.trim() && !phone.read()) {
    return [el('p', {}, 'The WhatsApp number should be a 10-digit Indian mobile number, or left empty.')];
  }
  return null;
}

function formButtons(editing, onCancel) {
  return el(
    'div',
    { class: 'row' },
    el('button', { type: 'submit', class: 'button' }, editing ? t('saveChanges') : t('saveBill')),
    onCancel ? el('button', { type: 'button', class: 'button secondary', onClick: onCancel }, t('cancel')) : null,
  );
}

/**
 * The review/edit form for a bill. AI results land here first so the
 * shopkeeper always confirms what the AI read before anything is saved.
 * @param {HTMLElement} container
 * @param {{ initial?: Record<string, any>, onSaved: Function, onCancel?: Function }} options
 */
export function renderBillForm(container, { initial = {}, onSaved, onCancel }) {
  const editingId = typeof initial.id === 'string' && initial.id ? initial.id : '';
  const bill = normalizeBill(initial);
  const otherBills = () => (editingId ? getData().bills.filter((item) => item.id !== editingId) : getData().bills);
  const checksFor = (current) => runChecks(current, otherBills(), getData().payments);
  const knownSuppliers = buildLedgers(getData().bills, getData().payments, getData().suppliers).map((ledger) => ledger.name);
  const mrpPricing = bill.items.some((item) => item.mrp !== undefined || item.discountPct !== undefined);

  const fields = createBillFields(bill, initial);
  const itemsSum = el('p', { class: 'muted small', 'aria-live': 'polite' });
  const checksContainer = el('div', { 'aria-live': 'polite' });
  const errorBox = el('div', { class: 'error-list', role: 'alert', tabindex: '-1' });
  const refresh = () => {
    const current = readBill(fields, items, bill);
    itemsSum.textContent = itemsTotalText(current.items);
    checksContainer.replaceChildren(issueList(checksFor(current)));
  };
  const items = createItemEditor(bill.items, mrpPricing, refresh);

  const submit = (event) => {
    event.preventDefault();
    const current = readBill(fields, items, bill);
    const problem = blockingProblem(current, checksFor(current), fields.phone);
    if (problem) {
      if (problem.length) showErrors(errorBox, ...problem);
      return;
    }
    const result = editingId ? updateBill(editingId, current) : addBill(current);
    if (!result.ok) {
      showErrors(errorBox, errorList(result.errors));
      return;
    }
    const learned = rememberSupplier({ initial, bill, record: result.record, number: fields.phone.read(), scannedUpi: fields.scannedUpi });
    onSaved(result.record, result.persisted, { learned });
  };

  container.replaceChildren(el(
    'form',
    { class: 'stack', novalidate: true, 'aria-label': 'Bill details', onInput: debounce(refresh, 300), onSubmit: submit },
    aiNoteFor(initial, bill),
    supplierFieldset(fields, knownSuppliers),
    el('fieldset', {}, el('legend', {}, t('legendItems')), items.container, el('div', { class: 'row' }, items.addButton), itemsSum),
    totalsFieldset(fields),
    supplierAccountFieldset(fields),
    el('section', { class: 'card', 'aria-labelledby': 'check-heading' }, el('h2', { id: 'check-heading' }, t('billCheckHeading')), checksContainer),
    errorBox,
    formButtons(editingId, onCancel),
  ));
  refresh();
}

/** #/bill/:id/edit: lets the shopkeeper correct items, totals, or supplier on a saved bill. */
export function renderEditBill(view, billId, ctx) {
  const bill = findBill(billId);
  if (!bill) {
    view.append(el('h1', { tabindex: '-1' }, t('billNotFound')), el('p', {}, el('a', { href: '#/' }, t('allSuppliersBack'))));
    return;
  }
  const backHash = `#/supplier/${encodeURIComponent(supplierKey(bill.supplierName))}`;
  const formContainer = el('div');
  const title = bill.billNumber ? `${bill.supplierName} · ${bill.billNumber}` : bill.supplierName;
  view.append(
    el('a', { class: 'back-link', href: backHash }, `← ${bill.supplierName}`),
    el('p', { class: 'eyebrow' }, t('editEyebrow')),
    el('h1', { tabindex: '-1', class: 'display' }, title),
    formContainer,
  );
  renderBillForm(formContainer, {
    initial: bill,
    onSaved: (record, persisted) => {
      ctx.toast(persisted ? 'Bill updated.' : 'Bill updated, but this phone’s storage is full.');
      ctx.navigate(`#/supplier/${encodeURIComponent(supplierKey(record.supplierName))}`);
    },
    onCancel: () => ctx.navigate(backHash),
  });
}
