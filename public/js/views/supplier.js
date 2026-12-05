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

function billEntry(bill, allBills, allPayments, ctx) {
  const issues = runChecks(bill, allBills, allPayments);
  const flagged = issues.some((issue) => issue.severity !== 'info');
  return el(
    'details',
    { class: `ledger-entry enter${flagged ? ' is-flagged' : ''}` },
    el(
      'summary',
      {},
      el('span', { class: 'entry-date' }, formatDate(bill.billDate).replace(/ \d{4}$/, '')),
      el(
        'span',
        { class: 'entry-text' },
        el('span', { class: 'entry-title' }, bill.billNumber ? `Bill ${bill.billNumber}` : 'Bill'),
        el(
          'span',
          { class: 'entry-meta' },
          `${bill.items.length} item${bill.items.length === 1 ? '' : 's'}`,
          bill.status === 'partial' ? ` · ${formatINR(bill.dueAmount)} due` : '',
          flagged ? el('span', { class: 'flag' }, ' · ⚠ check') : null,
        ),
      ),
      el('span', { class: 'entry-amount' }, formatINR(bill.total)),
      stamp(bill.status),
    ),
    el(
      'div',
      { class: 'entry-body stack' },
      bill.items.length
        ? el(
            'div',
            { class: 'table-wrap' },
            el(
              'table',
              {},
              el('caption', { class: 'visually-hidden' }, `Items on bill ${bill.billNumber || formatDate(bill.billDate)}`),
              el(
                'thead',
                {},
                el(
                  'tr',
                  {},
                  el('th', { scope: 'col' }, 'Item'),
                  el('th', { scope: 'col', class: 'num' }, 'Qty'),
                  el('th', { scope: 'col', class: 'num' }, 'Rate'),
                  el('th', { scope: 'col', class: 'num' }, 'Amount'),
                ),
              ),
              el(
                'tbody',
                {},
                bill.items.map((item) =>
                  el(
                    'tr',
                    {},
                    el('td', {}, item.name),
                    el('td', { class: 'num' }, item.qty ?? '—', item.unit ? ` ${item.unit}` : ''),
                    el('td', { class: 'num' }, item.rate === null ? '—' : formatINR(item.rate)),
                    el('td', { class: 'num' }, item.amount === null ? '—' : formatINR(item.amount)),
                  ),
                ),
              ),
            ),
          )
        : null,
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
        el(
          'button',
          {
            type: 'button',
            class: 'button danger small',
            onClick: () => {
              if (!window.confirm(`Delete the ${formatINR(bill.total)} bill dated ${formatDate(bill.billDate)}?`)) return;
              deleteBill(bill.id);
              ctx.toast('Bill deleted.');
              ctx.refresh();
            },
          },
          t('deleteBill'),
        ),
      ),
    ),
  );
}

function paymentEntry(payment, ctx, phone) {
  return el(
    'li',
    { class: 'payment-entry enter' },
    el('span', { class: 'entry-date' }, formatDate(payment.date).replace(/ \d{4}$/, '')),
    el(
      'span',
      { class: 'entry-text' },
      el('span', { class: 'entry-title' }, MODE_LABELS[payment.mode]),
      payment.note ? el('span', { class: 'entry-meta' }, payment.note) : null,
      whatsappLink(payment, 'hi', phone ? 'Send on WhatsApp' : 'Share', phone),
    ),
    el('span', { class: 'entry-amount is-paid' }, `− ${formatINR(payment.amount)}`),
    el(
      'button',
      {
        type: 'button',
        class: 'icon-button',
        'aria-label': `Delete ${formatINR(payment.amount)} payment of ${formatDate(payment.date)}`,
        onClick: () => {
          if (!window.confirm(`Delete the ${formatINR(payment.amount)} payment?`)) return;
          deletePayment(payment.id);
          ctx.toast('Payment deleted.');
          ctx.refresh();
        },
      },
      '×',
    ),
  );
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

  if (ledger.phone && !editing) {
    section.append(
      el('p', { class: 'eyebrow' }, 'Linked contact'),
      heading,
      el('p', { class: 'contact-number' }, el('span', { class: 'whatsapp-dot', 'aria-hidden': 'true' }), formatMobile(ledger.phone)),
      el('p', { class: 'small muted' }, 'Payment messages open this chat directly.'),
      el(
        'div',
        { class: 'row' },
        el('a', { class: 'button small', href: whatsappUrl(ledger.phone, `Namaste ${ledger.name} ji, `), target: '_blank', rel: 'noopener noreferrer' }, 'Open chat'),
        el('button', { type: 'button', class: 'button ghost small', onClick: () => redraw({ editing: true }) }, 'Change'),
        el(
          'button',
          {
            type: 'button',
            class: 'button ghost small',
            onClick: () => {
              removeSupplierPhone(ledger.key);
              ctx.toast('WhatsApp number removed.');
              ctx.refresh();
            },
          },
          'Remove',
        ),
      ),
    );
    return section;
  }

  const phone = phoneField({ value: ledger.phone, label: 'Supplier’s WhatsApp number' });
  const error = el('p', { class: 'field-error', role: 'alert' });
  section.append(
    el('p', { class: 'eyebrow' }, 'Link a contact'),
    heading,
    el('p', { class: 'small muted' }, 'Pick the supplier from your phone’s contacts (or type the number) so payment messages go straight to their chat.'),
    el(
      'form',
      {
        class: 'stack',
        onSubmit: (event) => {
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
        },
      },
      phone.wrap,
      error,
      el(
        'div',
        { class: 'row' },
        el('button', { type: 'submit', class: 'button small' }, 'Save number'),
        editing ? el('button', { type: 'button', class: 'button ghost small', onClick: () => redraw({ editing: false }) }, 'Cancel') : null,
      ),
    ),
  );
  return section;
}

export function renderSupplier(view, key, ctx) {
  const { bills, payments, suppliers } = getData();
  const ledgers = buildLedgers(bills, payments, suppliers);
  const ledger = ledgers.find((item) => item.key === key);

  if (!ledger) {
    view.append(el('h1', { tabindex: '-1' }, t('supplierNotFound')), el('p', {}, el('a', { href: '#/' }, t('allSuppliersBack'))));
    return;
  }

  const title = el('h1', { tabindex: '-1', class: 'display supplier-title' }, ledger.name);
  title.style.viewTransitionName = morphName(ledger.key, 'name');

  const facts = [
    ['Paid till', ledger.paidTill ? formatDate(ledger.paidTill) : 'Not yet'],
    ['Unpaid bills', String(ledger.unpaidCount)],
    ['Last payment', ledger.lastPaymentDate ? formatDate(ledger.lastPaymentDate) : '—'],
  ];
  if (ledger.advance > 0) facts.unshift(['Advance', formatINR(ledger.advance)]);

  const entries = [...ledger.bills].reverse().map((bill) => billEntry(bill, bills, payments, ctx));
  const paymentRows = ledger.payments.map((payment) => paymentEntry(payment, ctx, ledger.phone));
  stagger(entries, 3);
  stagger(paymentRows, 3);

  view.append(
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
    el(
      'dl',
      { class: 'facts' },
      facts.map(([label, value]) => el('div', {}, el('dt', {}, label), el('dd', {}, value))),
    ),
    renderVoicePanel(ctx, { currentSupplierKey: ledger.key }),
    ...(ledger.balanceDue > 0 ? [paymentHelper(ledger)] : []), // native append would print "null"
    ...[khataMilanCard(ledger.key, ctx), priceWatchCard(ledger.key), layoutCard(ledger.key, ctx)].filter(Boolean),
    contactPanel(ledger, ctx),
    el(
      'section',
      { class: 'ledger-page', 'aria-labelledby': 'bills-heading' },
      el(
        'div',
        { class: 'ledger-head' },
        el('h2', { id: 'bills-heading' }, `Bills · ${ledger.bills.length}`),
        el('a', { class: 'button ghost small', href: '#/add' }, t('addBillShort')),
      ),
      el('p', { class: 'ledger-hint' }, 'Payments clear the oldest bills first. Tap a bill to see items and checks.'),
      entries,
    ),
    el(
      'section',
      { class: 'ledger-page', 'aria-labelledby': 'payments-heading' },
      el(
        'div',
        { class: 'ledger-head' },
        el('h2', { id: 'payments-heading' }, `Payments · ${ledger.payments.length}`),
        el('a', { class: 'button ghost small', href: `#/pay?supplier=${encodeURIComponent(ledger.key)}` }, t('recordShort')),
      ),
      paymentRows.length
        ? el('ul', { class: 'ledger-list' }, paymentRows)
        : el('p', { class: 'ledger-hint' }, 'No payments recorded yet.'),
    ),
  );
}
