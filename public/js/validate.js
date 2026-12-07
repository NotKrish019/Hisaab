/**
 * Normalisation and validation for bills and payments.
 * Shared by the browser (manual entry, backups) and the server (AI output),
 * so every bill is cleaned by exactly the same rules.
 */

export const LIMITS = Object.freeze({
  maxItems: 200,
  maxAmount: 100_000_000,
  textShort: 120,
  textLong: 500,
});

export const PAYMENT_MODES = Object.freeze(['cash', 'upi', 'cheque', 'bank']);
export const MODE_LABELS = Object.freeze({ cash: 'Cash', upi: 'UPI', cheque: 'Cheque', bank: 'Bank transfer' });
const CONFIDENCE_LEVELS = new Set(['high', 'medium', 'low']);
const GSTIN_PATTERN = /^[0-9]{2}[A-Z0-9]{13}$/;

/** Trims, strips control characters, collapses whitespace and caps length. */
/**
 * @param {unknown} value
 * @param {number} [maxLength]
 * @returns {string}
 */
export function cleanText(value, maxLength = LIMITS.textShort) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value)
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Parses an amount such as 1768, "1,768.50" or "Rs. 1768" into a number
 * rounded to paise. Returns null for blanks or anything unparseable.
 */
export function cleanAmount(value, { allowNegative = false } = {}) {
  if (value === null || value === undefined || value === '') return null;
  const raw = typeof value === 'string' ? value.replace(/₹|rs\.?|inr|,|\s/gi, '') : value;
  if (raw === '') return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount)) return null;
  if (!allowNegative && amount < 0) return null;
  if (Math.abs(amount) > LIMITS.maxAmount) return null;
  return Math.round(amount * 100) / 100;
}

/**
 * Converts common Indian date formats to ISO (YYYY-MM-DD).
 * Accepts YYYY-MM-DD, DD/MM/YYYY, DD-MM-YY and DD.MM.YYYY.
 * Day-first is assumed because that is how Indian bills are written.
 */
export function normalizeDate(value) {
  const text = cleanText(value, 20);
  let year;
  let month;
  let day;

  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dayFirst = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (iso) {
    [, year, month, day] = iso.map(Number);
  } else if (dayFirst) {
    [, day, month, year] = dayFirst.map(Number);
    if (year < 100) year += 2000;
  } else {
    return '';
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  const isRealDate =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  if (!isRealDate || year < 2000 || year > 2100) return '';
  return date.toISOString().slice(0, 10);
}

function normalizeItem(raw) {
  const item = raw && typeof raw === 'object' ? raw : {};
  const qty = cleanAmount(item.qty);
  const rate = cleanAmount(item.rate);
  let amount = cleanAmount(item.amount);
  if (amount === null && qty !== null && rate !== null) {
    amount = Math.round(qty * rate * 100) / 100;
  }
  // MRP-based bills (cosmetics, FMCG): the printed MRP and the discount % that gives the net rate.
  const mrp = cleanAmount(item.mrp);
  const discountPct = cleanAmount(item.discountPct);
  return {
    name: cleanText(item.name),
    qty,
    unit: cleanText(item.unit, 20),
    rate,
    amount,
    ...(mrp !== null ? { mrp } : {}),
    ...(discountPct !== null && discountPct <= 100 ? { discountPct } : {}),
  };
}

function optionalAmount(field, value) {
  const amount = cleanAmount(value);
  return amount === null ? {} : { [field]: amount };
}

/** Turns any bill-like object (AI output, form data, backup) into a clean bill. */
export function normalizeBill(raw) {
  const bill = raw && typeof raw === 'object' ? raw : {};
  const items = Array.isArray(bill.items)
    ? bill.items
        .slice(0, LIMITS.maxItems)
        .map(normalizeItem)
        .filter((item) => item.name || item.amount !== null)
    : [];
  const gstin = cleanText(bill.supplierGstin, 15).toUpperCase();
  const confidence = cleanText(bill.confidence, 10).toLowerCase();

  return {
    supplierName: cleanText(bill.supplierName),
    supplierGstin: GSTIN_PATTERN.test(gstin) ? gstin : '',
    billNumber: cleanText(bill.billNumber, 40),
    billDate: normalizeDate(bill.billDate),
    items,
    subtotal: cleanAmount(bill.subtotal),
    discount: cleanAmount(bill.discount) ?? 0,
    tax: cleanAmount(bill.tax) ?? 0,
    roundOff: cleanAmount(bill.roundOff, { allowNegative: true }) ?? 0,
    total: cleanAmount(bill.total),
    // GST already inside the item amounts (MRP-based bills): it must not be added again.
    ...(bill.taxIncluded === true || bill.taxIncluded === 'true' ? { taxIncluded: true } : {}),
    // The supplier's own account printed on the bill (PREV.BAL / TOTAL O/S), for khata milan.
    ...optionalAmount('previousBalance', bill.previousBalance),
    ...optionalAmount('outstanding', bill.outstanding),
    // A balance from before the shop started using Hisaab.
    ...(bill.isOpening === true ? { isOpening: true } : {}),
    confidence: CONFIDENCE_LEVELS.has(confidence) ? confidence : 'medium',
    notes: cleanText(bill.notes, LIMITS.textLong),
  };
}

/** Returns a list of human-readable problems that block saving a bill. */
export function validateBill(bill) {
  const errors = [];
  if (!bill.supplierName) errors.push('Supplier name is required.');
  if (!bill.billDate) errors.push('Bill date is required.');
  if (bill.total === null || bill.total <= 0) errors.push('Bill total must be more than zero.');
  return errors;
}

export function normalizePayment(raw) {
  const payment = raw && typeof raw === 'object' ? raw : {};
  const mode = cleanText(payment.mode, 10).toLowerCase();
  return {
    supplierName: cleanText(payment.supplierName),
    date: normalizeDate(payment.date),
    amount: cleanAmount(payment.amount),
    mode: PAYMENT_MODES.includes(mode) ? mode : 'cash',
    note: cleanText(payment.note, LIMITS.textLong),
  };
}

export function validatePayment(payment) {
  const errors = [];
  if (!payment.supplierName) errors.push('Choose a supplier.');
  if (!payment.date) errors.push('Payment date is required.');
  if (payment.amount === null || payment.amount <= 0) errors.push('Amount must be more than zero.');
  return errors;
}
