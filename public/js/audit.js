/**
 * Hisaab audit: where the shop may be losing money.
 *
 * 1. Khata milan: many bills print the supplier's own account ("PREV.BAL",
 *    "TOTAL O/S"). We compare their figure with this khata and explain a gap,
 *    e.g. a payment the supplier has not credited.
 * 2. Price watch: rate rises from the same supplier, the same item cheaper from
 *    another supplier, and the margin on MRP-based items.
 * 3. Money found: everything above for the last 30 days, in rupees.
 *
 * Money is compared in integer paise. Nothing is "corrected": the shopkeeper
 * is told what to check with the supplier.
 */
import { addDays, formatDate, formatINR } from './format.js';
import { supplierKey, toPaise } from './ledger.js';

const TOLERANCE_PAISE = 100; // ₹1 of rounding
const PRICE_CHANGE = 0.005; // ignore changes under 0.5%
const WINDOW_DAYS = 90; // prices older than this are not compared
const MONTH_DAYS = 30;

const itemKey = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const unitKey = (unit) => itemKey(unit);
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const rupees = (paise) => paise / 100;

/* ---------- 1. Khata milan ---------- */

/** The supplier's claimed balance before this bill, from "PREV.BAL" or "TOTAL O/S − this bill". */
export function claimedPrevious(bill) {
  if (isNumber(bill.previousBalance)) return bill.previousBalance;
  if (isNumber(bill.outstanding) && isNumber(bill.total)) return rupees(toPaise(bill.outstanding) - toPaise(bill.total));
  return null;
}

const isEarlier = (other, bill) =>
  other.billDate < bill.billDate ||
  (other.billDate === bill.billDate && (!bill.createdAt || String(other.createdAt ?? '') < String(bill.createdAt)));

/**
 * Compares the supplier's balance printed on `bill` with this khata just before it.
 * Returns null when the bill shows no balance, else
 * { status: 'match' | 'supplier_higher' | 'supplier_lower' | 'opening', claimed, ours, difference, hint }.
 */
export function compareBalance(bill, bills, payments) {
  const claimed = claimedPrevious(bill);
  if (claimed === null) return null;
  const key = supplierKey(bill.supplierName);
  const earlierBills = bills.filter((b) => b.id !== bill.id && supplierKey(b.supplierName) === key && isEarlier(b, bill));
  const ownPayments = payments.filter((p) => supplierKey(p.supplierName) === key && p.date <= bill.billDate);
  const billedPaise = earlierBills.reduce((sum, b) => sum + toPaise(b.total), 0);
  const paidBefore = ownPayments.filter((p) => p.date < bill.billDate).reduce((sum, p) => sum + toPaise(p.amount), 0);
  const paidSameDay = ownPayments.filter((p) => p.date === bill.billDate).reduce((sum, p) => sum + toPaise(p.amount), 0);
  const claimedPaise = toPaise(claimed);

  if (!earlierBills.length && !ownPayments.length) {
    // Nothing in Hisaab yet: their figure is the history from before the shop started using it.
    return { status: claimedPaise > 0 ? 'opening' : 'match', claimed, ours: 0, difference: claimed, hint: '' };
  }
  // A payment made the same day may or may not be on the bill: accept either.
  const candidates = [billedPaise - paidBefore, billedPaise - paidBefore - paidSameDay];
  const oursPaise = candidates.find((value) => Math.abs(claimedPaise - value) <= TOLERANCE_PAISE) ?? candidates[1];
  const differencePaise = claimedPaise - oursPaise;
  const result = { claimed, ours: rupees(oursPaise), difference: rupees(differencePaise), hint: '' };
  if (Math.abs(differencePaise) <= TOLERANCE_PAISE) return { ...result, status: 'match' };

  if (differencePaise > 0) {
    // They say you owe more: most often a payment they have not credited.
    const payment = ownPayments.find((p) => Math.abs(toPaise(p.amount) - differencePaise) <= TOLERANCE_PAISE);
    const hint = payment
      ? `Your ${formatINR(payment.amount)} ${payment.mode === 'cash' ? 'cash ' : ''}payment on ${formatDate(payment.date)} is probably not credited in their account.`
      : 'A payment may not be credited in their account, or one of their bills is missing in Hisaab.';
    return { ...result, status: 'supplier_higher', hint };
  }
  // They say you owe less: a bill missing on their side, or entered twice here.
  const missing = earlierBills.find((b) => Math.abs(toPaise(b.total) - -differencePaise) <= TOLERANCE_PAISE);
  const hint = missing
    ? `Bill ${missing.billNumber ? `no. ${missing.billNumber} ` : ''}(${formatINR(missing.total)}, ${formatDate(missing.billDate)}) may be missing in their account, or entered twice in Hisaab.`
    : 'A bill may be missing in their account, or a payment was entered twice in Hisaab.';
  return { ...result, status: 'supplier_lower', hint };
}

/** Bill-review issues for the supplier's balance printed on a bill (used by checks.js). */
export function checkSupplierBalance(bill, bills = [], payments = []) {
  const issues = [];
  if (isNumber(bill.previousBalance) && isNumber(bill.outstanding) && isNumber(bill.total)) {
    const gap = toPaise(bill.previousBalance) + toPaise(bill.total) - toPaise(bill.outstanding);
    if (Math.abs(gap) > TOLERANCE_PAISE) {
      issues.push({
        type: 'balance_inconsistent',
        severity: 'warning',
        message: `On the bill, previous balance ${formatINR(bill.previousBalance)} + this bill ${formatINR(bill.total)} ≠ outstanding ${formatINR(bill.outstanding)}. The supplier's own figures don't add up.`,
      });
    }
  }
  const result = compareBalance(bill, bills, payments);
  if (!result) return issues;
  const who = bill.supplierName || 'The supplier';
  const messages = {
    match: ['balance_match', 'info', `Khata milan ✓ ${who}'s balance before this bill (${formatINR(result.claimed)}) matches your khata.`],
    opening: ['balance_opening', 'info', `${who} says you owed ${formatINR(result.claimed)} before this bill. Hisaab has no earlier entries for them; add it as the opening balance on their page.`],
    supplier_higher: ['balance_mismatch', 'danger', `Khata milan: ${who} says you owed ${formatINR(result.claimed)} before this bill, your khata says ${formatINR(result.ours)} (${formatINR(result.difference)} more). ${result.hint}`],
    supplier_lower: ['balance_mismatch', 'warning', `Khata milan: ${who} says you owed ${formatINR(result.claimed)} before this bill, your khata says ${formatINR(result.ours)} (${formatINR(-result.difference)} less). ${result.hint}`],
  };
  const [type, severity, message] = messages[result.status];
  return [...issues, { type, severity, message }];
}

let milanCache = null;

/** The latest balance check per supplier: the newest bill that prints the supplier's balance. */
export function khataMilan(bills, payments) {
  if (
    milanCache &&
    milanCache.bills === bills &&
    milanCache.billsLen === bills.length &&
    milanCache.payments === payments &&
    milanCache.paymentsLen === payments.length
  ) {
    return milanCache.result;
  }
  const latest = new Map();
  for (const bill of bills) {
    if (claimedPrevious(bill) === null) continue;
    const key = supplierKey(bill.supplierName);
    const current = latest.get(key);
    if (!current || bill.billDate > current.billDate || (bill.billDate === current.billDate && bill.createdAt > current.createdAt)) {
      latest.set(key, bill);
    }
  }
  const result = [...latest.entries()]
    .map(([key, bill]) => ({ key, name: bill.supplierName, bill, ...compareBalance(bill, bills, payments) }))
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
  milanCache = { bills, billsLen: bills.length, payments, paymentsLen: payments.length, result };
  return result;
}

/** The entry that records a balance from before the shop used Hisaab. */
export function openingBalanceBill(bill, amount) {
  return {
    supplierName: bill.supplierName,
    billNumber: 'Opening balance',
    billDate: addDays(bill.billDate, -1),
    items: [],
    total: amount,
    isOpening: true,
    notes: `Balance before ${formatDate(bill.billDate)}, as printed on bill ${bill.billNumber || ''}`.trim(),
  };
}

/* ---------- 2. Price watch ---------- */

function priceEntries(bills, since) {
  const entries = [];
  for (const bill of bills) {
    if (bill.isOpening || bill.billDate < since) continue;
    for (const item of bill.items ?? []) {
      if (!isNumber(item.rate) || item.rate <= 0 || !itemKey(item.name)) continue;
      entries.push({
        supplier: bill.supplierName,
        supplierKey: supplierKey(bill.supplierName),
        item: item.name,
        itemKey: itemKey(item.name),
        unit: unitKey(item.unit),
        rate: item.rate,
        qty: isNumber(item.qty) ? item.qty : 0,
        mrp: isNumber(item.mrp) ? item.mrp : null,
        taxIncluded: Boolean(bill.taxIncluded),
        date: bill.billDate,
        order: `${bill.billDate}|${bill.createdAt ?? ''}`,
      });
    }
  }
  return entries.sort((a, b) => a.order.localeCompare(b.order));
}

const sameUnit = (a, b) => !a.unit || !b.unit || a.unit === b.unit;

/** Groups items into a Map of arrays by `keyOf`, keeping their order. */
function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

const percentOf = (part, whole) => Math.round((part / whole) * 1000) / 10;

/** Rises: each item's latest rate against the previous different rate from the same supplier. */
function findRises(histories) {
  const rises = [];
  for (const history of histories) {
    const latest = history.at(-1);
    const previous = [...history].reverse().find((e) => e.date < latest.date && e.rate !== latest.rate && sameUnit(e, latest));
    if (!previous || (latest.rate - previous.rate) / previous.rate < PRICE_CHANGE) continue;
    rises.push({
      item: latest.item, supplier: latest.supplier, from: previous.rate, to: latest.rate,
      since: previous.date, date: latest.date,
      percent: percentOf(latest.rate - previous.rate, previous.rate),
      extra: rupees(Math.round((latest.rate - previous.rate) * latest.qty * 100)),
    });
  }
  return rises.sort((a, b) => b.extra - a.extra);
}

/** The cheapest other supplier's comparable offer for the same item, if any. */
const bestOtherOffer = (offer, offers) =>
  offers
    .filter((other) => other.supplierKey !== offer.supplierKey && sameUnit(other, offer))
    .reduce((best, other) => (!best || other.rate < best.rate ? other : best), null);

/** Cheaper elsewhere: each supplier's latest rate for an item against the best other supplier's. */
function findCheaper(histories, entries, monthStart) {
  const latestByItem = groupBy(histories.map((history) => history.at(-1)), (latest) => latest.itemKey);
  const cheaper = [];
  for (const offers of latestByItem.values()) {
    for (const offer of offers) {
      const best = bestOtherOffer(offer, offers);
      if (!best || (offer.rate - best.rate) / offer.rate < PRICE_CHANGE) continue;
      const qty = entries
        .filter((e) => e.supplierKey === offer.supplierKey && e.itemKey === offer.itemKey && e.date >= monthStart)
        .reduce((sum, e) => sum + e.qty, 0);
      cheaper.push({
        item: offer.item, supplier: offer.supplier, rate: offer.rate,
        cheaperSupplier: best.supplier, cheaperRate: best.rate,
        saving: rupees(Math.round((offer.rate - best.rate) * qty * 100)), qty,
      });
    }
  }
  return cheaper.sort((a, b) => b.saving - a.saving);
}

/** Margins: only where MRP and net rate are both GST-inclusive, so they compare fairly. */
const findMargins = (histories) =>
  histories
    .map((history) => history.at(-1))
    .filter((e) => e.mrp > 0 && e.taxIncluded)
    .map((e) => ({ item: e.item, supplier: e.supplier, mrp: e.mrp, rate: e.rate, percent: percentOf(e.mrp - e.rate, e.mrp) }))
    .sort((a, b) => b.percent - a.percent);

/** The audit page asks for the same answer several times per render; keep the last one. */
let watchCache = null;
const cacheHit = (bills, today, days) =>
  watchCache?.bills === bills && watchCache.billsLen === bills.length && watchCache.today === today && watchCache.days === days;

/**
 * Rate rises, cheaper suppliers and margins, from bills in the last `days` days.
 * `today` is an ISO date.
 * @param {object[]} bills
 * @param {{ today?: string, days?: number }} [options]
 */
export function priceWatch(bills, { today, days = WINDOW_DAYS } = {}) {
  if (cacheHit(bills, today, days)) return watchCache.result;
  const entries = priceEntries(bills, addDays(today, -days));
  const histories = [...groupBy(entries, (entry) => `${entry.supplierKey}|${entry.itemKey}`).values()];
  const result = {
    rises: findRises(histories),
    cheaper: findCheaper(histories, entries, addDays(today, -MONTH_DAYS)),
    margins: findMargins(histories),
  };
  watchCache = { bills, billsLen: bills.length, today, days, result };
  return result;
}

/* ---------- 3. Money found ---------- */

/** Overcharged lines (qty × rate < amount by more than ₹1) on bills since `since`. */
function overcharges(bills, since) {
  const found = [];
  for (const bill of bills) {
    if (bill.billDate < since) continue;
    for (const item of bill.items ?? []) {
      if (!isNumber(item.qty) || !isNumber(item.rate) || !isNumber(item.amount)) continue;
      const extra = toPaise(item.amount) - Math.round(item.qty * item.rate * 100);
      if (extra > TOLERANCE_PAISE) found.push({ item: item.name, supplier: bill.supplierName, billNumber: bill.billNumber, date: bill.billDate, extra: rupees(extra) });
    }
  }
  return found;
}

let foundCache = null;

/**
 * Everything worth checking from the last 30 days, in rupees:
 * { total, overcharged, priceRises, cheaperElsewhere, balanceGaps, details }.
 */
export function moneyFound(bills, payments, today) {
  if (
    foundCache &&
    foundCache.bills === bills &&
    foundCache.billsLen === bills.length &&
    foundCache.payments === payments &&
    foundCache.paymentsLen === payments.length &&
    foundCache.today === today
  ) {
    return foundCache.result;
  }
  const since = addDays(today, -MONTH_DAYS);
  const watch = priceWatch(bills, { today });
  const over = overcharges(bills, since);
  const rises = watch.rises.filter((rise) => rise.date >= since);
  const gaps = khataMilan(bills, payments).filter((m) => m.status === 'supplier_higher' && m.bill.billDate >= since);
  const sum = (list, field) => rupees(list.reduce((total, entry) => total + toPaise(entry[field]), 0));
  const parts = {
    overcharged: sum(over, 'extra'),
    priceRises: sum(rises, 'extra'),
    cheaperElsewhere: sum(watch.cheaper, 'saving'),
    balanceGaps: sum(gaps, 'difference'),
  };
  const result = {
    total: rupees(Object.values(parts).reduce((total, value) => total + toPaise(value), 0)),
    ...parts,
    details: { overcharges: over, rises, cheaper: watch.cheaper, gaps, margins: watch.margins },
  };
  foundCache = { bills, billsLen: bills.length, payments, paymentsLen: payments.length, today, result };
  return result;
}
