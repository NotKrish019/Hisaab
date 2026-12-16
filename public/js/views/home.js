import { el, svgIcon } from '../dom.js';
import { formatDate, formatINR, todayISO } from '../format.js';
import { t } from '../i18n.js';
import { weekSummary } from '../messages.js';
import { buildLedgers } from '../ledger.js';
import { initials, morphName, noteColour, stagger } from '../motion.js';
import { buildSampleData } from '../sampleData.js';
import { clearData, getData, parseData, replaceData } from '../store.js';
import { emptyArt, summaryCard } from './components.js';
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

/** "Good morning" and so on, by the clock on this phone. */
function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

const ICONS = {
  scan: ['M4 8h3l2-3h6l2 3h3v11H4z', 'M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  pay: ['M7 5h10M7 9h10M7 5c5 0 5 8 0 8l7 7'],
  voice: ['M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z', 'M5 11a7 7 0 0 0 14 0M12 18v3'],
  audit: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M20 20l-4-4M8 11l2 2 4-4'],
};

/** Four big buttons for what a shopkeeper does most. */
function quickActions() {
  const icon = (name) => el('span', { class: 'quick-action-icon', 'aria-hidden': 'true' }, svgIcon(ICONS[name]));
  const askByVoice = () => {
    const mic = /** @type {HTMLButtonElement | null} */ (document.querySelector('.voice-panel .mic-button'));
    if (mic && !mic.hidden) mic.click();
    else document.getElementById('voice-input')?.focus();
  };
  return el(
    'nav',
    { class: 'quick-actions', 'aria-label': 'Quick actions' },
    el('a', { class: 'quick-action', href: '#/add' }, icon('scan'), t('navScan')),
    el('a', { class: 'quick-action', href: '#/pay' }, icon('pay'), 'Record payment'),
    el('button', { type: 'button', class: 'quick-action is-voice', onClick: askByVoice }, icon('voice'), 'Ask by voice'),
    el('a', { class: 'quick-action', href: '#/audit' }, icon('audit'), 'Check bills'),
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
    emptyArt(),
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
      el('span', { class: 'ledger-head-note' }, `${ledgers.length} supplier${ledgers.length === 1 ? '' : 's'}`),
    ),
    el('ul', { class: 'ledger-list' }, rows),
  );
}

function overviewCard(bills, ledgers) {
  const week = weekSummary(bills, ledgers, todayISO());
  return summaryCard({
    label: t('homeYouOweTotal'),
    amount: week.totalDue,
    stats: [
      ['Suppliers waiting', String(week.withDues)],
      ['Bills this week', String(week.billsThisWeek)],
      ['Bought this week', formatINR(week.spentThisWeek)],
    ],
  });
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

  const data = dataPanel(ctx, { hasData: Boolean(bills.length || payments.length), hasLedgers: Boolean(ledgers.length), loadSample });
  view.append(el('p', { class: 'eyebrow greeting' }, greeting()), el('h1', { tabindex: '-1', class: 'display' }, ledgers.length ? t('homeHeadingDue') : t('homeHeadingEmpty')));
  if (!ledgers.length) {
    view.append(emptyState(loadSample), quickActions(), renderVoicePanel(ctx), data);
    return;
  }
  const found = moneyFoundCard();
  found?.classList.add('is-priority');
  const voice = renderVoicePanel(ctx);
  voice.classList.add('is-priority');
  // Phones: summary, actions, voice, then the list. Wide screens: the list on the left, voice beside it.
  view.append(
    overviewCard(bills, ledgers),
    quickActions(),
    el('div', { class: 'cols' }, el('div', { class: 'col-main' }, ledgerSection(ledgers)), el('div', { class: 'col-side' }, ...[voice, found, data].filter(Boolean))),
  );
}
