import { khataMilan, moneyFound, openingBalanceBill, priceWatch } from '../audit.js';
import { el } from '../dom.js';
import { t } from '../i18n.js';
import { formatDate, formatINR, todayISO } from '../format.js';
import { KIND_LABELS } from '../layoutLearning.js';
import { supplierKey } from '../ledger.js';
import { addBill, forgetSupplierLayout, getData } from '../store.js';

/* eslint-disable no-alert -- native confirm dialogs are accessible and need no extra code. */

const MILAN_TEXT = {
  match: { badge: '✓ Matches', tone: 'ok' },
  opening: { badge: 'History before Hisaab', tone: 'info' },
  supplier_higher: { badge: 'They say you owe more', tone: 'danger' },
  supplier_lower: { badge: 'They say you owe less', tone: 'warning' },
};

function milanRow(entry, ctx) {
  const look = MILAN_TEXT[entry.status];
  const bill = entry.bill;
  const detail =
    entry.status === 'match'
      ? `Their balance before bill ${bill.billNumber || ''} (${formatDate(bill.billDate)}) is ${formatINR(entry.claimed)}, the same as your khata.`
      : entry.status === 'opening'
        ? `Bill ${bill.billNumber || ''} says you owed ${formatINR(entry.claimed)} before ${formatDate(bill.billDate)}. Hisaab has no earlier entries for ${entry.name}.`
        : `On bill ${bill.billNumber || ''} (${formatDate(bill.billDate)}) they say you owed ${formatINR(entry.claimed)}; your khata says ${formatINR(entry.ours)}. ${entry.hint}`;
  const action =
    entry.status === 'opening'
      ? el('button', {
          type: 'button',
          class: 'button secondary small',
          onClick: () => {
            if (!window.confirm(`Add ${formatINR(entry.claimed)} as ${entry.name}'s opening balance?`)) return;
            const result = addBill(openingBalanceBill(bill, entry.claimed));
            ctx.toast(result.ok ? 'Opening balance added. Khata milan now matches.' : result.errors.join(' '));
            ctx.refresh();
          },
        }, `Add ${formatINR(entry.claimed)} as opening balance`)
      : null;
  return el(
    'li',
    { class: `milan-row tone-${look.tone}` },
    el('div', { class: 'milan-top' }, el('strong', {}, entry.name), el('span', { class: `milan-badge tone-${look.tone}` }, look.badge)),
    el('p', {}, detail),
    action,
  );
}

/** Khata milan for one supplier (supplier page), or null when no bill shows their balance. */
export function khataMilanCard(ledgerKey, ctx) {
  const { bills, payments } = getData();
  const entry = khataMilan(bills, payments).find((item) => item.key === ledgerKey);
  if (!entry) return null;
  return el(
    'section',
    { class: 'panel stack enter', 'aria-labelledby': 'milan-heading' },
    el('p', { class: 'eyebrow' }, 'Khata milan'),
    el('h2', { id: 'milan-heading' }, 'Does their account match yours?'),
    el('ul', { class: 'milan-list' }, milanRow(entry, ctx)),
  );
}

const riseText = (r) => `${r.item}: ${formatINR(r.from)} → ${formatINR(r.to)} (+${r.percent}%) since ${formatDate(r.since)}. ${formatINR(r.extra)} extra on the last bill.`;
const cheaperText = (c) => `${c.item}: ${formatINR(c.rate)} from ${c.supplier}, ${formatINR(c.cheaperRate)} from ${c.cheaperSupplier}.${c.saving > 0 ? ` ${formatINR(c.saving)} less on what you bought this month.` : ''}`;
const marginText = (m) => `${m.item}: buy ${formatINR(m.rate)}, MRP ${formatINR(m.mrp)} → ${m.percent}% margin.`;

function watchList(title, id, rows) {
  if (!rows.length) return null;
  return el(
    'div',
    { class: 'watch-block' },
    el('h3', { id }, title),
    el('ul', { class: 'watch-list', 'aria-labelledby': id }, rows.map((text) => el('li', {}, text))),
  );
}

/** Price watch for one supplier's items (supplier page), or null when there is nothing to say. */
export function priceWatchCard(ledgerKey) {
  const watch = priceWatch(getData().bills, { today: todayISO() });
  const mine = (row) => supplierKey(row.supplier) === ledgerKey;
  const blocks = [
    watchList('Rates that went up', 'pw-rises', watch.rises.filter(mine).map(riseText)),
    watchList('Cheaper from another supplier', 'pw-cheaper', watch.cheaper.filter(mine).map(cheaperText)),
    watchList('Your margin on MRP items', 'pw-margins', watch.margins.filter(mine).slice(0, 5).map(marginText)),
  ].filter(Boolean);
  if (!blocks.length) return null;
  return el(
    'section',
    { class: 'panel stack enter', 'aria-labelledby': 'pw-heading' },
    el('p', { class: 'eyebrow' }, 'Price watch'),
    el('h2', { id: 'pw-heading' }, 'Their prices'),
    ...blocks,
  );
}

/** The bill layout Hisaab learned for this supplier, with a way to forget it. */
export function layoutCard(ledgerKey, ctx) {
  const supplier = getData().suppliers.find((item) => item.key === ledgerKey);
  const columns = Object.entries(supplier?.layout?.columns ?? {});
  if (!columns.length) return null;
  return el(
    'section',
    { class: 'panel stack enter', 'aria-labelledby': 'layout-heading' },
    el('p', { class: 'eyebrow' }, 'Learned from your corrections'),
    el('h2', { id: 'layout-heading' }, 'Their bill layout'),
    el('p', { class: 'muted small' }, 'Hisaab uses this when it reads their next bill.'),
    el(
      'ul',
      { class: 'watch-list' },
      columns.map(([header, kind]) => el('li', {}, `“${header.toUpperCase()}” column: ${KIND_LABELS[kind] ?? kind}`)),
    ),
    el('button', {
      type: 'button',
      class: 'button ghost small',
      onClick: () => {
        if (!window.confirm('Forget the layout learned for this supplier?')) return;
        forgetSupplierLayout(ledgerKey);
        ctx.toast('Forgotten. Their next bill is read with the usual rules.');
        ctx.refresh();
      },
    }, 'Forget this layout'),
  );
}

/** Home-page card: rupees worth checking this month, linking to the audit page. */
export function moneyFoundCard() {
  const { bills, payments } = getData();
  if (!bills.length) return null;
  const found = moneyFound(bills, payments, todayISO());
  return el(
    'a',
    { class: 'money-found enter', href: '#/audit' },
    el('span', { class: 'eyebrow' }, 'Hisaab audit · last 30 days'),
    found.total > 0
      ? el('span', { class: 'money-found-amount' }, `${formatINR(found.total)} worth checking`)
      : el('span', { class: 'money-found-amount' }, 'Nothing to check ✓'),
    el('span', { class: 'muted small' }, 'Overcharges, price rises, cheaper suppliers and balance gaps →'),
  );
}

/** The full audit page (#/audit). */
export function renderAudit(view, ctx) {
  const { bills, payments } = getData();
  const today = todayISO();
  const found = moneyFound(bills, payments, today);
  const milan = khataMilan(bills, payments);
  const parts = [
    ['Overcharged lines', found.overcharged],
    ['Price rises', found.priceRises],
    ['Cheaper from another supplier', found.cheaperElsewhere],
    ['Balance gaps with suppliers', found.balanceGaps],
  ];

  view.append(
    el('p', { class: 'eyebrow' }, t('auditEyebrow')),
    el('h1', { tabindex: '-1', class: 'display' }, t('auditHeading')),
    el(
      'section',
      { class: 'panel stack', 'aria-labelledby': 'found-heading' },
      el('h2', { id: 'found-heading' }, `${formatINR(found.total)} worth checking this month`),
      el('dl', { class: 'facts' }, parts.map(([label, value]) => el('div', {}, el('dt', {}, label), el('dd', {}, formatINR(value))))),
      el('p', { class: 'muted small' }, 'These are things to check with the supplier, not losses for certain. Nothing is changed in your khata.'),
    ),
    el(
      'section',
      { class: 'panel stack', 'aria-labelledby': 'milan-all-heading' },
      el('p', { class: 'eyebrow' }, 'Khata milan'),
      el('h2', { id: 'milan-all-heading' }, 'Suppliers’ balances vs your khata'),
      milan.length
        ? el('ul', { class: 'milan-list' }, milan.map((entry) => milanRow(entry, ctx)))
        : el('p', { class: 'muted' }, 'No bill shows a supplier’s balance yet. Bills from Marg ERP and similar print “PREV.BAL” and “TOTAL O/S”; scan one to compare.'),
    ),
    el(
      'section',
      { class: 'panel stack', 'aria-labelledby': 'watch-all-heading' },
      el('p', { class: 'eyebrow' }, 'Price watch'),
      el('h2', { id: 'watch-all-heading' }, 'Prices across your suppliers'),
      watchList('Overcharged lines', 'aw-over', found.details.overcharges.map((o) => `${o.item} (${o.supplier}, bill ${o.billNumber || ''}): ${formatINR(o.extra)} more than qty × rate.`)) ??
        el('p', { class: 'muted small' }, 'No overcharged lines this month.'),
      watchList('Rates that went up', 'aw-rises', priceWatch(bills, { today }).rises.map((r) => `${r.supplier} · ${riseText(r)}`)),
      watchList('Cheaper from another supplier', 'aw-cheaper', found.details.cheaper.map(cheaperText)),
      watchList('Your margin on MRP items', 'aw-margins', found.details.margins.slice(0, 8).map((m) => `${m.supplier} · ${marginText(m)}`)),
    ),
  );
}
