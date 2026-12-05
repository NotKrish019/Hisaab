import { fetchStatus, setTokenProvider } from './api.js';
import { COLLECTIONS, startSync, stopSync } from './cloud.js';
import { el } from './dom.js';
import { deleteAccountAndData, idToken, initFirebase, signOutEverywhereOnThisPhone, watchUser } from './firebase.js';
import { riseWords, transition } from './motion.js';
import { forgetAccount, getPendingUpi, loadStore } from './store.js';
import { renderAccount } from './views/account.js';
import { renderAddBill } from './views/addBill.js';
import { renderAudit } from './views/audit.js';
import { renderHome } from './views/home.js';
import { renderLogin } from './views/login.js';
import { renderPayment } from './views/payment.js';
import { renderSupplier } from './views/supplier.js';

const TOAST_MS = 3500;

/** depth decides the slide direction: deeper pages slide in from the right. */
const routes = [
  { pattern: /^\/?$/, tab: 'home', depth: 0, title: 'Suppliers', render: (view, ctx) => renderHome(view, ctx) },
  { pattern: /^\/add$/, tab: 'add', depth: 1, title: 'Add a bill', render: (view, ctx) => renderAddBill(view, ctx) },
  { pattern: /^\/account$/, tab: 'home', depth: 1, title: 'Account', render: (view, ctx) => renderAccount(view, ctx) },
  { pattern: /^\/audit$/, tab: 'home', depth: 1, title: 'Hisaab audit', render: (view, ctx) => renderAudit(view, ctx) },
  {
    pattern: /^\/pay$/,
    tab: 'pay',
    depth: 2,
    title: 'Record a payment',
    render: (view, ctx, match, params) => renderPayment(view, ctx, params),
  },
  {
    pattern: /^\/supplier\/(.+)$/,
    tab: 'home',
    depth: 1,
    title: 'Supplier account',
    render: (view, ctx, match) => renderSupplier(view, decodeURIComponent(match[1]), ctx),
  },
];

const viewRoot = document.getElementById('view');
const toastNode = document.getElementById('toast');
let toastTimer;
let firstRender = true;
let currentDepth = 0;

const ctx = {
  aiEnabled: false,
  voiceEnabled: false,
  navigate(hash) {
    if (location.hash === hash) render();
    else location.hash = hash;
  },
  refresh: () => render({ keepFocus: true }),
  toast(message) {
    clearTimeout(toastTimer);
    toastNode.textContent = message;
    toastNode.classList.remove('is-shown');
    void toastNode.offsetWidth; // restart the slide-in animation
    toastNode.classList.add('is-shown');
    toastTimer = setTimeout(() => {
      toastNode.classList.remove('is-shown');
      toastNode.textContent = '';
    }, TOAST_MS);
  },
};

function render({ keepFocus = false } = {}) {
  const [path, query = ''] = (location.hash.slice(1) || '/').split('?');
  const route = routes.find((candidate) => candidate.pattern.test(path)) ?? routes[0];
  const match = path.match(route.pattern) ?? [];
  const direction = route.depth < currentDepth ? 'back' : 'forward';
  const animatePage = !firstRender && !keepFocus;
  currentDepth = route.depth;

  const update = () => {
    viewRoot.replaceChildren();
    route.render(viewRoot, ctx, match, new URLSearchParams(query));
    const heading = viewRoot.querySelector('h1');
    if (heading && !keepFocus) riseWords(heading);
    document.title = `${route.title} · Hisaab`;

    for (const link of document.querySelectorAll('.tab-bar a')) {
      if (link.dataset.route === route.tab) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    // Move focus to the new page heading so screen readers announce the change.
    if (animatePage) {
      heading?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  };

  if (animatePage) transition(update, direction);
  else update();
  firstRender = false;
}

let appOpen = false;

/** Shows the khata (after sign-in, or straight away when sign-in is not set up). */
function openApp() {
  document.body.classList.remove('signed-out');
  if (!appOpen) {
    appOpen = true;
    window.addEventListener('hashchange', () => render());
  }
  // Back from a UPI app after the phone reloaded the tab: go straight to "did it go through?".
  if (getPendingUpi() && !location.hash.startsWith('#/pay')) history.replaceState(null, '', '#/pay');
  firstRender = true;
  render();
}

/** Data arrived from another phone: redraw, unless the shopkeeper is mid-entry. */
function refreshFromCloud() {
  const typing = viewRoot.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  const talking = viewRoot.querySelector('.chat-row');
  const onList = /^#?\/?(supplier\/.*)?$/.test(location.hash);
  if (onList && !typing && !talking) render({ keepFocus: true });
}

function showMessage(text) {
  viewRoot.replaceChildren(el('p', { class: 'status-line login-wait', role: 'status' }, text));
}

const accountButton = document.getElementById('account-button');

function showAccount(user) {
  const label = user.displayName || user.phoneNumber || user.email || 'Signed in';
  const initial = (user.displayName || user.email || '').trim().charAt(0).toUpperCase() || '₹';
  accountButton.replaceChildren(
    user.photoURL
      ? el('img', { src: user.photoURL, alt: '', referrerpolicy: 'no-referrer' })
      : el('span', { 'aria-hidden': 'true' }, initial),
  );
  accountButton.setAttribute('aria-label', `Account and settings: ${label}`);
  accountButton.title = label;
  accountButton.hidden = false;
  accountButton.onclick = () => ctx.navigate('#/account');
  ctx.account = {
    user,
    async signOut() {
      stopSync();
      forgetAccount();
      await signOutEverywhereOnThisPhone().catch(() => {});
      location.replace('/');
    },
    async deleteAccount() {
      stopSync();
      await deleteAccountAndData(COLLECTIONS);
      forgetAccount();
    },
  };
}

/** Without sign-in, the same button opens settings (export, privacy, delete data). */
function showSettingsButton() {
  accountButton.replaceChildren(el('span', { 'aria-hidden': 'true' }, '⚙'));
  accountButton.setAttribute('aria-label', 'Settings');
  accountButton.hidden = false;
  accountButton.onclick = () => ctx.navigate('#/account');
}

const AUTH_CONFIG_KEY = 'hisaab:auth-config:v1';

/** The Firebase config from the server, remembered so a signed-in phone can open offline. */
function authConfigFrom(status) {
  try {
    if (!status.offline) {
      if (status.auth) localStorage.setItem(AUTH_CONFIG_KEY, JSON.stringify(status.auth));
      else localStorage.removeItem(AUTH_CONFIG_KEY);
      return status.auth ?? null;
    }
    return JSON.parse(localStorage.getItem(AUTH_CONFIG_KEY) ?? 'null');
  } catch {
    return status.auth ?? null;
  }
}

async function start() {
  loadStore();
  // Ask the server what it can do (bill scanning, voice, sign-in) before the first paint.
  const status = await fetchStatus();
  ctx.aiEnabled = Boolean(status.aiEnabled);
  ctx.voiceEnabled = Boolean(status.voiceEnabled);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  const authConfig = authConfigFrom(status);
  if (!authConfig) {
    showSettingsButton();
    openApp(); // sign-in not set up: the khata lives on this phone only
    return;
  }

  showMessage('Opening your khata…');
  try {
    await initFirebase(authConfig);
  } catch (error) {
    console.warn('Firebase could not start', error);
    // An outdated service worker can block the SDK: update it and reload, once per session.
    if (navigator.onLine && navigator.serviceWorker?.controller && !sessionStorage.getItem('hisaab:sdk-retry')) {
      sessionStorage.setItem('hisaab:sdk-retry', '1');
      const registration = await navigator.serviceWorker.getRegistration().catch(() => null);
      await registration?.update().catch(() => {});
      setTimeout(() => location.reload(), 800);
      return;
    }
    showMessage('Connect to the internet once to sign in. After that, Hisaab also works offline.');
    return;
  }
  setTokenProvider(idToken);
  watchUser(async (user) => {
    if (!user) {
      stopSync();
      ctx.account = null;
      accountButton.hidden = true;
      document.body.classList.add('signed-out');
      document.title = 'Sign in · Hisaab';
      viewRoot.replaceChildren();
      renderLogin(viewRoot);
      return;
    }
    showMessage('Opening your khata…');
    await startSync(user, { onRemoteChange: refreshFromCloud, onError: (message) => ctx.toast(message) });
    showAccount(user);
    openApp();
  });
}

start();
