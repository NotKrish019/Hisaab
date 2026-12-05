import { billsCsv, itemsCsv, paymentsCsv } from '../csvExport.js';
import { el } from '../dom.js';
import { todayISO } from '../format.js';
import { t } from '../i18n.js';
import { clearData, getData } from '../store.js';

/* eslint-disable no-alert -- native confirm dialogs are accessible and need no extra code. */

const DELETE_WORD = 'DELETE';

function download(text, fileName, type) {
  const link = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: fileName });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function exportSection(ctx) {
  const { bills, payments } = getData();
  const empty = !bills.length && !payments.length;
  const date = todayISO();
  const csv = (make, name) => () => {
    download(make(), `hisaab-${name}-${date}.csv`, 'text/csv;charset=utf-8');
    ctx.toast('Downloaded. It opens in Excel or Google Sheets.');
  };
  return el(
    'section',
    { class: 'panel stack', 'aria-labelledby': 'export-heading' },
    el('h2', { id: 'export-heading' }, t('exportHeading')),
    el('p', { class: 'muted small' }, 'Spreadsheet files (CSV) of everything in your khata.'),
    el(
      'div',
      { class: 'row' },
      el('button', { type: 'button', class: 'button secondary small', disabled: empty, onClick: csv(() => billsCsv(bills), 'bills') }, 'Bills'),
      el('button', { type: 'button', class: 'button secondary small', disabled: empty, onClick: csv(() => itemsCsv(bills), 'items') }, 'Bill items'),
      el('button', { type: 'button', class: 'button secondary small', disabled: empty, onClick: csv(() => paymentsCsv(payments), 'payments') }, 'Payments'),
    ),
  );
}

function deleteSection(ctx) {
  const account = ctx.account;
  const status = el('p', { class: 'status-line', role: 'status' });
  const input = el('input', { type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-describedby': 'delete-help' });
  const button = el('button', { type: 'button', class: 'button danger', disabled: true }, account ? 'Delete my account' : 'Delete everything on this phone');
  input.addEventListener('input', () => {
    button.disabled = input.value.trim().toUpperCase() !== DELETE_WORD;
  });
  button.addEventListener('click', async () => {
    button.disabled = true;
    if (!account) {
      clearData();
      ctx.toast('Everything on this phone was deleted.');
      ctx.navigate('#/');
      return;
    }
    status.textContent = 'Confirm with Google, then your khata is deleted…';
    try {
      await account.deleteAccount();
      location.replace('/');
    } catch (error) {
      button.disabled = false;
      status.textContent = error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request'
        ? 'Not deleted: the Google window was closed.'
        : 'Could not delete right now. Check the internet and try again.';
    }
  });
  const what = account
    ? 'This permanently deletes your Hisaab account and every bill, payment and supplier saved in it, on all your phones. It cannot be undone. Download a backup first if you may need it.'
    : 'This permanently deletes every bill, payment and supplier on this phone. It cannot be undone.';
  return el(
    'section',
    { class: 'panel stack', 'aria-labelledby': 'delete-heading' },
    el('h2', { id: 'delete-heading' }, account ? 'Delete account' : 'Delete data'),
    el('p', { class: 'small', id: 'delete-help' }, what, ` Type ${DELETE_WORD} to confirm.`),
    el('div', { class: 'field' }, el('label', { for: 'delete-confirm' }, `Type ${DELETE_WORD}`), Object.assign(input, { id: 'delete-confirm' })),
    button,
    status,
  );
}

/** #/account: who is signed in, exports, privacy, sign out and account deletion. */
export function renderAccount(view, ctx) {
  const account = ctx.account;
  const user = account?.user;
  const who = user
    ? el(
        'section',
        { class: 'panel stack', 'aria-labelledby': 'who-heading' },
        el('h2', { id: 'who-heading' }, 'Signed in'),
        el('p', {}, user.displayName || 'Google account', user.email ? el('span', { class: 'muted small' }, ` · ${user.email}`) : null),
        el('p', { class: 'muted small' }, 'Your khata is saved in your account and syncs to every phone you sign in on.'),
        el('button', {
          type: 'button',
          class: 'button ghost',
          onClick: async () => {
            if (!window.confirm('Sign out of Hisaab on this phone? Your khata stays safe in your account.')) return;
            await account.signOut();
          },
        }, t('signOut')),
      )
    : el(
        'section',
        { class: 'panel' },
        el('p', { class: 'muted small' }, 'Your khata is saved on this phone only. Download a backup from the Khata page now and then.'),
      );

  view.replaceChildren(
    el('p', { class: 'eyebrow' }, t('accountEyebrow')),
    el('h1', { tabindex: '-1', class: 'display' }, t('accountHeading')),
    who,
    exportSection(ctx),
    el(
      'section',
      { class: 'panel stack', 'aria-labelledby': 'privacy-heading' },
      el('h2', { id: 'privacy-heading' }, t('privacyHeading')),
      el('p', { class: 'muted small' }, 'Bill photos are read on Hisaab’s own server and are not stored. No ads, no tracking, and your khata is never sold or shared.'),
      el('a', { href: '/privacy.html' }, 'Read the privacy policy'),
    ),
    deleteSection(ctx),
  );
}
