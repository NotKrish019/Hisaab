/**
 * The shop's own catalogue, learned from bills already saved.
 *
 * OCR slips a character now and then ("Sports Bra 348" for "34B",
 * "Rupa Vest S0cm" for "80cm"). Once an item has been saved correctly, later
 * scans are snapped to that spelling, so the scanner gets better the more it
 * is used, with no retraining.
 */
import { similarity } from './intent.js';
import { supplierKey } from './ledger.js';

const MIN_SIMILARITY = 0.85;

const comparable = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Distinct item names, the supplier's own first, then the rest of the shop. */
export function knownItems(bills, supplierName) {
  const key = supplierKey(supplierName);
  const own = new Set();
  const others = new Set();
  for (const bill of bills) {
    const target = supplierKey(bill.supplierName) === key ? own : others;
    for (const item of bill.items ?? []) if (item.name) target.add(item.name);
  }
  return [...own, ...[...others].filter((name) => !own.has(name))];
}

/** The closest known spelling, if it is clearly the same product. */
export function closestKnown(name, catalogue) {
  const target = comparable(name);
  if (target.length < 4) return null;
  let best = null;
  let bestScore = 0;
  for (const known of catalogue) {
    const score = similarity(target, comparable(known));
    if (score > bestScore) {
      best = known;
      bestScore = score;
    }
  }
  if (!best || bestScore === 1 || bestScore < MIN_SIMILARITY) return null;
  // Never change a number the bill depends on: sizes must differ only by look-alike characters.
  return lookalikeDigitsOnly(target, comparable(best)) ? best : null;
}

const LOOKALIKES = [
  ['0', 'o'], ['1', 'l'], ['1', 'i'], ['5', 's'], ['8', 'b'], ['2', 'z'], ['6', 'g'], ['8', 's'],
];

/** Digits may only differ where OCR confuses a digit with a letter ("348" vs "34b"). */
function lookalikeDigitsOnly(a, b) {
  const digitsA = a.match(/\d+/g)?.join(' ') ?? '';
  const digitsB = b.match(/\d+/g)?.join(' ') ?? '';
  if (digitsA === digitsB || a.length !== b.length) return digitsA === digitsB;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === b[i]) continue;
    const pair = [a[i], b[i]];
    const isLookalike = LOOKALIKES.some(([x, y]) => (pair[0] === x && pair[1] === y) || (pair[0] === y && pair[1] === x));
    if (!isLookalike && (/\d/.test(a[i]) || /\d/.test(b[i]))) return false;
  }
  return true;
}

/** Corrects a scanned bill's item names; returns the bill and what changed. */
export function applyItemMemory(bill, savedBills) {
  const catalogue = knownItems(savedBills, bill.supplierName);
  const corrections = [];
  const items = (bill.items ?? []).map((item) => {
    const known = closestKnown(item.name, catalogue);
    if (!known) return item;
    corrections.push({ from: item.name, to: known });
    return { ...item, name: known };
  });
  return { bill: { ...bill, items }, corrections };
}
