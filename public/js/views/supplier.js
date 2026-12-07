import { runChecks } from '../checks.js';
import { el, field } from '../dom.js';
import { formatDate, formatINR, todayISO } from '../format.js';
import { buildLedgers, suggestPayment } from '../ledger.js';
import { initials, morphName, noteColour, stagger } from '../motion.js';
import { formatMobile, whatsappUrl } from '../contacts.js';
import { deleteBill, deletePayment, getData, removeSupplierPhone, saveSupplier } from '../store.js';
import { t } from '../i18n.js';
import { MODE_LABELS } from '../validate.js';
import { issueList } from './billForm.js';
import { cheque, phoneField, rupeeNote, stamp, whatsappLink } from './components.js';
import { khataMilanCard, layoutCard, priceWatchCard } from './audit.js';
import { renderVoicePanel } from './voice.js';

/* eslint-disable no-alert -- native confirm dialogs are accessible and need no extra code. */

function paymentHelper(ledger) {
  const upto = el('input', { type: 'date', value: todayISO() });
  const roundTo = el(
    'select',
    {},
    [100, 500, 1000].map((value) => el('option', { value: String(value), selected: value === 500 }, `Nearest ₹${value}`)),
  );
  const result = el('div', { 'aria-live': 'polite' });

  const update = () => {
    const suggestion = suggestPayment(ledger, { uptoDate: upto.value || null, roundTo: Number(roundTo.value) });
    if (!suggestion.billCount) {
      result.replaceChildren(el('p', { class: 'all-clear' }, 'Nothing due up to this date.'));
      return;
    }
    const bills = `${suggestion.billCount} bill${suggestion.billCount > 1 ? 's' : ''}`;
    const extra = suggestion.extraAmount > 0 ? ` ${formatINR(suggestion.extraAmount)} stays as advance.` : '';
    result.replaceChildren(
      cheque({
        payee: ledger.name,
        amount: suggestion.suggestedAmount,
        note: `Clears ${bills} up to ${formatDate(suggestion.clearsTill)} (exact due ${formatINR(suggestion.dueAmount)}).${extra}`,
        href: `#/pay?supplier=${encodeURIComponent(ledger.key)}&amount=${suggestion.suggestedAmount}`,
      }),
    );
  };
  upto.addEventListener('change', update);
  roundTo.addEventListener('change', update);
  update();

  return el(
    'section',
    { class: 'panel stack enter', 'aria-labelledby': 'helper-heading' },
    el('p', { class: 'eyebrow' }, t('thisWeek')),
    el('h2', { id: 'helper-heading' }, t('whatToPay')),
    el('div', { class: 'grid-2' }, field({ label: 'Clear bills up to', control: upto }), field({ label: 'Round up to', control: roundTo })),
    result,
  );
}

const shortDate = (iso) => formatDate(iso).replace(/ \d{4}$/, '');
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const cell = (value, format = (v) => v) => (value === null || value === undefined ? '—' : format(value));

function billSummary(bill, flagged) {
  return el(
    'summary',
    {},
    el('span', { class: 'entry-date' }, shortDate(bill.billDate)),
    el(
      'span',
      { class: 'entry-text' },
      el('span', { class: 'entry-title' }, bill.billNumber ? `Bill ${bill.billNumber}` : 'Bill'),
      el(
        'span',
        { class: 'entry-meta' },
        plural(bill.items.length, 'item'),
        bill.status === 'partial' ? ` · ${formatINR(bill.dueAmount)} due` : '',
        flagged ? el('span', { class: 'flag' }, ' · Check') : null,
      ),
    ),
    el('span', { class: 'entry-amount' }, formatINR(bill.total)),
    stamp(bill.status),
  );
}

function itemsTable(bill) {
  const head = ['Item', 'Qty', 'Rate', 'Amount'].map((label, i) => el('th', { scope: 'col', class: i ? 'num' : null }, label));
  const rows = bill.items.map((item) =>
    el(
      'tr',
      {},
      el('td', {}, item.name),
      el('td', { class: 'num' }, item.qty ?? '—', item.unit ? ` ${item.unit}` : ''),
      el('td', { class: 'num' }, cell(item.rate, formatINR)),
      el('td', { class: 'num' }, cell(item.amount, formatINR)),
    ),
  );
  return el(
    'div',
    { class: 'table-wrap' },
    el(
      'table',
      {},
      el('caption', { class: 'visually-hidden' }, `Items on bill ${bill.billNumber || formatDate(bill.billDate)}`),
      el('thead', {}, el('tr', {}, head)),
      el('tbody', {}, rows),
    ),
  );
}

/** A delete button that asks first, then removes the record and redraws. */
function deleteButton({ label, attrs = {}, question, remove, done, ctx }) {
  const onClick = () => {
    if (!window.confirm(question)) return;
    remove();
    ctx.toast(done);
    ctx.refresh();
  };
  return el('button', { type: 'button', onClick, ...attrs }, label);
}

function billEntry(bill, allBills, allPayments, ctx) {
  const issues = runChecks(bill, allBills, allPayments);
  const flagged = issues.some((issue) => issue.severity !== 'info');
  return el(
    'details',
    { class: `ledger-entry enter${flagged ? ' is-flagged' : ''}` },
    billSummary(bill, flagged),
    el(
      'div',
      { class: 'entry-body stack' },
      bill.items.length ? itemsTable(bill) : null,
      el(
        'p',
        { class: 'small muted' },
        `Subtotal ${formatINR(bill.subtotal ?? 0)} · Discount ${formatINR(bill.discount)} · GST ${formatINR(bill.tax)} · Round off ${formatINR(bill.roundOff)}`,
      ),
      bill.notes ? el('p', { class: 'small' }, `Note: ${bill.notes}`) : null,
      issueList(issues),
      el(
        'div',
        { class: 'row' },
        el('a', { class: 'button secondary small', href: `#/bill/${encodeURIComponent(bill.id)}/edit` }, t('editBill')),
        deleteButton({
          label: t('deleteBill'),
          attrs: { class: 'button danger small' },
          question: `Delete the ${formatINR(bill.total)} bill dated ${formatDate(bill.billDate)}?`,
          remove: () => deleteBill(bill.id),
          done: 'Bill deleted.',
          ctx,
        }),
      ),
    ),
  );
}

function paymentEntry(payment, ctx, phone) {
  return el(
    'li',
    { class: 'payment-entry enter' },
    el('span', { class: 'entry-date' }, shortDate(payment.date)),
    el(
      'span',
      { class: 'entry-text' },
      el('span', { class: 'entry-title' }, MODE_LABELS[payment.mode]),
      payment.note ? el('span', { class: 'entry-meta' }, payment.note) : null,
      whatsappLink(payment, 'hi', phone ? 'Send on WhatsApp' : 'Share', phone),
    ),
    el('span', { class: 'entry-amount is-paid' }, `− ${formatINR(payment.amount)}`),
    deleteButton({
      label: '×',
      attrs: { class: 'icon-button', 'aria-label': `Delete ${formatINR(payment.amount)} payment of ${formatDate(payment.date)}` },
      question: `Delete the ${formatINR(payment.amount)} payment?`,
      remove: () => deletePayment(payment.id),
      done: 'Payment deleted.',
      ctx,
    }),
  );
}

/** A linked number: open the chat, change it or remove it. */
function linkedContact(ledger, ctx, heading, redraw) {
  const remove = () => {
    removeSupplierPhone(ledger.key);
    ctx.toast('WhatsApp number removed.');
    ctx.refresh();
  };
  return [
    el('p', { class: 'eyebrow' }, 'Linked contact'),
    heading,
    el('p', { class: 'contact-number' }, el('span', { class: 'whatsapp-dot', 'aria-hidden': 'true' }), formatMobile(ledger.phone)),
    el('p', { class: 'small muted' }, 'Payment messages open this chat directly.'),
    el(
      'div',
      { class: 'row' },
      el('a', { class: 'button small', href: whatsappUrl(ledger.phone, `Namaste ${ledger.name} ji, `), target: '_blank', rel: 'noopener noreferrer' }, 'Open chat'),
      el('button', { type: 'button', class: 'button ghost small', onClick: () => redraw({ editing: true }) }, 'Change'),
      el('button', { type: 'button', class: 'button ghost small', onClick: remove }, 'Remove'),
    ),
  ];
}

/** No number yet (or changing it): pick from contacts or type it. */
function contactForm(ledger, ctx, heading, { editing, redraw }) {
  const phone = phoneField({ value: ledger.phone, label: 'Supplier’s WhatsApp number' });
  const error = el('p', { class: 'field-error', role: 'alert' });
  const onSubmit = (event) => {
    event.preventDefault();
    const number = phone.read();
    if (!number) {
      error.textContent = 'Enter a 10-digit Indian mobile number.';
      phone.input.focus();
      return;
    }
    const result = saveSupplier({ name: ledger.name, phone: number });
    if (!result.ok) {
      error.textContent = result.errors.join(' ');
      return;
    }
    ctx.toast(`WhatsApp linked to ${ledger.name}.`);
    ctx.refresh();
  };
  return [
    el('p', { class: 'eyebrow' }, 'Link a contact'),
    heading,
    el('p', { class: 'small muted' }, 'Pick the supplier from your phone’s contacts (or type the number) so payment messages go straight to their chat.'),
    el(
      'form',
      { class: 'stack', onSubmit },
      phone.wrap,
      error,
      el(
        'div',
        { class: 'row' },
        el('button', { type: 'submit', class: 'button small' }, 'Save number'),
        editing ? el('button', { type: 'button', class: 'button ghost small', onClick: () => redraw({ editing: false }) }, 'Cancel') : null,
      ),
    ),
  ];
}

/** The supplier's WhatsApp number: linked once, then every "Send" opens their chat. */
function contactPanel(ledger, ctx, { editing = false } = {}) {
  const section = el('section', { class: 'panel contact-panel enter', 'aria-labelledby': 'contact-heading' });
  const heading = el('h2', { id: 'contact-heading', tabindex: '-1' }, 'WhatsApp');
  const redraw = (options) => {
    const next = contactPanel(ledger, ctx, options);
    section.replaceWith(next);
    (options.editing ? next.querySelector('input') : next.querySelector('#contact-heading'))?.focus();
  };
  section.append(
    ...(ledger.phone && !editing ? linkedContact(ledger, ctx, heading, redraw) : contactForm(ledger, ctx, heading, { editing, redraw })),
  );
  return section;
}

/** Key facts about the account: advance, paid till, unpaid bills, last payment. */
export function supplierFacts(ledger) {
  const facts = [
    ['Paid till', ledger.paidTill ? formatDate(ledger.paidTill) : 'Not yet'],
    ['Unpaid bills', String(ledger.unpaidCount)],
    ['Last payment', ledger.lastPaymentDate ? formatDate(ledger.lastPaymentDate) : '—'],
  ];
  if (ledger.advance > 0) facts.unshift(['Advance', formatINR(ledger.advance)]);
  return facts;
}

function supplierHeader(ledger, ledgers) {
  const title = el('h1', { tabindex: '-1', class: 'display supplier-title' }, ledger.name);
  title.style.viewTransitionName = morphName(ledger.key, 'name');
  return [
    el('a', { class: 'back-link', href: '#/' }, t('allSuppliersBack')),
    el(
      'div',
      { class: 'supplier-head' },
      el('span', { class: `note-chip large ${noteColour(ledger.key, ledgers.map((item) => item.key))}`, 'aria-hidden': 'true' }, initials(ledger.name)),
      el('div', {}, el('p', { class: 'eyebrow' }, t('supplierEyebrow')), title),
    ),
    rupeeNote({
      label: ledger.balanceDue > 0 ? t('youOwe') : t('allSettled'),
      amount: ledger.balanceDue,
      morph: morphName(ledger.key, 'amount'),
      issuer: 'हिसाब · KHATA',
    }),
    el('dl', { class: 'facts' }, supplierFacts(ledger).map(([label, value]) => el('div', {}, el('dt', {}, label), el('dd', {}, value)))),
  ];
}

function ledgerPage({ id, heading, action, body }) {
  return el(
    'section',
    { class: 'ledger-page', 'aria-labelledby': id },
    el('div', { class: 'ledger-head' }, el('h2', { id }, heading), action),
    ...body,
  );
}

function billsPage(ledger, { bills, payments }, ctx) {
  const entries = [...ledger.bills].reverse().map((bill) => billEntry(bill, bills, payments, ctx));
  stagger(entries, 3);
  return ledgerPage({
    id: 'bills-heading',
    heading: `Bills · ${ledger.bills.length}`,
    action: el('a', { class: 'button ghost small', href: '#/add' }, t('addBillShort')),
    body: [el('p', { class: 'ledger-hint' }, 'Payments clear the oldest bills first. Tap a bill to see items and checks.'), ...entries],
  });
}

function paymentsPage(ledger, ctx) {
  const rows = ledger.payments.map((payment) => paymentEntry(payment, ctx, ledger.phone));
  stagger(rows, 3);
  return ledgerPage({
    id: 'payments-heading',
    heading: `Payments · ${ledger.payments.length}`,
    action: el('a', { class: 'button ghost small', href: `#/pay?supplier=${encodeURIComponent(ledger.key)}` }, t('recordShort')),
    body: [rows.length ? el('ul', { class: 'ledger-list' }, rows) : el('p', { class: 'ledger-hint' }, 'No payments recorded yet.')],
  });
}

export function renderSupplier(view, key, ctx) {
  const data = getData();
  const ledgers = buildLedgers(data.bills, data.payments, data.suppliers);
  const ledger = ledgers.find((item) => item.key === key);
  if (!ledger) {
    view.append(el('h1', { tabindex: '-1' }, t('supplierNotFound')), el('p', {}, el('a', { href: '#/' }, t('allSuppliersBack'))));
    return;
  }
  const cards = [
    ledger.balanceDue > 0 ? paymentHelper(ledger) : null,
    khataMilanCard(ledger.key, ctx),
    priceWatchCard(ledger.key),
    layoutCard(ledger.key, ctx),
  ];
  view.append(
    ...supplierHeader(ledger, ledgers),
    renderVoicePanel(ctx, { currentSupplierKey: ledger.key }),
    ...cards.filter(Boolean), // native append would print "null"
    contactPanel(ledger, ctx),
    billsPage(ledger, data, ctx),
    paymentsPage(ledger, ctx),
  );
}
