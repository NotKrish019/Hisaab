/**
 * Turns an understood command into a reply. The reply language follows replyLang():
 * the app's Hindi or Hinglish mode, or in English mode the language that was spoken.
 */
import { formatDate, formatINR } from './format.js';
import { replyLang, say } from './i18n.js';
import { buildSupplierLedger, supplierKey } from './ledger.js';

const MODE_NAMES = {
  en: { cash: 'cash', upi: 'UPI', cheque: 'cheque', bank: 'bank transfer' },
  hn: { cash: 'nakad', upi: 'UPI', cheque: 'cheque', bank: 'bank transfer' },
  hi: { cash: 'नकद', upi: 'UPI', cheque: 'चेक', bank: 'बैंक ट्रांसफ़र' },
};

const shortDate = (iso) => formatDate(iso).replace(/ \d{4}$/, '');

/** What the supplier's account will look like once this payment is saved. */
export function previewPayment({ bills, payments }, supplierName, amount, date) {
  const key = supplierKey(supplierName);
  const ownBills = bills.filter((bill) => supplierKey(bill.supplierName) === key);
  const ownPayments = payments.filter((payment) => supplierKey(payment.supplierName) === key);
  const before = buildSupplierLedger(ownBills, ownPayments);
  const after = buildSupplierLedger(ownBills, [...ownPayments, { amount, date }]);
  return { before, after };
}

/**
 * One line on what a payment does to the account, in `language` ('en', 'hn' or 'hi';
 * the older 'hi'-means-Hinglish callers are mapped through replyLang by the caller).
 */
export function paymentSummary({ supplierName, amount, mode, date }, preview, language) {
  const lang = MODE_NAMES[language] ? language : 'en';
  const when = shortDate(date);
  const modeName = MODE_NAMES[lang][mode] ?? mode;
  const { after } = preview;
  const money = formatINR(amount);
  if (after.balanceDue > 0) {
    const due = formatINR(after.balanceDue);
    const till = after.paidTill ? shortDate(after.paidTill) : '';
    return say(
      lang,
      `${money} to ${supplierName} by ${modeName}, ${when}. ${due} will still be due${till ? ` (paid till ${till})` : ''}.`,
      `${supplierName} ko ${money} ${modeName} se, ${when}. Iske baad ${due} baaki rahega${till ? `, ${till} tak ka hisaab saaf` : ''}.`,
      `${supplierName} को ${money} ${modeName} से, ${when}। इसके बाद ${due} बाकी रहेगा${till ? `, ${till} तक का हिसाब साफ़` : ''}।`,
    );
  }
  const advance = after.advance > 0 ? formatINR(after.advance) : '';
  return say(
    lang,
    `${money} to ${supplierName} by ${modeName}, ${when}. All bills cleared${advance ? `, ${advance} kept as advance` : ''}.`,
    `${supplierName} ko ${money} ${modeName} se, ${when}. Saare bill clear${advance ? `, ${advance} advance mein` : ''}.`,
    `${supplierName} को ${money} ${modeName} से, ${when}। सारे बिल चुक गए${advance ? `, ${advance} एडवांस में` : ''}।`,
  );
}

const nothingDue = (lang) => say(lang, 'Nothing is due to anyone.', 'Kisi ka kuch baaki nahi hai.', 'किसी का कुछ बाकी नहीं है।');
const plural = (count) => (count === 1 ? '' : 's');

function supplierDueAnswer({ lang, ledger }) {
  if (!ledger) return null;
  const { name } = ledger;
  if (ledger.balanceDue === 0) {
    return say(lang, `Nothing is due to ${name}.`, `${name} ka kuch baaki nahi hai.`, `${name} का कुछ बाकी नहीं है।`);
  }
  const due = formatINR(ledger.balanceDue);
  const count = ledger.unpaidCount;
  const till = ledger.paidTill ? shortDate(ledger.paidTill) : '';
  return say(
    lang,
    `You owe ${name} ${due} across ${count} bill${plural(count)}.${till ? ` Paid till ${till}.` : ''}`,
    `${name} ka ${due} baaki hai, ${count} bill ka.${till ? ` ${till} tak ka hisaab saaf hai.` : ''}`,
    `${name} का ${due} बाकी है, ${count} बिल का।${till ? ` ${till} तक का हिसाब साफ़ है।` : ''}`,
  );
}

function paidTillAnswer({ lang, ledger }) {
  if (!ledger) return null;
  const { name } = ledger;
  if (!ledger.paidTill) {
    return say(lang, `Nothing has been paid to ${name} yet.`, `${name} ko abhi tak kuch nahi diya.`, `${name} को अभी तक कुछ नहीं दिया।`);
  }
  const till = shortDate(ledger.paidTill);
  return say(lang, `${name} is paid till ${till}.`, `${name} ka ${till} tak ka paid hai.`, `${name} का ${till} तक का चुकता है।`);
}

function lastPaymentAnswer({ lang, ledger }) {
  if (!ledger) return null;
  const last = ledger.payments[0];
  const { name } = ledger;
  if (!last) return say(lang, `No payments to ${name} yet.`, `${name} ko abhi tak koi payment nahi hua.`, `${name} को अभी तक कोई भुगतान नहीं हुआ।`);
  const money = formatINR(last.amount);
  const when = shortDate(last.date);
  return say(lang, `The last payment was ${money} on ${when}.`, `Aakhri payment ${money}, ${when} ko.`, `आखिरी भुगतान ${money}, ${when} को।`);
}

function totalDueAnswer({ lang, due, totalDue }) {
  if (!due.length) return nothingDue(lang);
  const top = due.slice(0, 3).map((item) => `${item.name} ${formatINR(item.balanceDue)}`).join(', ');
  const total = formatINR(totalDue);
  return say(
    lang,
    `You owe ${total} to ${due.length} supplier${plural(due.length)}: ${top}.`,
    `Kul ${total} dena hai, ${due.length} supplier ko: ${top}.`,
    `कुल ${total} देना है, ${due.length} सप्लायर को: ${top}।`,
  );
}

function topDueAnswer({ lang, due }) {
  if (!due.length) return nothingDue(lang);
  const [first] = due;
  const money = formatINR(first.balanceDue);
  return say(
    lang,
    `You owe the most to ${first.name}: ${money}.`,
    `Sabse zyada ${first.name} ka baaki hai: ${money}.`,
    `सबसे ज़्यादा ${first.name} का बाकी है: ${money}।`,
  );
}

const ANSWERS = {
  supplier_due: supplierDueAnswer,
  paid_till: paidTillAnswer,
  last_payment: lastPaymentAnswer,
  week_due: totalDueAnswer,
  total_due: totalDueAnswer,
  top_due: topDueAnswer,
};

/** Answers a question intent from the ledgers. Returns plain text. */
export function answer(understood, ledgers) {
  const lang = replyLang(understood.language);
  const ledger = understood.supplier ? ledgers.find((item) => item.key === understood.supplier.key) : null;
  const due = ledgers.filter((item) => item.balanceDue > 0);
  const totalDue = due.reduce((sum, item) => sum + item.balanceDue, 0);
  const reply = ANSWERS[understood.intent]?.({ lang, ledger, due, totalDue });
  if (reply) return reply;

  if (understood.alternatives?.length) {
    const names = understood.alternatives.map((s) => s.name);
    return say(lang, `Which supplier? ${names.join(' or ')}`, `Kaunsa supplier? ${names.join(' ya ')}`, `कौन-सा सप्लायर? ${names.join(' या ')}`);
  }
  return say(
    lang,
    'Sorry, I didn’t get that. Try: "Paid 10,000 to Glamour by UPI" or "How much do I owe Balaji?"',
    'Samajh nahi aaya. Aise boliye: "Glamour ko 10,000 UPI se diye" ya "Balaji ka kitna baaki hai?"',
    'समझ नहीं आया। ऐसे बोलिए: "ग्लैमर को 10,000 UPI से दिए" या "बालाजी का कितना बाकी है?"',
  );
}
