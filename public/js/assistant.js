/**
 * Turns an understood command into a reply, in the language it was asked in
 * (Hinglish for Hindi or Hinglish, English for English).
 */
import { formatDate, formatINR } from './format.js';
import { buildSupplierLedger, supplierKey } from './ledger.js';

const MODE_NAMES = {
  en: { cash: 'cash', upi: 'UPI', cheque: 'cheque', bank: 'bank transfer' },
  hi: { cash: 'nakad', upi: 'UPI', cheque: 'cheque', bank: 'bank transfer' },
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

export function paymentSummary({ supplierName, amount, mode, date }, preview, language) {
  const when = shortDate(date);
  const modeName = MODE_NAMES[language][mode] ?? mode;
  const { after } = preview;
  if (language === 'hi') {
    const status = after.balanceDue > 0
      ? `Iske baad ${formatINR(after.balanceDue)} baaki rahega${after.paidTill ? `, ${shortDate(after.paidTill)} tak ka hisaab saaf` : ''}.`
      : `Saare bill clear${after.advance > 0 ? `, ${formatINR(after.advance)} advance mein` : ''}.`;
    return `${supplierName} ko ${formatINR(amount)} ${modeName} se, ${when}. ${status}`;
  }
  const status = after.balanceDue > 0
    ? `${formatINR(after.balanceDue)} will still be due${after.paidTill ? ` (paid till ${shortDate(after.paidTill)})` : ''}.`
    : `All bills cleared${after.advance > 0 ? `, ${formatINR(after.advance)} kept as advance` : ''}.`;
  return `${formatINR(amount)} to ${supplierName} by ${modeName}, ${when}. ${status}`;
}

const nothingDue = (hi) => (hi ? 'Kisi ka kuch baaki nahi hai.' : 'Nothing is due to anyone.');
const plural = (count) => (count === 1 ? '' : 's');

function supplierDueAnswer({ hi, ledger }) {
  if (!ledger) return null;
  if (ledger.balanceDue === 0) {
    return hi ? `${ledger.name} ka kuch baaki nahi hai.` : `Nothing is due to ${ledger.name}.`;
  }
  return hi
    ? `${ledger.name} ka ${formatINR(ledger.balanceDue)} baaki hai, ${ledger.unpaidCount} bill ka.${ledger.paidTill ? ` ${shortDate(ledger.paidTill)} tak ka hisaab saaf hai.` : ''}`
    : `You owe ${ledger.name} ${formatINR(ledger.balanceDue)} across ${ledger.unpaidCount} bill${plural(ledger.unpaidCount)}.${ledger.paidTill ? ` Paid till ${shortDate(ledger.paidTill)}.` : ''}`;
}

function paidTillAnswer({ hi, ledger }) {
  if (!ledger) return null;
  if (hi) {
    return ledger.paidTill
      ? `${ledger.name} ka ${shortDate(ledger.paidTill)} tak ka paid hai.`
      : `${ledger.name} ko abhi tak kuch nahi diya.`;
  }
  return ledger.paidTill
    ? `${ledger.name} is paid till ${shortDate(ledger.paidTill)}.`
    : `Nothing has been paid to ${ledger.name} yet.`;
}

function lastPaymentAnswer({ hi, ledger }) {
  if (!ledger) return null;
  const last = ledger.payments[0];
  if (!last) return hi ? `${ledger.name} ko abhi tak koi payment nahi hua.` : `No payments to ${ledger.name} yet.`;
  return hi
    ? `Aakhri payment ${formatINR(last.amount)}, ${shortDate(last.date)} ko.`
    : `The last payment was ${formatINR(last.amount)} on ${shortDate(last.date)}.`;
}

function totalDueAnswer({ hi, due, totalDue }) {
  if (!due.length) return nothingDue(hi);
  const top = due.slice(0, 3).map((item) => `${item.name} ${formatINR(item.balanceDue)}`).join(', ');
  return hi
    ? `Kul ${formatINR(totalDue)} dena hai, ${due.length} supplier ko: ${top}.`
    : `You owe ${formatINR(totalDue)} to ${due.length} supplier${plural(due.length)}: ${top}.`;
}

function topDueAnswer({ hi, due }) {
  if (!due.length) return nothingDue(hi);
  return hi
    ? `Sabse zyada ${due[0].name} ka baaki hai: ${formatINR(due[0].balanceDue)}.`
    : `You owe the most to ${due[0].name}: ${formatINR(due[0].balanceDue)}.`;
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
  const hi = understood.language === 'hi';
  const ledger = understood.supplier ? ledgers.find((item) => item.key === understood.supplier.key) : null;
  const due = ledgers.filter((item) => item.balanceDue > 0);
  const totalDue = due.reduce((sum, item) => sum + item.balanceDue, 0);
  const reply = ANSWERS[understood.intent]?.({ hi, ledger, due, totalDue });
  if (reply) return reply;

  if (understood.alternatives?.length) {
    const names = understood.alternatives.map((s) => s.name);
    return hi ? `Kaunsa supplier? ${names.join(' ya ')}` : `Which supplier? ${names.join(' or ')}`;
  }
  return hi
    ? 'Samajh nahi aaya. Aise boliye: "Glamour ko 10,000 UPI se diye" ya "Balaji ka kitna baaki hai?"'
    : 'Sorry, I didn’t get that. Try: "Paid 10,000 to Glamour by UPI" or "How much do I owe Balaji?"';
}
