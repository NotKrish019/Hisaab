/**
 * Sentences and small summaries the screens show: what a payment did, what the week looks like,
 * what a voice card still needs. Pure functions, so they are unit-tested without a browser.
 */
import { formatMobile } from './contacts.js';
import { addDays, formatDate, formatINR } from './format.js';
import { say } from './i18n.js';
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

/** Accepts the older boolean "Hindi speaker" flag as Hinglish. */
const langOf = (lang) => (lang === true ? 'hn' : lang || 'en');

/** The hint under the new-supplier card, in `lang` ('en', 'hn' or 'hi'). */
export function supplierHint({ badNumber, similarName, hasPhone }, lang) {
  const l = langOf(lang);
  if (badNumber) return say(l, 'Enter a 10-digit mobile number.', '10 digit ka mobile number daaliye.', '10 अंकों का मोबाइल नंबर डालिए।');
  if (similarName) {
    return say(
      l,
      `Is this ${similarName}? That supplier is already in the khata.`,
      `Kya yeh ${similarName} hi hai? Wo pehle se khate mein hai.`,
      `क्या यह ${similarName} ही है? वो पहले से खाते में है।`,
    );
  }
  if (hasPhone) {
    return say(
      l,
      'After each payment, WhatsApp opens this supplier’s chat directly.',
      'Har payment ke baad WhatsApp seedha isi number ki chat kholega.',
      'हर भुगतान के बाद WhatsApp सीधे इसी नंबर की चैट खोलेगा।',
    );
  }
  return say(
    l,
    'Add a number so WhatsApp opens their chat directly.',
    'Number daal denge to WhatsApp seedha unki chat kholega.',
    'नंबर डाल देंगे तो WhatsApp सीधे उनकी चैट खोलेगा।',
  );
}

/** The reply once a supplier is added, suggesting what to say next. */
export function supplierSavedText(record, lang) {
  const number = record.phone ? ` (${formatMobile(record.phone)})` : '';
  const short = record.name.split(' ')[0];
  return say(
    langOf(lang),
    `${record.name}${number} is in the khata. Record a payment or a bill now? You can also say "Paid 5000 to ${short}".`,
    `${record.name}${number} khate mein jud gaya. Kya abhi koi payment ya bill likhna hai? Aise bhi bol sakte hain: "${short} ko 5000 diye".`,
    `${record.name}${number} खाते में जुड़ गया। क्या अभी कोई भुगतान या बिल लिखना है? ऐसे भी बोल सकते हैं: "${short} को 5000 दिए"।`,
  );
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
