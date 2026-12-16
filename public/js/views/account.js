import { billsCsv, itemsCsv, paymentsCsv } from '../csvExport.js';
import { el } from '../dom.js';
import { todayISO } from '../format.js';
import { LANGUAGES, getLang, t } from '../i18n.js';
import { applyLanguage } from '../shell.js';
import { getAutoSpeak, setAutoSpeak } from '../speech.js';
import { getTextSize, getTheme, setTextSize, setTheme } from '../theme.js';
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

/** A row of buttons where exactly one is chosen. */
function segmented(label, options, current, onPick) {
  const group = el('div', { class: 'segmented', role: 'group', 'aria-label': label });
  const pick = (chosen, value) => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button === chosen));
    onPick(value);
  };
  const buttons = options.map(({ value, text, attrs = {} }) => {
    const button = el('button', { type: 'button', 'aria-pressed': String(value === current), ...attrs }, text);
    button.addEventListener('click', () => pick(button, value));
    return button;
  });
  group.append(...buttons);
  return el('div', { class: 'setting' }, el('p', { class: 'setting-title', 'aria-hidden': 'true' }, label), group);
}

/** Language, light or dark, text size and spoken replies. */
function appearanceSection(ctx) {
  return el(
    'section',
    { class: 'panel', 'aria-labelledby': 'look-heading' },
    el('h2', { id: 'look-heading' }, 'Language and display'),
    el('p', { class: 'muted small' }, 'Choose how Hisaab looks and talks. You can also pull the lamp cord at the top to switch light and dark.'),
    segmented(
      'Language',
      LANGUAGES.map((lang) => ({ value: lang.code, text: lang.name, attrs: { lang: lang.htmlLang, 'data-no-translate': '' } })),
      getLang(),
      (code) => {
        if (code === getLang()) return;
        applyLanguage(code);
        ctx.refresh();
      },
    ),
    segmented(
      'Theme',
      [{ value: 'light', text: 'Light' }, { value: 'dark', text: 'Dark' }],
      getTheme(),
      (theme) => setTheme(theme),
    ),
    segmented(
      'Text size',
      [
        { value: 'md', text: 'A', attrs: { 'aria-label': 'Normal' } },
        { value: 'lg', text: 'A', attrs: { 'data-size': 'lg', 'aria-label': 'Large' } },
        { value: 'xl', text: 'A', attrs: { 'data-size': 'xl', 'aria-label': 'Extra large' } },
      ],
      getTextSize(),
      (size) => setTextSize(size),
    ),
    segmented(
      'Speak answers out loud',
      [{ value: 'on', text: 'On' }, { value: 'off', text: 'Off' }],
      getAutoSpeak() ? 'on' : 'off',
      (value) => setAutoSpeak(value === 'on'),
    ),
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
    appearanceSection(ctx),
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
