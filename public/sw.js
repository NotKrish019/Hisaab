// Network-first service worker: always fresh when online, still opens offline.
const CACHE = 'hisaab-v34';
const SHELL = [
  '/', '/index.html', '/login', '/styles.css', '/icon.svg', '/manifest.webmanifest',
  '/js/app.js', '/js/api.js', '/js/assistant.js', '/js/audit.js', '/js/config.js', '/js/csvExport.js', '/js/i18n.js', '/js/layoutLearning.js', '/js/intent.js', '/js/recorder.js', '/js/speech.js', '/js/checks.js', '/js/camera.js', '/js/cloud.js', '/js/contacts.js', '/js/firebase.js', '/js/dom.js', '/js/format.js', '/js/image.js', '/js/itemMemory.js',
  '/js/ledger.js', '/js/messages.js', '/js/motion.js', '/js/sampleData.js', '/js/store.js', '/js/supplierMatch.js', '/js/validate.js',
  '/js/boot.js', '/js/translate.js', '/js/lang/catalog.js', '/js/theme.js', '/js/orb.js', '/js/shell.js',
  '/img/icon-192.png', '/privacy.html', '/delete-account.html',
  '/js/views/account.js', '/js/views/addBill.js', '/js/views/audit.js', '/js/views/billForm.js', '/js/views/components.js', '/js/views/home.js',
  '/js/views/login.js', '/js/views/payment.js', '/js/views/supplier.js', '/js/views/voice.js', '/js/views/voiceCards.js', '/js/views/voiceOrb.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

// The pinned Firebase SDK never changes at a given version, so serve it from the cache:
// a signed-in shopkeeper can then open the app with no network.
const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/13.3.0/';

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'GET' && url.href.startsWith(FIREBASE_SDK)) {
    event.respondWith(
      caches.match(event.request).then(
        (cached) =>
          cached ||
          fetch(event.request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(event.request, copy));
            }
            return response;
          }),
      ),
    );
    return;
  }
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || caches.match('/index.html'))),
  );
});
