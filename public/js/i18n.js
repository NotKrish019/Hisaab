/**
 * UI language state and Hindi/English labels for the shopkeeper chrome.
 * Defaults to 'en'; voice replies follow whatever language was spoken, while
 * this toggle switches navigation, headings, form labels, and buttons between
 * English and Devanagari Hindi.
 */

const LANG_KEY = 'hisaab:lang:v1';

const COPY = {
  // Chrome & navigation
  skipLink: { en: 'Skip to main content', hi: 'मुख्य सामग्री पर जाएं' },
  tagline: { en: 'Digital bahi-khata', hi: 'डिजिटल बही-खाता' },
  navKhata: { en: 'Khata', hi: 'खाता' },
  navScan: { en: 'Scan bill', hi: 'बिल स्कैन' },
  navPay: { en: 'Pay', hi: 'भुगतान' },
  langToggleLabel: { en: 'हिन्दी', hi: 'English' },
  langToggleAria: { en: 'हिन्दी — Switch interface language to Hindi', hi: 'English — इंटरफ़ेस भाषा अंग्रेजी में बदलें' },

  // Route titles
  titleHome: { en: 'Suppliers', hi: 'सप्लायर' },
  titleAdd: { en: 'Add a bill', hi: 'नया बिल जोड़ें' },
  titleEditBill: { en: 'Edit bill', hi: 'बिल संपादित करें' },
  titleAccount: { en: 'Account', hi: 'खाता और सेटिंग्स' },
  titleAudit: { en: 'Hisaab audit', hi: 'हिसाब जांच' },
  titlePay: { en: 'Record a payment', hi: 'भुगतान लिखें' },
  titleSupplier: { en: 'Supplier account', hi: 'सप्लायर खाता' },

  // Home
  homeEyebrow: { en: 'Your bahi-khata', hi: 'आपका बही-खाता' },
  homeHeadingDue: { en: 'Who you owe', hi: 'किसे देना बाकी है' },
  homeHeadingEmpty: { en: 'Namaste', hi: 'नमस्ते' },
  homeEmptyTitle: { en: 'Your ledger, without the ink', hi: 'बिना स्याही का डिजिटल बही-खाता' },
  homeEmptyDesc: {
    en: 'Snap a supplier bill. Hisaab reads it, keeps each supplier’s account, tells you what you owe and catches overcharges.',
    hi: 'सप्लायर के बिल की फोटो खींचें। हिसाब खुद बिल पढ़ेगा, हर सप्लायर का खाता रखेगा और ज्यादा चार्ज पकड़ेगा।',
  },
  homeScanFirst: { en: 'Scan your first bill', hi: 'पहला बिल स्कैन करें' },
  homeTrySample: { en: 'Try a sample shop', hi: 'सैंपल दुकान देखें' },
  homeYouOweTotal: { en: 'You owe in total', hi: 'कुल बकाया राशि' },
  homeKhataHeading: { en: 'Khata', hi: 'खाता सूची' },
  homeDataHeading: { en: 'Your khata is yours', hi: 'आपका खाता आपके पास' },
  homeDownloadBackup: { en: 'Download backup', hi: 'बैकअप डाउनलोड करें' },
  homeRestoreBackup: { en: 'Restore backup', hi: 'बैकअप वापस लाएं' },
  homeLoadSample: { en: 'Load sample shop', hi: 'सैंपल डेटा भरें' },
  homeDeleteAll: { en: 'Delete all data', hi: 'सारा डेटा मिटाएं' },

  // Voice panel
  voiceEyebrow: { en: 'Bol ke hisaab', hi: 'बोल के हिसाब' },
  voiceHeadingSpeak: { en: 'Speak a payment or ask', hi: 'बोलकर भुगतान लिखें या पूछें' },
  voiceHeadingType: { en: 'Type a payment or ask', hi: 'भुगतान लिखें या सवाल पूछें' },
  voicePlaceholderSpeak: { en: 'Tap the mic and speak, or type…', hi: 'माइक दबाकर बोलें या टाइप करें…' },
  voicePlaceholderType: { en: 'Type a payment or a question…', hi: 'भुगतान या सवाल लिखें…' },
  voiceSend: { en: 'Send', hi: 'भेजें' },

  // Add & edit bill
  addEyebrow: { en: 'New entry', hi: 'नया बिल' },
  addHeading: { en: 'Add a bill', hi: 'नया बिल जोड़ें' },
  editEyebrow: { en: 'Edit saved bill', hi: 'सहेजा हुआ बिल सुधारें' },
  billNotFound: { en: 'Bill not found', hi: 'बिल नहीं मिला' },
  allSuppliersBack: { en: '← All suppliers', hi: '← सभी सप्लायर' },
  enterBillHeading: { en: 'Enter a bill', hi: 'बिल की जानकारी भरें' },
  scanWithCamera: { en: 'Scan with camera', hi: 'कैमरे से स्कैन करें' },
  chooseGallery: { en: 'Choose from gallery', hi: 'गैलरी से चुनें' },
  orTypeItIn: { en: 'Or type it in', hi: 'या हाथ से लिखें' },
  legendSupplierBill: { en: 'Supplier and bill', hi: 'सप्लायर और बिल' },
  legendItems: { en: 'Items', hi: 'सामान की सूची' },
  legendTotals: { en: 'Totals', hi: 'कुल हिसाब' },
  legendSupplierAccount: { en: 'Supplier’s account on this bill (optional)', hi: 'बिल पर सप्लायर का खाता (वैकल्पिक)' },
  billCheckHeading: { en: 'Bill check', hi: 'बिल की जांच' },
  addItem: { en: '+ Add item', hi: '+ सामान जोड़ें' },
  saveBill: { en: 'Save bill', hi: 'बिल सेव करें' },
  saveChanges: { en: 'Save changes', hi: 'बदलाव सेव करें' },
  cancel: { en: 'Cancel', hi: 'रद्द करें' },
  supplierName: { en: 'Supplier name', hi: 'सप्लायर का नाम' },
  billNumber: { en: 'Bill number', hi: 'बिल नंबर' },
  billDate: { en: 'Bill date', hi: 'बिल की तारीख' },
  subtotalLabel: { en: 'Subtotal (₹)', hi: 'सबटोटल (₹)' },
  discountLabel: { en: 'Discount (₹)', hi: 'छूट / डिस्काउंट (₹)' },
  gstLabel: { en: 'GST / tax (₹)', hi: 'जीएसटी / टैक्स (₹)' },
  roundOffLabel: { en: 'Round off (₹)', hi: 'राउंड ऑफ (₹)' },
  billTotalLabel: { en: 'Bill total (₹)', hi: 'कुल बिल राशि (₹)' },
  notesLabel: { en: 'Notes', hi: 'नोट्स' },

  // Supplier view
  supplierEyebrow: { en: 'Supplier khata', hi: 'सप्लायर खाता' },
  supplierNotFound: { en: 'Supplier not found', hi: 'सप्लायर नहीं मिला' },
  youOwe: { en: 'You owe', hi: 'देना बाकी' },
  allSettled: { en: 'All settled', hi: 'हिसाब पूरा' },
  thisWeek: { en: 'This week', hi: 'इस हफ्ते' },
  whatToPay: { en: 'What to pay', hi: 'कितना भुगतान करें' },
  addBillShort: { en: '+ Add bill', hi: '+ नया बिल' },
  recordShort: { en: '+ Record', hi: '+ भुगतान लिखें' },
  editBill: { en: 'Edit bill', hi: 'बिल सुधारें' },
  deleteBill: { en: 'Delete bill', hi: 'बिल हटाएं' },

  // Pay & Audit & Account
  payEyebrow: { en: 'Payment', hi: 'भुगतान' },
  payHeading: { en: 'Pay a supplier', hi: 'सप्लायर को भुगतान' },
  paySavedHeading: { en: 'Payment saved', hi: 'भुगतान दर्ज हो गया' },
  auditEyebrow: { en: 'Hisaab audit', hi: 'हिसाब जांच' },
  auditHeading: { en: 'Where money may be leaking', hi: 'कहां पैसा बच सकता है' },
  accountEyebrow: { en: 'Settings', hi: 'सेटिंग्स' },
  accountHeading: { en: 'Account', hi: 'खाता' },
  exportHeading: { en: 'Export for your accountant', hi: 'मुनीम / सीए के लिए एक्सपोर्ट' },
  privacyHeading: { en: 'Privacy', hi: 'प्राइवेसी / गोपनीयता' },
  signOut: { en: 'Sign out', hi: 'साइन आउट' },
};

let currentLang = 'en';
try {
  const saved = globalThis.localStorage?.getItem?.(LANG_KEY);
  if (saved === 'hi' || saved === 'en') currentLang = saved;
} catch {
  /* storage unavailable in Node tests or restricted iframes */
}

/** Current UI label language ('en' | 'hi'). */
export const getLang = () => currentLang;

/** Sets the UI language ('en' | 'hi') and updates document.documentElement.lang. */
export function setLang(lang) {
  currentLang = lang === 'hi' ? 'hi' : 'en';
  try {
    globalThis.localStorage?.setItem?.(LANG_KEY, currentLang);
  } catch {
    /* ignore quota errors */
  }
  if (globalThis.document?.documentElement) {
    globalThis.document.documentElement.lang = currentLang;
  }
  return currentLang;
}

/** Toggles between 'en' and 'hi' and returns the new language code. */
export function toggleLang() {
  return setLang(currentLang === 'hi' ? 'en' : 'hi');
}

/** Looks up a localized UI label by key. */
export function t(key) {
  const entry = COPY[key];
  if (!entry) return key;
  return entry[currentLang] ?? entry.en;
}

/** Applies localized labels to the persistent HTML shell (header, skip link, tab bar). */
export function syncShellLabels() {
  if (!globalThis.document) return;
  document.documentElement.lang = currentLang;
  const skip = document.querySelector('.skip-link');
  if (skip) skip.textContent = t('skipLink');
  const tagline = document.querySelector('.tagline');
  if (tagline) tagline.textContent = t('tagline');

  const routeMap = { home: 'navKhata', add: 'navScan', pay: 'navPay' };
  for (const link of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.tab-bar a'))) {
    const labelKey = routeMap[link.dataset.route];
    const span = [...link.querySelectorAll('span')].at(-1);
    if (labelKey && span) span.textContent = t(labelKey);
  }

  const toggle = document.getElementById('lang-toggle');
  if (toggle) {
    toggle.textContent = t('langToggleLabel');
    toggle.setAttribute('lang', currentLang === 'en' ? 'hi' : 'en');
    toggle.setAttribute('aria-pressed', String(currentLang === 'hi'));
    toggle.setAttribute('aria-label', t('langToggleAria'));
  }
}
