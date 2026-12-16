/**
 * UI language: English ('en'), Hindi in Devanagari ('hi') or Hinglish, Hindi written in
 * Roman letters ('hn'). The choice is remembered on the phone.
 *
 * Screens are written in English. `t(key)` gives the few labels that have a key; everything
 * else on screen is translated by translate.js from the phrase table in lang/catalog.js.
 * Voice replies are composed in the right language at the source with `say()`.
 */

const LANG_KEY = 'hisaab:lang:v1';

/** The languages offered, in the order the picker shows them. */
export const LANGUAGES = [
  { code: 'en', name: 'English', hint: 'Angrezi', htmlLang: 'en' },
  { code: 'hi', name: 'हिन्दी', hint: 'Hindi', htmlLang: 'hi' },
  { code: 'hn', name: 'Hinglish', hint: 'Hindi in English letters', htmlLang: 'hi-Latn' },
];
const CODES = new Set(LANGUAGES.map((lang) => lang.code));

const COPY = {
  // Chrome & navigation
  skipLink: { en: 'Skip to main content', hi: 'मुख्य हिस्से पर जाएं', hn: 'Main hisse par jaayein' },
  tagline: { en: 'Digital bahi-khata', hi: 'डिजिटल बही-खाता', hn: 'Digital bahi-khata' },
  navKhata: { en: 'Khata', hi: 'खाता', hn: 'Khata' },
  navScan: { en: 'Scan bill', hi: 'बिल स्कैन', hn: 'Bill scan' },
  navPay: { en: 'Pay', hi: 'भुगतान', hn: 'Payment' },
  navAudit: { en: 'Audit', hi: 'जांच', hn: 'Jaanch' },
  navSettings: { en: 'Settings', hi: 'सेटिंग्स', hn: 'Settings' },
  navVoice: { en: 'Ask Hisaab', hi: 'हिसाब से पूछें', hn: 'Hisaab se poochhein' },
  langButton: { en: 'Language', hi: 'भाषा', hn: 'Bhasha' },
  langMenuTitle: { en: 'Choose language', hi: 'भाषा चुनें', hn: 'Bhasha chuniye' },
  lampOn: { en: 'Pull the cord for dark mode', hi: 'डार्क मोड के लिए डोरी खींचें', hn: 'Dark mode ke liye dori kheenchiye' },
  lampOff: { en: 'Pull the cord for light mode', hi: 'लाइट मोड के लिए डोरी खींचें', hn: 'Light mode ke liye dori kheenchiye' },
  textSize: { en: 'Text size', hi: 'अक्षर का आकार', hn: 'Akshar ka size' },

  // Route titles
  titleHome: { en: 'Suppliers', hi: 'सप्लायर', hn: 'Supplier' },
  titleAdd: { en: 'Add a bill', hi: 'नया बिल जोड़ें', hn: 'Naya bill jodein' },
  titleEditBill: { en: 'Edit bill', hi: 'बिल सुधारें', hn: 'Bill sudhaarein' },
  titleAccount: { en: 'Settings', hi: 'सेटिंग्स', hn: 'Settings' },
  titleAudit: { en: 'Hisaab audit', hi: 'हिसाब जांच', hn: 'Hisaab jaanch' },
  titlePay: { en: 'Record a payment', hi: 'भुगतान लिखें', hn: 'Payment likhein' },
  titleSupplier: { en: 'Supplier account', hi: 'सप्लायर खाता', hn: 'Supplier khata' },

  // Home
  homeEyebrow: { en: 'Your bahi-khata', hi: 'आपका बही-खाता', hn: 'Aapka bahi-khata' },
  homeHeadingDue: { en: 'Who you owe', hi: 'किसको कितना देना है', hn: 'Kisko kitna dena hai' },
  homeHeadingEmpty: { en: 'Namaste', hi: 'नमस्ते', hn: 'Namaste' },
  homeEmptyTitle: { en: 'Your ledger, without the ink', hi: 'बिना स्याही का बही-खाता', hn: 'Bina syaahi ka bahi-khata' },
  homeEmptyDesc: {
    en: 'Snap a supplier bill. Hisaab reads it, keeps each supplier’s account, tells you what you owe and catches overcharges.',
    hi: 'सप्लायर के बिल की फोटो लीजिए। हिसाब बिल पढ़ लेगा, हर सप्लायर का खाता रखेगा, बताएगा कितना देना है और ज़्यादा वसूली पकड़ेगा।',
    hn: 'Supplier ke bill ki photo lijiye. Hisaab bill padh lega, har supplier ka khata rakhega, batayega kitna dena hai aur zyada vasooli pakdega.',
  },
  homeScanFirst: { en: 'Scan your first bill', hi: 'पहला बिल स्कैन करें', hn: 'Pehla bill scan karein' },
  homeTrySample: { en: 'Try a sample shop', hi: 'नमूने की दुकान देखें', hn: 'Sample dukaan dekhein' },
  homeYouOweTotal: { en: 'You owe in total', hi: 'कुल देना बाकी', hn: 'Kul dena baaki' },
  homeKhataHeading: { en: 'Khata', hi: 'खाता', hn: 'Khata' },
  homeDataHeading: { en: 'Your khata is yours', hi: 'आपका खाता, आपके हाथ में', hn: 'Aapka khata, aapke haath mein' },
  homeDownloadBackup: { en: 'Download backup', hi: 'बैकअप डाउनलोड करें', hn: 'Backup download karein' },
  homeRestoreBackup: { en: 'Restore backup', hi: 'बैकअप वापस लाएं', hn: 'Backup wapas laayein' },
  homeLoadSample: { en: 'Load sample shop', hi: 'नमूने का डेटा भरें', hn: 'Sample data bharein' },
  homeDeleteAll: { en: 'Delete all data', hi: 'सारा डेटा मिटाएं', hn: 'Saara data mitaayein' },

  // Voice panel
  voiceEyebrow: { en: 'Bol ke hisaab', hi: 'बोल के हिसाब', hn: 'Bol ke hisaab' },
  voiceHeadingSpeak: { en: 'Speak a payment or ask', hi: 'बोलकर भुगतान लिखें या पूछें', hn: 'Bolkar payment likhein ya poochhein' },
  voiceHeadingType: { en: 'Type a payment or ask', hi: 'भुगतान लिखें या सवाल पूछें', hn: 'Payment likhein ya sawaal poochhein' },
  voicePlaceholderSpeak: { en: 'Tap the mic and speak, or type…', hi: 'माइक दबाकर बोलें या लिखें…', hn: 'Mic dabaakar bolein ya likhein…' },
  voicePlaceholderType: { en: 'Type a payment or a question…', hi: 'भुगतान या सवाल लिखें…', hn: 'Payment ya sawaal likhein…' },
  voiceSend: { en: 'Send', hi: 'भेजें', hn: 'Bhejein' },

  // Add & edit bill
  addEyebrow: { en: 'New entry', hi: 'नई एंट्री', hn: 'Nayi entry' },
  addHeading: { en: 'Add a bill', hi: 'नया बिल जोड़ें', hn: 'Naya bill jodein' },
  editEyebrow: { en: 'Edit saved bill', hi: 'सेव किया बिल सुधारें', hn: 'Save kiya bill sudhaarein' },
  billNotFound: { en: 'Bill not found', hi: 'बिल नहीं मिला', hn: 'Bill nahi mila' },
  allSuppliersBack: { en: '← All suppliers', hi: '← सभी सप्लायर', hn: '← Saare supplier' },
  enterBillHeading: { en: 'Enter a bill', hi: 'बिल की जानकारी भरें', hn: 'Bill ki jaankaari bharein' },
  scanWithCamera: { en: 'Scan with camera', hi: 'कैमरे से स्कैन करें', hn: 'Camera se scan karein' },
  chooseGallery: { en: 'Choose from gallery', hi: 'गैलरी से चुनें', hn: 'Gallery se chunein' },
  orTypeItIn: { en: 'Or type it in', hi: 'या खुद लिखें', hn: 'Ya khud likhein' },
  legendSupplierBill: { en: 'Supplier and bill', hi: 'सप्लायर और बिल', hn: 'Supplier aur bill' },
  legendItems: { en: 'Items', hi: 'सामान', hn: 'Saamaan' },
  legendTotals: { en: 'Totals', hi: 'कुल हिसाब', hn: 'Kul hisaab' },
  legendSupplierAccount: {
    en: 'Supplier’s account on this bill (optional)',
    hi: 'इस बिल पर सप्लायर का खाता (ज़रूरी नहीं)',
    hn: 'Is bill par supplier ka khata (zaroori nahi)',
  },
  billCheckHeading: { en: 'Bill check', hi: 'बिल की जांच', hn: 'Bill ki jaanch' },
  addItem: { en: '+ Add item', hi: '+ सामान जोड़ें', hn: '+ Saamaan jodein' },
  saveBill: { en: 'Save bill', hi: 'बिल सेव करें', hn: 'Bill save karein' },
  saveChanges: { en: 'Save changes', hi: 'बदलाव सेव करें', hn: 'Badlaav save karein' },
  cancel: { en: 'Cancel', hi: 'रद्द करें', hn: 'Cancel karein' },
  supplierName: { en: 'Supplier name', hi: 'सप्लायर का नाम', hn: 'Supplier ka naam' },
  billNumber: { en: 'Bill number', hi: 'बिल नंबर', hn: 'Bill number' },
  billDate: { en: 'Bill date', hi: 'बिल की तारीख', hn: 'Bill ki taareekh' },
  subtotalLabel: { en: 'Subtotal (₹)', hi: 'जोड़ (₹)', hn: 'Subtotal (₹)' },
  discountLabel: { en: 'Discount (₹)', hi: 'छूट (₹)', hn: 'Discount (₹)' },
  gstLabel: { en: 'GST / tax (₹)', hi: 'GST / टैक्स (₹)', hn: 'GST / tax (₹)' },
  roundOffLabel: { en: 'Round off (₹)', hi: 'राउंड ऑफ (₹)', hn: 'Round off (₹)' },
  billTotalLabel: { en: 'Bill total (₹)', hi: 'बिल की कुल रकम (₹)', hn: 'Bill ki kul rakam (₹)' },
  notesLabel: { en: 'Notes', hi: 'नोट', hn: 'Note' },

  // Supplier view
  supplierEyebrow: { en: 'Supplier khata', hi: 'सप्लायर खाता', hn: 'Supplier khata' },
  supplierNotFound: { en: 'Supplier not found', hi: 'सप्लायर नहीं मिला', hn: 'Supplier nahi mila' },
  youOwe: { en: 'You owe', hi: 'आपको देना है', hn: 'Aapko dena hai' },
  allSettled: { en: 'All settled', hi: 'हिसाब बराबर', hn: 'Hisaab barabar' },
  thisWeek: { en: 'This week', hi: 'इस हफ़्ते', hn: 'Is hafte' },
  whatToPay: { en: 'What to pay', hi: 'कितना देना ठीक रहेगा', hn: 'Kitna dena theek rahega' },
  addBillShort: { en: '+ Add bill', hi: '+ नया बिल', hn: '+ Naya bill' },
  recordShort: { en: '+ Record', hi: '+ भुगतान लिखें', hn: '+ Payment likhein' },
  editBill: { en: 'Edit bill', hi: 'बिल सुधारें', hn: 'Bill sudhaarein' },
  deleteBill: { en: 'Delete bill', hi: 'बिल हटाएं', hn: 'Bill hataayein' },

  // Pay & Audit & Account
  payEyebrow: { en: 'Payment', hi: 'भुगतान', hn: 'Payment' },
  payHeading: { en: 'Pay a supplier', hi: 'सप्लायर को भुगतान', hn: 'Supplier ko payment' },
  paySavedHeading: { en: 'Payment saved', hi: 'भुगतान लिख लिया', hn: 'Payment likh liya' },
  auditEyebrow: { en: 'Hisaab audit', hi: 'हिसाब जांच', hn: 'Hisaab jaanch' },
  auditHeading: { en: 'Where money may be leaking', hi: 'पैसा कहां फंस रहा है', hn: 'Paisa kahaan phans raha hai' },
  accountEyebrow: { en: 'Your Hisaab', hi: 'आपका हिसाब', hn: 'Aapka Hisaab' },
  accountHeading: { en: 'Settings', hi: 'सेटिंग्स', hn: 'Settings' },
  exportHeading: { en: 'Export for your accountant', hi: 'मुनीम / CA के लिए फ़ाइल', hn: 'Munim / CA ke liye file' },
  privacyHeading: { en: 'Privacy', hi: 'प्राइवेसी', hn: 'Privacy' },
  signOut: { en: 'Sign out', hi: 'साइन आउट करें', hn: 'Sign out karein' },
};

let currentLang = 'en';
try {
  const saved = globalThis.localStorage?.getItem?.(LANG_KEY);
  if (CODES.has(saved)) currentLang = saved;
} catch {
  /* storage unavailable in Node tests or restricted iframes */
}

const listeners = new Set();

/** Current UI language ('en' | 'hi' | 'hn'). */
export const getLang = () => currentLang;

/** Runs `fn(lang)` whenever the language changes. Returns a function that stops it. */
export function onLangChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function applyHtmlLang() {
  const html = globalThis.document?.documentElement;
  if (!html) return;
  html.lang = LANGUAGES.find((lang) => lang.code === currentLang)?.htmlLang ?? 'en';
  html.dataset.lang = currentLang;
}

/** Sets the UI language, remembers it, and tells listeners. Unknown codes mean English. */
export function setLang(lang) {
  currentLang = CODES.has(lang) ? lang : 'en';
  try {
    globalThis.localStorage?.setItem?.(LANG_KEY, currentLang);
  } catch {
    /* ignore quota errors */
  }
  applyHtmlLang();
  for (const fn of listeners) fn(currentLang);
  return currentLang;
}

/** Moves to the next language in the picker's order and returns it. */
export function toggleLang() {
  const index = LANGUAGES.findIndex((lang) => lang.code === currentLang);
  return setLang(LANGUAGES[(index + 1) % LANGUAGES.length].code);
}

/** Looks up a localized UI label by key. */
export function t(key) {
  const entry = COPY[key];
  if (!entry) return key;
  return entry[currentLang] ?? entry.en;
}

/**
 * The language a voice reply is written in. In Hindi or Hinglish mode the app always answers
 * in that script; in English mode it answers in the language the shopkeeper spoke
 * (Hinglish for Hindi speech, since a Roman reply reads well next to what they said).
 * @param {string} [spoken] 'hi' or 'en', as intent.js detected it
 * @returns {'en' | 'hi' | 'hn'}
 */
export function replyLang(spoken) {
  if (currentLang === 'hi' || currentLang === 'hn') return currentLang;
  return spoken === 'hi' || spoken === 'hn' ? 'hn' : 'en';
}

/**
 * Picks the sentence for a reply language: English, Hinglish, and Devanagari Hindi.
 * @param {string} lang
 * @param {string} en
 * @param {string} hn
 * @param {string} hi
 */
export function say(lang, en, hn, hi) {
  if (lang === 'hi') return hi;
  if (lang === 'hn') return hn;
  return en;
}

/** True for a reply language spoken with a Hindi voice. */
export const isHindiSpeech = (lang) => lang === 'hi' || lang === 'hn';

/** Applies localized labels to the persistent HTML shell (header, skip link, tab bar). */
export function syncShellLabels() {
  if (!globalThis.document) return;
  applyHtmlLang();
  const skip = document.querySelector('.skip-link');
  if (skip) skip.textContent = t('skipLink');
  const tagline = document.querySelector('.tagline');
  if (tagline) tagline.textContent = t('tagline');

  for (const node of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-label]'))) {
    node.textContent = t(node.dataset.label);
  }
  for (const node of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-aria-label]'))) {
    node.setAttribute('aria-label', t(node.dataset.ariaLabel));
  }
  const current = LANGUAGES.find((lang) => lang.code === currentLang);
  const langName = document.querySelector('.lang-current');
  if (langName && current) langName.textContent = current.name;
}
