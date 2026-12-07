import { el } from '../dom.js';
import { addDays, formatDate, formatINR, todayISO } from '../format.js';
import { t } from '../i18n.js';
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
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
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

/** First visit: invite a first scan, or a sample shop to explore. */
function emptyState(loadSample) {
  return el(
    'section',
    { class: 'empty-state', 'aria-labelledby': 'start-heading' },
    bahiBook(),
    el('h2', { id: 'start-heading' }, t('homeEmptyTitle')),
    el('p', {}, t('homeEmptyDesc')),
    el(
      'div',
      { class: 'row center' },
      el('a', { class: 'button', href: '#/add' }, t('homeScanFirst')),
      el('button', { type: 'button', class: 'button ghost', onClick: loadSample }, t('homeTrySample')),
    ),
  );
}

/** The week at a glance: total owed, suppliers waiting, and bills added in the last 7 days. */
export function weekSummary(bills, ledgers, today) {
  const weekAgo = addDays(today, -6);
  const thisWeek = bills.filter((bill) => bill.billDate >= weekAgo);
  return {
    totalDue: ledgers.reduce((sum, ledger) => sum + ledger.balanceDue, 0),
    withDues: ledgers.filter((ledger) => ledger.balanceDue > 0).length,
    billsThisWeek: thisWeek.length,
    spentThisWeek: thisWeek.reduce((sum, bill) => sum + bill.total, 0),
  };
}

/** The suppliers, most owed first, each opening their own page. */
function ledgerSection(ledgers) {
  const allKeys = ledgers.map((ledger) => ledger.key);
  const rows = ledgers.map((ledger) => supplierRow(ledger, allKeys));
  stagger(rows, 2);
  return el(
    'section',
    { class: 'ledger-page', 'aria-labelledby': 'owe-heading' },
    el(
      'div',
      { class: 'ledger-head' },
      el('h2', { id: 'owe-heading' }, t('homeKhataHeading')),
      el('span', { class: 'ledger-head-note' }, `${ledgers.length} suppliers`),
    ),
    el('ul', { class: 'ledger-list' }, rows),
  );
}

function khataOverview(bills, ledgers) {
  const week = weekSummary(bills, ledgers, todayISO());
  const note = rupeeNote({
    label: t('homeYouOweTotal'),
    amount: week.totalDue,
    footer: `${week.withDues} supplier${week.withDues === 1 ? '' : 's'} waiting · ${week.billsThisWeek} bills this week (${formatINR(week.spentThisWeek)})`,
  });
  return [note, moneyFoundCard(), ledgerSection(ledgers)];
}

/** Backup, restore, sample data and delete-all. */
function dataPanel(ctx, { hasData, hasLedgers, loadSample }) {
  const restoreInput = el('input', {
    type: 'file',
    id: 'restore-file',
    accept: 'application/json,.json',
    hidden: true,
    'aria-hidden': 'true',
    onChange: (event) => restoreBackup(event, ctx),
  });
  const deleteAll = () => {
    if (!window.confirm('Delete all bills and payments from this phone? This cannot be undone.')) return;
    clearData();
    ctx.toast('All data deleted.');
    ctx.refresh();
  };
  const button = (label, onClick, extra = {}) => el('button', { type: 'button', class: 'button ghost small', onClick, ...extra }, label);
  return el(
    'section',
    { class: 'panel stack', 'aria-labelledby': 'data-heading' },
    el('h2', { id: 'data-heading', class: 'small-caps' }, t('homeDataHeading')),
    el('p', { class: 'muted small' }, 'Bills and payments are kept on this phone and, when you sign in, in your own account. Bill photos and voice clips go to our own server only to be read, and are never stored.'),
    el(
      'div',
      { class: 'row' },
      button(t('homeDownloadBackup'), () => downloadBackup(ctx), { disabled: !hasData }),
      restoreInput,
      button(t('homeRestoreBackup'), () => restoreInput.click()),
      hasLedgers ? button(t('homeLoadSample'), loadSample) : null,
      hasLedgers ? button(t('homeDeleteAll'), deleteAll, { class: 'button danger small' }) : null,
    ),
  );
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
    el('p', { class: 'eyebrow' }, t('homeEyebrow')),
    el('h1', { tabindex: '-1', class: 'display' }, ledgers.length ? t('homeHeadingDue') : t('homeHeadingEmpty')),
  );
  if (ledgers.length) {
    const [note, found, list] = khataOverview(bills, ledgers);
    // native append would print "null" for a missing card
    view.append(...[note, found, renderVoicePanel(ctx), list].filter(Boolean));
  } else {
    view.append(emptyState(loadSample), renderVoicePanel(ctx));
  }
  view.append(dataPanel(ctx, { hasData: Boolean(bills.length || payments.length), hasLedgers: Boolean(ledgers.length), loadSample }));
}
