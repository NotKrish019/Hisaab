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

/** Answers a question intent from the ledgers. Returns plain text. */
export function answer(understood, ledgers) {
  const hi = understood.language === 'hi';
  const ledger = understood.supplier ? ledgers.find((item) => item.key === understood.supplier.key) : null;
  const due = ledgers.filter((item) => item.balanceDue > 0);
  const totalDue = due.reduce((sum, item) => sum + item.balanceDue, 0);
  const list = (items) => items.slice(0, 3).map((item) => `${item.name} ${formatINR(item.balanceDue)}`).join(', ');

  switch (understood.intent) {
    case 'supplier_due':
      if (!ledger) break;
      if (ledger.balanceDue === 0) {
        return hi ? `${ledger.name} ka kuch baaki nahi hai.` : `Nothing is due to ${ledger.name}.`;
      }
      return hi
        ? `${ledger.name} ka ${formatINR(ledger.balanceDue)} baaki hai, ${ledger.unpaidCount} bill ka.${ledger.paidTill ? ` ${shortDate(ledger.paidTill)} tak ka hisaab saaf hai.` : ''}`
        : `You owe ${ledger.name} ${formatINR(ledger.balanceDue)} across ${ledger.unpaidCount} bill${ledger.unpaidCount === 1 ? '' : 's'}.${ledger.paidTill ? ` Paid till ${shortDate(ledger.paidTill)}.` : ''}`;
    case 'paid_till':
      if (!ledger) break;
      return hi
        ? (ledger.paidTill ? `${ledger.name} ka ${shortDate(ledger.paidTill)} tak ka paid hai.` : `${ledger.name} ko abhi tak kuch nahi diya.`)
        : (ledger.paidTill ? `${ledger.name} is paid till ${shortDate(ledger.paidTill)}.` : `Nothing has been paid to ${ledger.name} yet.`);
    case 'last_payment': {
      if (!ledger) break;
      const last = ledger.payments[0];
      if (!last) return hi ? `${ledger.name} ko abhi tak koi payment nahi hua.` : `No payments to ${ledger.name} yet.`;
      return hi
        ? `Aakhri payment ${formatINR(last.amount)}, ${shortDate(last.date)} ko.`
        : `The last payment was ${formatINR(last.amount)} on ${shortDate(last.date)}.`;
    }
    case 'week_due':
    case 'total_due':
      if (!due.length) return hi ? 'Kisi ka kuch baaki nahi hai. 🎉' : 'Nothing is due to anyone. 🎉';
      return hi
        ? `Kul ${formatINR(totalDue)} dena hai, ${due.length} supplier ko: ${list(due)}.`
        : `You owe ${formatINR(totalDue)} to ${due.length} supplier${due.length === 1 ? '' : 's'}: ${list(due)}.`;
    case 'top_due':
      if (!due.length) return hi ? 'Kisi ka kuch baaki nahi hai.' : 'Nothing is due to anyone.';
      return hi
        ? `Sabse zyada ${due[0].name} ka baaki hai: ${formatINR(due[0].balanceDue)}.`
        : `You owe the most to ${due[0].name}: ${formatINR(due[0].balanceDue)}.`;
    default:
      break;
  }
  if (understood.alternatives?.length) {
    const names = understood.alternatives.map((s) => s.name).join(' ya ');
    return hi ? `Kaunsa supplier? ${names}` : `Which supplier? ${understood.alternatives.map((s) => s.name).join(' or ')}`;
  }
  return hi
    ? 'Samajh nahi aaya. Aise boliye: "Glamour ko 10,000 UPI se diye" ya "Balaji ka kitna baaki hai?"'
    : 'Sorry, I didn’t get that. Try: "Paid 10,000 to Glamour by UPI" or "How much do I owe Balaji?"';
}
