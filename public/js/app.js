import { fetchStatus, setTokenProvider } from './api.js';
import { COLLECTIONS, startSync, stopSync } from './cloud.js';
import { el, svgIcon } from './dom.js';
import { deleteAccountAndData, idToken, initFirebase, signOutEverywhereOnThisPhone, watchUser } from './firebase.js';
import { syncShellLabels, t, toggleLang } from './i18n.js';
import { riseWords, transition } from './motion.js';
import { forgetAccount, getPendingUpi, loadStore } from './store.js';
import { renderAccount } from './views/account.js';
import { renderAddBill } from './views/addBill.js';
import { renderAudit } from './views/audit.js';
import { renderEditBill } from './views/billForm.js';
import { renderHome } from './views/home.js';
import { renderLogin } from './views/login.js';
import { renderPayment } from './views/payment.js';
import { renderSupplier } from './views/supplier.js';
import { resetConversation } from './views/voice.js';

const TOAST_MS = 3500;

/** depth decides the slide direction: deeper pages slide in from the right. */
const routes = [
  { pattern: /^\/?$/, tab: 'home', depth: 0, titleKey: 'titleHome', render: (view, ctx) => renderHome(view, ctx) },
  { pattern: /^\/add$/, tab: 'add', depth: 1, titleKey: 'titleAdd', render: (view, ctx) => renderAddBill(view, ctx) },
  {
    pattern: /^\/bill\/(.+)\/edit$/,
    tab: 'home',
    depth: 2,
    titleKey: 'titleEditBill',
    render: (view, ctx, match) => renderEditBill(view, decodeURIComponent(match[1]), ctx),
  },
  { pattern: /^\/account$/, tab: 'home', depth: 1, titleKey: 'titleAccount', render: (view, ctx) => renderAccount(view, ctx) },
  { pattern: /^\/audit$/, tab: 'home', depth: 1, titleKey: 'titleAudit', render: (view, ctx) => renderAudit(view, ctx) },
  {
    pattern: /^\/pay$/,
    tab: 'pay',
    depth: 2,
    titleKey: 'titlePay',
    render: (view, ctx, match, params) => renderPayment(view, ctx, params),
  },
  {
    pattern: /^\/supplier\/(.+)$/,
    tab: 'home',
    depth: 1,
    titleKey: 'titleSupplier',
    render: (view, ctx, match) => renderSupplier(view, decodeURIComponent(match[1]), ctx),
  },
];

const viewRoot = document.getElementById('view');
const toastNode = document.getElementById('toast');
let toastTimer;
let firstRender = true;
let focusNextInitial = false;
let currentDepth = 0;

// The page routes on the URL hash, so the skip link must not change it: move focus instead.
document.querySelector('.skip-link')?.addEventListener('click', (event) => {
  event.preventDefault();
  document.getElementById('main')?.focus();
});

const ctx = {
  aiEnabled: false,
  voiceEnabled: false,
  ttsEnabled: false,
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
  if (document.body.classList.contains('signed-out')) return;
  const [path, query = ''] = (location.hash.slice(1) || '/').split('?');
  const route = routes.find((candidate) => candidate.pattern.test(path)) ?? routes[0];
  const match = path.match(route.pattern) ?? [];
  const direction = route.depth < currentDepth ? 'back' : 'forward';
  const animatePage = !firstRender && !keepFocus;
  currentDepth = route.depth;

  const update = () => {
    syncShellLabels();
    viewRoot.replaceChildren();
    route.render(viewRoot, ctx, match, new URLSearchParams(query));
    const heading = viewRoot.querySelector('h1');
    if (heading && !keepFocus) riseWords(heading);
    document.title = `${t(route.titleKey)} · Hisaab`;

    for (const link of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.tab-bar a'))) {
      if (link.dataset.route === route.tab) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    // Move focus to the new page heading so screen readers announce the change.
    if (animatePage || focusNextInitial) {
      focusNextInitial = false;
      heading?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  };

  if (animatePage) transition(update, direction);
  else update();
  firstRender = false;
}

let appOpen = false;
let pendingRoute = '';

/** Shows the khata (after sign-in, or straight away when sign-in is not set up). */
function openApp() {
  focusNextInitial = document.body.classList.contains('signed-out');
  if (location.pathname === '/login' || location.hash === '#/login') {
    const target = pendingRoute && pendingRoute !== '#/login' ? `/${pendingRoute}` : '/';
    pendingRoute = '';
    history.replaceState(null, '', target);
  }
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
const langToggle = document.getElementById('lang-toggle');
if (langToggle) {
  langToggle.addEventListener('click', () => {
    toggleLang();
    syncShellLabels();
    render({ keepFocus: true });
  });
}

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
      resetConversation();
      forgetAccount();
      await signOutEverywhereOnThisPhone().catch(() => {});
      location.replace('/login');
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
  accountButton.replaceChildren(
    svgIcon([
      'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
      'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    ]),
  );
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

function cachedAuthConfig() {
  try {
    return JSON.parse(localStorage.getItem(AUTH_CONFIG_KEY) ?? 'null');
  } catch {
    return null;
  }
}

/** The server's capabilities. A first-time visitor must not slip past sign-in just because the
 * server was still waking up, so wait for it (while online) instead of assuming "offline". */
async function loadStatus() {
  let status = await fetchStatus();
  for (let attempt = 0; attempt < 4 && status.unreachable && navigator.onLine && !cachedAuthConfig(); attempt += 1) {
    status = await fetchStatus(15_000);
  }
  return status;
}

/** Signed out: remember where they were headed, then show the sign-in screen at /login. */
function showSignedOut() {
  stopSync();
  resetConversation();
  ctx.account = null;
  accountButton.hidden = true;
  if (location.pathname !== '/login' && location.hash && location.hash !== '#/login') {
    pendingRoute = location.hash;
  }
  if (location.pathname !== '/login' || location.hash) {
    history.replaceState(null, '', '/login');
  }
  document.body.classList.add('signed-out');
  document.title = 'Sign in · Hisaab';
  viewRoot.replaceChildren();
  renderLogin(viewRoot);
  viewRoot.querySelector('h1')?.focus({ preventScroll: true });
}

/**
 * Firebase could not start. An outdated service worker can block the SDK: update it and
 * reload, once per session. Otherwise explain that sign-in needs the internet once.
 */
async function recoverFromFirebaseError(error) {
  console.warn('Firebase could not start', error);
  if (navigator.onLine && navigator.serviceWorker?.controller && !sessionStorage.getItem('hisaab:sdk-retry')) {
    sessionStorage.setItem('hisaab:sdk-retry', '1');
    const registration = await navigator.serviceWorker.getRegistration().catch(() => null);
    await registration?.update().catch(() => {});
    setTimeout(() => location.reload(), 800);
    return;
  }
  showMessage('Connect to the internet once to sign in. After that, Hisaab also works offline.');
}

/** Turns on scanning, voice and speech as the server reports them, and registers the service worker. */
function applyStatus(status) {
  ctx.aiEnabled = Boolean(status.aiEnabled);
  ctx.voiceEnabled = Boolean(status.voiceEnabled);
  ctx.ttsEnabled = Boolean(status.ttsEnabled);
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

async function start() {
  loadStore();
  syncShellLabels();
  showMessage('Opening your khata…');
  // Ask the server what it can do (bill scanning, voice, sign-in) before the first paint.
  const status = await loadStatus();
  if (status.unreachable && navigator.onLine && !cachedAuthConfig()) {
    showMessage('Could not reach Hisaab just now. Check your connection and refresh to sign in.');
    return;
  }
  applyStatus(status);

  const authConfig = authConfigFrom(status);
  if (!authConfig) {
    showSettingsButton();
    openApp(); // sign-in not set up: the khata lives on this phone only
    return;
  }
  try {
    await initFirebase(authConfig);
  } catch (error) {
    await recoverFromFirebaseError(error);
    return;
  }
  setTokenProvider(idToken);
  watchUser(async (user) => {
    if (!user) {
      showSignedOut();
      return;
    }
    showMessage('Opening your khata…');
    await startSync(user, { onRemoteChange: refreshFromCloud, onError: (message) => ctx.toast(message) });
    showAccount(user);
    openApp();
  });
}

start();
