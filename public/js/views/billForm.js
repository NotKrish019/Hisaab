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

/**
 * The review/edit form for a bill. AI results land here first so the
 * shopkeeper always confirms what the AI read before anything is saved.
 */
export function renderBillForm(container, { initial = {}, onSaved, onCancel }) {
  const editingId = typeof initial.id === 'string' && initial.id ? initial.id : '';
  const bill = normalizeBill(initial);
  const otherBills = () => (editingId ? getData().bills.filter((item) => item.id !== editingId) : getData().bills);
  const knownSuppliers = buildLedgers(getData().bills, getData().payments, getData().suppliers).map((ledger) => ledger.name);

  const datalistId = uid('suppliers');
  const supplierName = el('input', { type: 'text', value: bill.supplierName, required: true, list: datalistId, autocomplete: 'off' });
  const billNumber = el('input', { type: 'text', value: bill.billNumber, autocomplete: 'off' });
  // The number printed on the bill, or the one already saved for this supplier.
  const phone = phoneField({ value: supplierPhone(bill.supplierName) || initial.supplierPhone || '', label: 'Supplier’s WhatsApp (optional)' });
  // A UPI QR printed on the bill: saved with the supplier so they can be paid by UPI later.
  const scannedUpi = normalizeUpiId(initial.supplierUpi);
  const upiNote = scannedUpi ? el('p', { class: 'field-hint' }, `UPI QR on the bill: ${scannedUpi} (saved for paying them)`) : null;
  let phoneTouched = false;
  phone.input.addEventListener('input', (event) => {
    if (event.isTrusted) phoneTouched = true;
  });
  supplierName.addEventListener('change', () => {
    const saved = supplierPhone(supplierName.value);
    if (saved && !phoneTouched) phone.input.value = formatMobile(saved);
  });
  const billDate = el('input', { type: 'date', value: bill.billDate || todayISO(), required: true, max: '2100-12-31' });
  const subtotal = numberInput(bill.subtotal);
  const discount = numberInput(bill.discount || '');
  const tax = numberInput(bill.tax || '');
  const taxIncluded = el('input', { type: 'checkbox', checked: Boolean(bill.taxIncluded) });
  const mrpPricing = bill.items.some((item) => item.mrp !== undefined || item.discountPct !== undefined);
  const roundOff = numberInput(bill.roundOff || '', { min: null });
  // The supplier's own account printed on the bill ("PREV.BAL", "TOTAL O/S"), for khata milan.
  const previousBalance = numberInput(bill.previousBalance ?? '');
  const outstanding = numberInput(bill.outstanding ?? '');
  const total = numberInput(bill.total, { required: true });
  const notes = el('textarea', { rows: '2', maxlength: '500' }, bill.notes);

  const itemsContainer = el('div');
  const itemsSum = el('p', { class: 'muted small', 'aria-live': 'polite' });
  const checksContainer = el('div', { 'aria-live': 'polite' });
  const errorBox = el('div', { class: 'error-list', role: 'alert', tabindex: '-1' });

  const readItems = () =>
    [...itemsContainer.querySelectorAll('.item-row')].map((row) =>
      Object.fromEntries([...row.querySelectorAll('[data-key]')].map((input) => [input.dataset.key, input.value])),
    );

  const readForm = () =>
    normalizeBill({
      supplierName: supplierName.value,
      supplierGstin: bill.supplierGstin,
      billNumber: billNumber.value,
      billDate: billDate.value,
      items: readItems(),
      subtotal: subtotal.value,
      discount: discount.value,
      tax: tax.value,
      taxIncluded: taxIncluded.checked,
      roundOff: roundOff.value,
      total: total.value,
      previousBalance: previousBalance.value,
      outstanding: outstanding.value,
      confidence: bill.confidence,
      notes: notes.value,
    });

  const refresh = () => {
    const current = readForm();
    const priced = current.items.filter((item) => item.amount !== null);
    itemsSum.textContent = priced.length
      ? `Items add up to ${formatINR(priced.reduce((sum, item) => sum + item.amount, 0))}`
      : '';
    checksContainer.replaceChildren(issueList(runChecks(current, otherBills(), getData().payments)));
  };
  const refreshSoon = debounce(refresh, 300);

  const renderItems = (list) => {
    itemsContainer.replaceChildren(
      ...list.map((item, index) =>
        itemRow(item, index, () => {
          const remaining = readItems().filter((_, i) => i !== index);
          renderItems(remaining.length ? remaining : [{}]);
          refresh();
          itemsContainer.querySelector('input')?.focus();
        }, { mrpPricing }),
      ),
    );
  };
  renderItems(bill.items.length ? bill.items : [{}]);

  const addItemButton = el('button', {
    type: 'button',
    class: 'button secondary small',
    onClick: () => {
      renderItems([...readItems(), {}]);
      itemsContainer.querySelector('.item-row:last-child input')?.focus();
    },
  }, t('addItem'));

  const aiNote =
    initial.fromAi
      ? el(
          'div',
          { class: `issue issue-${bill.confidence === 'high' ? 'info' : 'warning'}` },
          el('strong', {}, `Scanned · ${bill.confidence} confidence`),
          bill.notes || (bill.confidence === 'high' ? 'All the totals add up. Glance over the numbers, then save.' : 'Please check every number against the paper bill before saving.'),
        )
      : null;

  const form = el(
    'form',
    {
      class: 'stack',
      novalidate: true,
      'aria-label': 'Bill details',
      onInput: refreshSoon,
      onSubmit: (event) => {
        event.preventDefault();
        const current = readForm();
        const errors = validateBill(current);
        if (errors.length) {
          errorBox.replaceChildren(el('p', {}, 'Please fix:'), el('ul', {}, errors.map((error) => el('li', {}, error))));
          errorBox.focus();
          return;
        }
        const issues = runChecks(current, otherBills(), getData().payments);
        if (issues.some((issue) => issue.type === 'duplicate')) {
          // eslint-disable-next-line no-alert -- native confirm is keyboard and screen-reader friendly.
          if (!window.confirm('This bill looks like a duplicate. Save it anyway?')) return;
        }
        const number = phone.read();
        if (phone.input.value.trim() && !number) {
          errorBox.replaceChildren(el('p', {}, 'The WhatsApp number should be a 10-digit Indian mobile number, or left empty.'));
          errorBox.focus();
          return;
        }
        const result = editingId ? updateBill(editingId, current) : addBill(current);
        if (!result.ok) {
          errorBox.replaceChildren(el('ul', {}, result.errors.map((error) => el('li', {}, error))));
          errorBox.focus();
          return;
        }
        // A new supplier's bill format is saved from their first bill; for a known supplier,
        // the shopkeeper's corrections teach which printed column holds what.
        const knownFormat = Object.keys(findSupplier(result.record.supplierName)?.layout?.columns ?? {}).length > 0;
        const format = initial.layout && !knownFormat ? learnFormat(initial.layout, result.record.items) : null;
        const learned = format ?? (initial.layout && knownFormat ? learnLayout(initial.layout, result.record.items) : null);
        if (number || scannedUpi || bill.supplierGstin || learned) {
          saveSupplier({
            name: result.record.supplierName,
            phone: number,
            upi: scannedUpi,
            gstin: bill.supplierGstin,
            layout: learned ? { columns: learned.columns } : undefined,
          });
        }
        onSaved(result.record, result.persisted, {
          learned: format
            ? `Saved the bill format of ${result.record.supplierName} (${format.total} columns): their next bill will be read with it.`
            : learned
              ? `Hisaab learned the bill layout of ${result.record.supplierName}: ${describeChanges(learned.changes)}.`
              : '',
        });
      },
    },
    aiNote,
    el(
      'fieldset',
      { class: 'stack' },
      el('legend', {}, t('legendSupplierBill')),
      field({ label: t('supplierName'), control: supplierName }),
      phone.wrap,
      upiNote,
      el('datalist', { id: datalistId }, knownSuppliers.map((name) => el('option', { value: name }))),
      el('div', { class: 'grid-2' }, field({ label: t('billNumber'), control: billNumber }), field({ label: t('billDate'), control: billDate })),
    ),
    el('fieldset', {}, el('legend', {}, t('legendItems')), itemsContainer, el('div', { class: 'row' }, addItemButton), itemsSum),
    el(
      'fieldset',
      { class: 'stack' },
      el('legend', {}, t('legendTotals')),
      el(
        'div',
        { class: 'grid-2' },
        field({ label: t('subtotalLabel'), control: subtotal }),
        field({ label: t('discountLabel'), control: discount }),
        field({ label: t('gstLabel'), control: tax, hint: 'CGST + SGST, or IGST' }),
        field({ label: t('roundOffLabel'), control: roundOff, hint: 'Can be negative' }),
      ),
      el(
        'label',
        { class: 'check-row' },
        taxIncluded,
        el('span', {}, 'GST is already included in the item amounts', el('small', { class: 'muted block' }, 'Tick for MRP-based bills, where the total is just the items plus round-off.')),
      ),
      field({ label: t('billTotalLabel'), control: total, hint: 'The final amount payable on this bill' }),
      field({ label: t('notesLabel'), control: notes }),
    ),
    el(
      'fieldset',
      { class: 'stack' },
      el('legend', {}, t('legendSupplierAccount')),
      el('p', { class: 'muted small' }, 'Many bills print what the supplier says you owe. Hisaab checks it against your khata (khata milan).'),
      el(
        'div',
        { class: 'grid-2' },
        field({ label: 'Previous balance (₹)', control: previousBalance, hint: 'Printed as PREV.BAL or Old balance' }),
        field({ label: 'Total outstanding (₹)', control: outstanding, hint: 'Printed as TOTAL O/S or Closing balance' }),
      ),
    ),
    el('section', { class: 'card', 'aria-labelledby': 'check-heading' }, el('h2', { id: 'check-heading' }, t('billCheckHeading')), checksContainer),
    errorBox,
    el(
      'div',
      { class: 'row' },
      el('button', { type: 'submit', class: 'button' }, editingId ? t('saveChanges') : t('saveBill')),
      onCancel ? el('button', { type: 'button', class: 'button secondary', onClick: onCancel }, t('cancel')) : null,
    ),
  );

  container.replaceChildren(form);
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
