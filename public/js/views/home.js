import { el } from '../dom.js';
import { addDays, formatDate, formatINR, todayISO } from '../format.js';
import { buildLedgers } from '../ledger.js';
import { initials, morphName, noteColour, stagger } from '../motion.js';
import { buildSampleData } from '../sampleData.js';
import { clearData, getData, parseData, replaceData } from '../store.js';
import { rupeeNote } from './components.js';
import { moneyFoundCard } from './audit.js';
import { renderVoicePanel } from './voice.js';

/* eslint-disable no-alert -- native confirm dialogs are accessible and need no extra code. */

function supplierRow(ledger, allKeys) {
  const details = [ledger.paidTill ? `Paid till ${formatDate(ledger.paidTill)}` : 'Nothing paid yet'];
  if (ledger.unpaidCount) details.push(`${ledger.unpaidCount} unpaid bill${ledger.unpaidCount > 1 ? 's' : ''}`);

  let amountText = formatINR(ledger.balanceDue);
  let amountClass = 'ledger-amount is-due';
  if (ledger.balanceDue === 0) {
    amountText = ledger.advance > 0 ? `${formatINR(ledger.advance)} adv.` : 'Settled';
    amountClass = 'ledger-amount is-clear';
  }
  const amount = el('span', { class: amountClass }, amountText);
  amount.style.viewTransitionName = morphName(ledger.key, 'amount');
  const name = el('span', { class: 'ledger-name' }, ledger.name);
  name.style.viewTransitionName = morphName(ledger.key, 'name');

  return el(
    'li',
    { class: 'ledger-row enter' },
    el(
      'a',
      { class: 'ledger-link', href: `#/supplier/${encodeURIComponent(ledger.key)}` },
      el('span', { class: `note-chip ${noteColour(ledger.key, allKeys)}`, 'aria-hidden': 'true' }, initials(ledger.name)),
      el('span', { class: 'ledger-text' }, name, el('span', { class: 'ledger-meta' }, details.join(' · '))),
      amount,
      ledger.balanceDue > 0 ? el('span', { class: 'visually-hidden' }, ' due') : null,
    ),
  );
}

/** A red cloth bahi-khata with "शुभ लाभ", the traditional ledger cover. */
function bahiBook() {
  return el(
    'div',
    { class: 'bahi', 'aria-hidden': 'true' },
    el('span', { class: 'bahi-string' }),
    el('span', { class: 'bahi-title' }, 'शुभ लाभ'),
    el('span', { class: 'bahi-sub' }, 'हिसाब'),
  );
}

function downloadBackup(ctx) {
  const blob = new Blob([JSON.stringify(getData(), null, 2)], { type: 'application/json' });
  const link = el('a', { href: URL.createObjectURL(blob), download: `hisaab-backup-${todayISO()}.json` });
  link.click();
  URL.revokeObjectURL(link.href);
  ctx.toast('Backup downloaded.');
}

async function restoreBackup(event, ctx) {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  try {
    const data = parseData(JSON.parse(await file.text()));
    const message = `Restore ${data.bills.length} bills and ${data.payments.length} payments? This replaces what is on this phone.`;
    if (!window.confirm(message)) return;
    replaceData(data);
    ctx.toast('Backup restored.');
    ctx.refresh();
  } catch {
    ctx.toast('That file is not a valid Hisaab backup.');
  }
}

export function renderHome(view, ctx) {
  const { bills, payments, suppliers } = getData();
  const ledgers = buildLedgers(bills, payments, suppliers);

  const loadSample = () => {
    if (bills.length && !window.confirm('Replace your data with sample data?')) return;
    replaceData(buildSampleData(todayISO()));
    ctx.toast('Sample shop loaded.');
    ctx.refresh();
  };

  view.append(
    el('p', { class: 'eyebrow' }, 'Your bahi-khata'),
    el('h1', { tabindex: '-1', class: 'display' }, ledgers.length ? 'Who you owe' : 'Namaste'),
  );

  if (!ledgers.length) {
    view.append(
      el(
        'section',
        { class: 'empty-state', 'aria-labelledby': 'start-heading' },
        bahiBook(),
        el('h2', { id: 'start-heading' }, 'Your ledger, without the ink'),
        el(
          'p',
          {},
          'Snap a supplier bill. Hisaab reads it, keeps each supplier’s account, tells you what you owe and catches overcharges.',
        ),
        el(
          'div',
          { class: 'row center' },
          el('a', { class: 'button', href: '#/add' }, 'Scan your first bill'),
          el('button', { type: 'button', class: 'button ghost', onClick: loadSample }, 'Try a sample shop'),
        ),
      ),
      renderVoicePanel(ctx),
    );
  } else {
    const weekAgo = addDays(todayISO(), -6);
    const thisWeek = bills.filter((bill) => bill.billDate >= weekAgo);
    const totalDue = ledgers.reduce((sum, ledger) => sum + ledger.balanceDue, 0);
    const withDues = ledgers.filter((ledger) => ledger.balanceDue > 0).length;

    const allKeys = ledgers.map((ledger) => ledger.key);
    const rows = ledgers.map((ledger) => supplierRow(ledger, allKeys));
    stagger(rows, 2);

    view.append(
      rupeeNote({
        label: 'You owe in total',
        amount: totalDue,
        footer: `${withDues} supplier${withDues === 1 ? '' : 's'} waiting · ${thisWeek.length} bills this week (${formatINR(thisWeek.reduce((s, b) => s + b.total, 0))})`,
      }),
      ...[moneyFoundCard()].filter(Boolean), // native append would print "null"
      renderVoicePanel(ctx),
      el(
        'section',
        { class: 'ledger-page', 'aria-labelledby': 'owe-heading' },
        el(
          'div',
          { class: 'ledger-head' },
          el('h2', { id: 'owe-heading' }, 'Khata'),
          el('span', { class: 'ledger-head-note' }, `${ledgers.length} suppliers`),
        ),
        el('ul', { class: 'ledger-list' }, rows),
      ),
    );
  }

  const restoreInput = el('input', {
    type: 'file',
    id: 'restore-file',
    accept: 'application/json,.json',
    class: 'visually-hidden',
    tabindex: '-1',
    onChange: (event) => restoreBackup(event, ctx),
  });
  view.append(
    el(
      'section',
      { class: 'panel stack', 'aria-labelledby': 'data-heading' },
      el('h2', { id: 'data-heading', class: 'small-caps' }, 'Your khata is yours'),
      el('p', { class: 'muted small' }, 'Bills and payments are kept on this phone and, when you sign in, in your own account. Bill photos and voice clips go to our own server only to be read, and are never stored.'),
      el(
        'div',
        { class: 'row' },
        el(
          'button',
          { type: 'button', class: 'button ghost small', onClick: () => downloadBackup(ctx), disabled: !bills.length && !payments.length },
          'Download backup',
        ),
        restoreInput,
        el('button', { type: 'button', class: 'button ghost small', onClick: () => restoreInput.click() }, 'Restore backup'),
        ledgers.length ? el('button', { type: 'button', class: 'button ghost small', onClick: loadSample }, 'Load sample shop') : null,
        ledgers.length
          ? el(
              'button',
              {
                type: 'button',
                class: 'button danger small',
                onClick: () => {
                  if (!window.confirm('Delete all bills and payments from this phone? This cannot be undone.')) return;
                  clearData();
                  ctx.toast('All data deleted.');
                  ctx.refresh();
                },
              },
              'Delete all data',
            )
          : null,
      ),
    ),
  );
}
