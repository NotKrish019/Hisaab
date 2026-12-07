/**
 * "Is this amount right?" checks - the reason shopkeepers keep a ledger at all.
 * Each check returns issues of the shape { type, severity, message }.
 * Severity is one of: 'danger' (likely money lost), 'warning', 'info'.
 */
import { formatDate, formatINR } from './format.js';
import { checkSupplierBalance } from './audit.js';
import { supplierKey, toPaise } from './ledger.js';

/** Allow ₹1 of slack for rounding on printed bills. */
const TOLERANCE_PAISE = 100;
/** Ignore rate changes smaller than 0.5%. */
const RATE_CHANGE_THRESHOLD = 0.005;
const SEVERITY_ORDER = { danger: 0, warning: 1, info: 2 };

const itemKey = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const billNumberKey = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);

/** One item line: qty × rate (less its discount %) against the amount the bill printed. */
function lineIssue(item) {
  if (!isNumber(item.qty) || !isNumber(item.rate) || !isNumber(item.amount)) return null;
  // Tally-style bills take the line's discount % off qty × rate.
  const grossPaise = Math.round(item.qty * item.rate * 100);
  const discounted = isNumber(item.discountPct) ? Math.round(grossPaise * (1 - item.discountPct / 100)) : grossPaise;
  const expectedPaise =
    Math.abs(toPaise(item.amount) - discounted) < Math.abs(toPaise(item.amount) - grossPaise) ? discounted : grossPaise;
  const differencePaise = toPaise(item.amount) - expectedPaise;
  if (Math.abs(differencePaise) <= TOLERANCE_PAISE) return null;
  return {
    type: 'line_mismatch',
    severity: differencePaise > 0 ? 'danger' : 'warning',
    message: `${item.name || 'An item'}: ${item.qty} × ${formatINR(item.rate)}${expectedPaise !== grossPaise ? ` less ${item.discountPct}%` : ''} = ${formatINR(expectedPaise / 100)}, but the bill shows ${formatINR(item.amount)} (${differencePaise > 0 ? 'overcharged' : 'undercharged'} by ${formatINR(Math.abs(differencePaise) / 100)}).`,
  };
}

/** The printed subtotal against the sum of the item amounts. */
function subtotalIssue(bill, itemsPaise) {
  if (itemsPaise === null || !isNumber(bill.subtotal)) return null;
  const differencePaise = toPaise(bill.subtotal) - itemsPaise;
  if (Math.abs(differencePaise) <= TOLERANCE_PAISE) return null;
  return {
    type: 'subtotal_mismatch',
    severity: differencePaise > 0 ? 'danger' : 'warning',
    message: `Items add up to ${formatINR(itemsPaise / 100)}, but the subtotal says ${formatINR(bill.subtotal)}.`,
  };
}

/** The printed total against subtotal − discount + tax + round-off. */
function totalIssue(bill, itemsPaise) {
  const basePaise = isNumber(bill.subtotal) ? toPaise(bill.subtotal) : itemsPaise;
  if (basePaise === null || !isNumber(bill.total)) return null;
  // On MRP-based bills GST is already inside the item amounts, so it is not added again.
  const addedTaxPaise = bill.taxIncluded ? 0 : toPaise(bill.tax);
  const expectedPaise = basePaise - toPaise(bill.discount) + addedTaxPaise + toPaise(bill.roundOff);
  const differencePaise = toPaise(bill.total) - expectedPaise;
  if (Math.abs(differencePaise) <= TOLERANCE_PAISE) return null;
  const formula = bill.taxIncluded ? 'Subtotal − discount + round-off' : 'Subtotal − discount + tax + round-off';
  return {
    type: 'total_mismatch',
    severity: differencePaise > 0 ? 'danger' : 'warning',
    message: `${formula} = ${formatINR(expectedPaise / 100)}, but the bill total is ${formatINR(bill.total)}.`,
  };
}

/** Verifies qty × rate per line, the items subtotal and the final total. */
export function checkArithmetic(bill) {
  const items = bill.items ?? [];
  const allLinesPriced = items.length > 0 && items.every((item) => isNumber(item.amount));
  const itemsPaise = allLinesPriced ? items.reduce((sum, item) => sum + toPaise(item.amount), 0) : null;
  return [...items.map(lineIssue), subtotalIssue(bill, itemsPaise), totalIssue(bill, itemsPaise)].filter(Boolean);
}

/** Flags a bill that has already been entered (same bill number, or same date and total). */
export function checkDuplicates(bill, existingBills) {
  const supplier = supplierKey(bill.supplierName);
  const number = billNumberKey(bill.billNumber);
  const others = existingBills.filter(
    (other) => other.id !== bill.id && supplierKey(other.supplierName) === supplier,
  );

  const sameNumber = number && others.find((other) => billNumberKey(other.billNumber) === number);
  if (sameNumber) {
    return [{
      type: 'duplicate',
      severity: 'danger',
      message: `Bill no. ${bill.billNumber} from this supplier is already saved (dated ${formatDate(sameNumber.billDate)}). Saving it again would count it twice.`,
    }];
  }

  const sameDayAndTotal = others.find(
    (other) => other.billDate === bill.billDate && toPaise(other.total) === toPaise(bill.total),
  );
  if (sameDayAndTotal && isNumber(bill.total)) {
    return [{
      type: 'possible_duplicate',
      severity: 'warning',
      message: `A ${formatINR(bill.total)} bill from this supplier on ${formatDate(bill.billDate)} is already saved. Is this the same bill?`,
    }];
  }
  return [];
}

/** The most recent rate this supplier charged for each item, on bills up to this one's date. */
function lastRates(bill, existingBills) {
  const supplier = supplierKey(bill.supplierName);
  const earlierBills = existingBills
    .filter((other) => other.id !== bill.id && supplierKey(other.supplierName) === supplier && other.billDate <= bill.billDate)
    .sort((a, b) => a.billDate.localeCompare(b.billDate));
  // Later bills overwrite earlier ones, leaving the most recent rate per item.
  const rates = new Map();
  for (const other of earlierBills) {
    for (const item of (other.items ?? []).filter((line) => isNumber(line.rate) && line.rate > 0)) {
      rates.set(itemKey(item.name), { rate: item.rate, unit: item.unit, billDate: other.billDate });
    }
  }
  return rates;
}

const unitsComparable = (a, b) => !a.unit || !b.unit || itemKey(a.unit) === itemKey(b.unit);

/** The issue for one item whose rate moved by more than the threshold, or null. */
function rateIssue(item, previous) {
  if (!previous || !isNumber(item.rate) || !unitsComparable(previous, item)) return null;
  const change = (item.rate - previous.rate) / previous.rate;
  if (Math.abs(change) < RATE_CHANGE_THRESHOLD) return null;
  const up = change > 0;
  const percent = `${up ? '+' : ''}${(change * 100).toFixed(1)}%`;
  return {
    type: up ? 'rate_increase' : 'rate_decrease',
    severity: up ? 'warning' : 'info',
    message: `${item.name}: rate ${up ? 'went up' : 'came down'} from ${formatINR(previous.rate)} to ${formatINR(item.rate)} (${percent}) since the ${formatDate(previous.billDate)} bill.`,
  };
}

/** Compares each item's rate with the last rate this supplier charged for it. */
export function checkRateChanges(bill, existingBills) {
  const rates = lastRates(bill, existingBills);
  return (bill.items ?? []).map((item) => rateIssue(item, rates.get(itemKey(item.name)))).filter(Boolean);
}

/** Runs every check and returns issues ordered from most to least serious. */
export function runChecks(bill, existingBills = [], payments = []) {
  return [
    ...checkDuplicates(bill, existingBills),
    ...checkSupplierBalance(bill, existingBills, payments),
    ...checkArithmetic(bill),
    ...checkRateChanges(bill, existingBills),
  ].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}
