/**
 * Supplier ledger maths.
 *
 * Shopkeepers rarely pay bill-by-bill: they pay a rounded lump sum every week.
 * Payments are therefore applied to the oldest unpaid bills first (FIFO), which
 * tells us exactly which bills are cleared and the date the account is "paid till".
 * All arithmetic is done in integer paise to avoid floating-point drift.
 */

export function toPaise(rupees) {
  const value = Number(rupees);
  return Number.isFinite(value) ? Math.round(value * 100) : 0;
}

const fromPaise = (paise) => paise / 100;

/** Canonical key so "M/s. Shree Balaji Hosiery" and "shree balaji hosiery" match. */
export function supplierKey(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/^m\s*\/\s*s\.?\s*/, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

function byDateThenCreated(dateField) {
  return (a, b) =>
    String(a[dateField]).localeCompare(String(b[dateField])) ||
    String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
}

/** Builds the account for one supplier from that supplier's bills and payments. */
export function buildSupplierLedger(bills, payments) {
  const sortedBills = [...bills].sort(byDateThenCreated('billDate'));
  const sortedPayments = [...payments].sort(byDateThenCreated('date'));

  const billedPaise = sortedBills.reduce((sum, bill) => sum + toPaise(bill.total), 0);
  const paidPaise = sortedPayments.reduce((sum, payment) => sum + toPaise(payment.amount), 0);

  let remainingPaise = paidPaise;
  let paidTill = null;
  let allPaidSoFar = true;

  const billRows = sortedBills.map((bill) => {
    const totalPaise = toPaise(bill.total);
    const appliedPaise = Math.min(remainingPaise, totalPaise);
    remainingPaise -= appliedPaise;
    const duePaise = totalPaise - appliedPaise;
    const status = duePaise === 0 ? 'paid' : appliedPaise > 0 ? 'partial' : 'unpaid';

    if (allPaidSoFar && status === 'paid') paidTill = bill.billDate;
    else allPaidSoFar = false;

    return { ...bill, status, paidAmount: fromPaise(appliedPaise), dueAmount: fromPaise(duePaise) };
  });

  const balancePaise = billedPaise - paidPaise;
  const firstUnpaid = billRows.find((bill) => bill.status !== 'paid');

  return {
    bills: billRows,
    payments: sortedPayments.reverse(),
    totalBilled: fromPaise(billedPaise),
    totalPaid: fromPaise(paidPaise),
    balanceDue: fromPaise(Math.max(0, balancePaise)),
    advance: fromPaise(Math.max(0, -balancePaise)),
    paidTill,
    oldestUnpaidDate: firstUnpaid ? firstUnpaid.billDate : null,
    unpaidCount: billRows.filter((bill) => bill.status !== 'paid').length,
    lastPaymentDate: sortedPayments.length ? sortedPayments[0].date : null,
  };
}

let ledgerCache = null;

/** True when the inputs are the same arrays, unchanged in length, as last time. */
const sameInputs = (cache, inputs) =>
  Boolean(cache) && Object.entries(inputs).every(([name, list]) => cache[name] === list && cache[`${name}Len`] === list.length);

/** Bills, payments and saved suppliers grouped by supplier key. */
function groupBySupplier(bills, payments, suppliers) {
  const groups = new Map();
  const groupFor = (name) => {
    const key = supplierKey(name);
    if (!groups.has(key)) groups.set(key, { key, name, latestDate: '', bills: [], payments: [], contact: null });
    return groups.get(key);
  };
  for (const bill of bills) {
    const group = groupFor(bill.supplierName);
    group.bills.push(bill);
    // Display the most recently used spelling of the supplier's name.
    if (bill.billDate >= group.latestDate) {
      group.latestDate = bill.billDate;
      group.name = bill.supplierName;
    }
  }
  for (const payment of payments) groupFor(payment.supplierName).payments.push(payment);
  for (const supplier of suppliers) {
    const group = groupFor(supplier.name);
    if (!group.bills.length) group.name = supplier.name;
    group.contact = supplier;
  }
  return [...groups.values()].filter((group) => group.key);
}

/**
 * Groups all records by supplier and returns ledgers sorted by amount due.
 * `suppliers` adds ones saved without any bill yet, and their WhatsApp numbers.
 * Results are memoized on the immutable store array references and lengths.
 */
export function buildLedgers(bills, payments, suppliers = []) {
  const inputs = { bills, payments, suppliers };
  if (sameInputs(ledgerCache, inputs)) return ledgerCache.result;
  const result = groupBySupplier(bills, payments, suppliers)
    .map((group) => ({
      key: group.key,
      name: group.name,
      phone: group.contact?.phone ?? '',
      upi: group.contact?.upi ?? '',
      ...buildSupplierLedger(group.bills, group.payments),
    }))
    .sort((a, b) => b.balanceDue - a.balanceDue || a.name.localeCompare(b.name));
  ledgerCache = { bills, billsLen: bills.length, payments, paymentsLen: payments.length, suppliers, suppliersLen: suppliers.length, result };
  return result;
}

/**
 * Suggests a rounded weekly payment, the way shopkeepers actually pay:
 * clear every pending bill up to `uptoDate`, rounded up to `roundTo` rupees.
 * The extra amount carries forward as an advance against the next bill.
 */
export function suggestPayment(ledger, { uptoDate = null, roundTo = 500 } = {}) {
  const pending = ledger.bills.filter(
    (bill) => bill.dueAmount > 0 && (!uptoDate || bill.billDate <= uptoDate),
  );
  const duePaise = pending.reduce((sum, bill) => sum + toPaise(bill.dueAmount), 0);
  const stepPaise = Math.max(1, toPaise(roundTo));
  const suggestedPaise = duePaise === 0 ? 0 : Math.ceil(duePaise / stepPaise) * stepPaise;

  return {
    billCount: pending.length,
    dueAmount: fromPaise(duePaise),
    suggestedAmount: fromPaise(suggestedPaise),
    extraAmount: fromPaise(suggestedPaise - duePaise),
    clearsTill: pending.length ? pending[pending.length - 1].billDate : null,
  };
}

/**
 * Shows how a payment would settle a supplier's bills, oldest first:
 * each pending bill is cleared, partly paid, or left as it is, and anything
 * beyond the last bill is kept as advance.
 */
export function allocatePayment(ledger, amount) {
  let leftPaise = Math.max(0, toPaise(amount));
  const rows = ledger.bills
    .filter((bill) => bill.dueAmount > 0)
    .map((bill) => {
      const duePaise = toPaise(bill.dueAmount);
      const appliedPaise = Math.min(leftPaise, duePaise);
      leftPaise -= appliedPaise;
      const afterPaise = duePaise - appliedPaise;
      return {
        bill,
        dueBefore: fromPaise(duePaise),
        applied: fromPaise(appliedPaise),
        dueAfter: fromPaise(afterPaise),
        result: afterPaise === 0 ? 'cleared' : appliedPaise > 0 ? 'partial' : 'untouched',
      };
    });
  const dueAfter = rows.reduce((sum, row) => sum + toPaise(row.dueAfter), 0);
  return {
    rows,
    clearedCount: rows.filter((row) => row.result === 'cleared').length,
    dueAfter: fromPaise(dueAfter),
    advance: fromPaise(leftPaise),
  };
}

/** The amount that clears every pending bill up to and including `billId`. */
export function amountToClear(ledger, billId) {
  let paise = 0;
  for (const bill of ledger.bills) {
    if (bill.dueAmount <= 0) continue;
    paise += toPaise(bill.dueAmount);
    if (bill.id === billId) return fromPaise(paise);
  }
  return fromPaise(paise);
}
