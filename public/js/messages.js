/**
 * Sentences and small summaries the screens show: what a payment did, what the week looks like,
 * what a voice card still needs. Pure functions, so they are unit-tested without a browser.
 */
import { formatMobile } from './contacts.js';
import { addDays, formatDate, formatINR } from './format.js';
import { supplierKey } from './ledger.js';

export function draftFrom(understood) {
  return {
    supplierKey: understood.supplier ? supplierKey(understood.supplier.name) : '',
    amount: understood.amount,
    mode: understood.mode,
    date: understood.date,
  };
}

const PAYMENT_INTENTS = new Set(['record_payment', 'make_payment']);

/** The parts of a reading that decide what happens: for payments, also how and when. */
const meaningOf = (reading) => {
  const core = [reading.intent, reading.supplier?.key, reading.amount, reading.newSupplier?.name ?? ''];
  return PAYMENT_INTENTS.has(reading.intent) ? [...core, reading.mode, reading.date, reading.upiApp] : core;
};

/** True when two readings would produce the same payment or the same question. */
export function sameMeaning(a, b) {
  const [left, right] = [meaningOf(a), meaningOf(b)];
  return left.length === right.length && left.every((part, i) => part === right[i]);
}

/** The hint under the new-supplier card. */
export function supplierHint({ badNumber, similarName, hasPhone }, hi) {
  if (badNumber) return hi ? '10 digit ka mobile number daaliye.' : 'Enter a 10-digit mobile number.';
  if (similarName) {
    return hi
      ? `Kya yeh ${similarName} hi hai? Wo pehle se khate mein hai.`
      : `Is this ${similarName}? That supplier is already in the khata.`;
  }
  if (hasPhone) {
    return hi
      ? 'Har payment ke baad WhatsApp seedha isi number ki chat kholega.'
      : 'After each payment, WhatsApp opens this supplier’s chat directly.';
  }
  return hi ? 'Number daal denge to WhatsApp seedha unki chat kholega.' : 'Add a number so WhatsApp opens their chat directly.';
}

/** The reply once a supplier is added, suggesting what to say next. */
export function supplierSavedText(record, hi) {
  const number = record.phone ? ` (${formatMobile(record.phone)})` : '';
  const short = record.name.split(' ')[0];
  return hi
    ? `${record.name}${number} khate mein jud gaya. Kya abhi koi payment ya bill likhna hai? Aise bhi bol sakte hain: "${short} ko 5000 diye".`
    : `${record.name}${number} is in the khata. Record a payment or a bill now? You can also say "Paid 5000 to ${short}".`;
}

/** What the payment did to the account: bills cleared, what is still due, or the advance kept. */
export function paymentOutcome(plan) {
  if (plan.dueAfter <= 0) return `All bills cleared${plan.advance > 0 ? `, ${formatINR(plan.advance)} kept as advance` : ''}.`;
  const cleared = plan.clearedCount ? `${plan.clearedCount} bill${plan.clearedCount === 1 ? '' : 's'} cleared. ` : '';
  return `${cleared}${formatINR(plan.dueAfter)} still due.`;
}

/** "Items add up to ₹…" under the item rows, or nothing when no line has an amount. */
export function itemsTotalText(items) {
  const priced = items.filter((item) => item.amount !== null);
  return priced.length ? `Items add up to ${formatINR(priced.reduce((sum, item) => sum + item.amount, 0))}` : '';
}

/** The week at a glance: total owed, suppliers waiting, and bills added in the last 7 days. */
export function weekSummary(bills, ledgers, today) {
  const weekAgo = addDays(today, -6);
  const thisWeek = bills.filter((bill) => bill.billDate >= weekAgo);
  return {
    totalDue: ledgers.reduce((sum, ledger) => sum + ledger.balanceDue, 0),
    withDues: ledgers.filter((ledger) => ledger.balanceDue > 0).length,
    billsThisWeek: thisWeek.length,
    spentThisWeek: thisWeek.reduce((sum, bill) => sum + bill.total, 0),
  };
}

/** Key facts about the account: advance, paid till, unpaid bills, last payment. */
export function supplierFacts(ledger) {
  const facts = [
    ['Paid till', ledger.paidTill ? formatDate(ledger.paidTill) : 'Not yet'],
    ['Unpaid bills', String(ledger.unpaidCount)],
    ['Last payment', ledger.lastPaymentDate ? formatDate(ledger.lastPaymentDate) : '—'],
  ];
  if (ledger.advance > 0) facts.unshift(['Advance', formatINR(ledger.advance)]);
  return facts;
}
