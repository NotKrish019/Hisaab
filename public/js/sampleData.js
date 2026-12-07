/**
 * Demo data for a small cosmetics + hosiery shop. It shows every feature:
 * part payments, "paid till", a rate increase, an overcharged line, a
 * handwritten bill, and for the Hisaab audit: a supplier whose printed balance
 * leaves out a UPI payment (khata milan), items cheaper from another supplier,
 * MRP-based margins and a learned bill layout. Dates are relative to today so
 * the demo always looks current. All names and GSTINs are made up.
 */
import { addDays } from './format.js';

const RADHA_GSTIN = '07AAKFR4821C1ZE'; // made up, checksum-valid

/** A deep copy of a plain sample record, so the app can never change the constants. */
const copy = (record) => JSON.parse(JSON.stringify(record));

/** Sample bills; `offset` is the bill date in days from today. */
const SAMPLE_BILLS = Object.freeze([
  {
    supplierName: 'Shree Balaji Hosiery', billNumber: 'SBH/412', offset: -20,
    items: [
      { name: 'Rupa Frontline Vest 85cm', qty: 24, unit: 'pcs', rate: 95, amount: 2280 },
      { name: 'Lux Cozi Brief M', qty: 30, unit: 'pcs', rate: 62, amount: 1860 },
    ],
    subtotal: 4140, discount: 0, tax: 207, roundOff: 0, total: 4347, confidence: 'high', notes: '',
  },
  {
    supplierName: 'Shree Balaji Hosiery', billNumber: 'SBH/438', offset: -13,
    items: [
      { name: 'Rupa Frontline Vest 85cm', qty: 24, unit: 'pcs', rate: 95, amount: 2280 },
      { name: 'Dollar Bigboss Vest 90cm', qty: 20, unit: 'pcs', rate: 105, amount: 2100 },
    ],
    subtotal: 4380, discount: 0, tax: 219, roundOff: 0, total: 4599, confidence: 'high', notes: '',
  },
  {
    supplierName: 'Shree Balaji Hosiery', billNumber: 'SBH/451', offset: -2,
    items: [
      { name: 'Rupa Frontline Vest 85cm', qty: 24, unit: 'pcs', rate: 102, amount: 2448 },
      { name: 'Lux Cozi Brief M', qty: 30, unit: 'pcs', rate: 62, amount: 1860 },
    ],
    subtotal: 4308, discount: 0, tax: 215.4, roundOff: -0.4, total: 4523, confidence: 'high', notes: '',
  },
  {
    supplierName: 'Glamour Cosmetics Distributors', billNumber: 'GCD/2150', offset: -15,
    items: [{ name: 'Lakme 9to5 Primer Matte 30ml', qty: 6, unit: 'pcs', rate: 360, amount: 2160 }],
    subtotal: 2160, discount: 0, tax: 388.8, roundOff: 0.2, total: 2549, confidence: 'high', notes: '',
  },
  {
    supplierName: 'Glamour Cosmetics Distributors', billNumber: 'GCD/2201', offset: -2,
    items: [
      { name: 'Lakme 9to5 Primer Matte 30ml', qty: 6, unit: 'pcs', rate: 380, amount: 2280 },
      { name: 'Maybelline Fit Me Foundation 128', qty: 6, unit: 'pcs', rate: 395, amount: 2370 },
      { name: 'Himalaya Lip Balm 10g', qty: 2, unit: 'pcs', rate: 86.5, amount: 173 },
    ],
    subtotal: 4823, discount: 0, tax: 868.14, roundOff: -0.14, total: 5691, confidence: 'high', notes: '',
  },
  {
    supplierName: 'Glamour Cosmetics Distributors', billNumber: 'GCD/2219', offset: -1,
    items: [
      { name: 'Lakme Eyeconic Kajal', qty: 12, unit: 'pcs', rate: 155, amount: 1860 },
      { name: 'Himalaya Lip Balm 10g', qty: 2, unit: 'pcs', rate: 86.5, amount: 173 },
      { name: 'Ponds Dreamflower Talc 100g', qty: 1, unit: 'pcs', rate: 68, amount: 68 },
    ],
    subtotal: 2101, discount: 0, tax: 378.18, roundOff: -0.18, total: 2479, confidence: 'high', notes: '',
  },
  {
    supplierName: 'Glamour Cosmetics Distributors', billNumber: 'GCD/2236', offset: 0,
    items: [
      { name: 'Maybelline Fit Me Foundation 128', qty: 2, unit: 'pcs', rate: 395, amount: 790 },
      { name: 'Elle18 Nail Pop', qty: 12, unit: 'pcs', rate: 45, amount: 540 },
      { name: 'Lakme Eyeconic Kajal', qty: 1, unit: 'pcs', rate: 155, amount: 168 },
    ],
    subtotal: 1498, discount: 0, tax: 269.64, roundOff: 0.36, total: 1768, confidence: 'high', notes: '',
  },
  {
    supplierName: 'Kanpur Garment House', billNumber: '77', offset: -6,
    items: [
      { name: 'Cotton Leggings Free Size', qty: 20, unit: 'pcs', rate: 120, amount: 2400 },
      { name: 'Kids T-Shirt Round Neck', qty: 10, unit: 'pcs', rate: 85, amount: 850 },
    ],
    subtotal: 3250, discount: 0, tax: 0, roundOff: 0, total: 3250, confidence: 'medium',
    notes: 'Handwritten bill (kachcha bill). Please double-check the quantities.',
  },
  {
    supplierName: 'Radha Raman Traders', supplierGstin: RADHA_GSTIN, billNumber: 'RRT-0912', offset: -25,
    items: [{ name: 'Lakme Eyeconic Kajal', qty: 12, unit: 'pcs', rate: 146, amount: 1752, mrp: 199 }],
    subtotal: 1752, discount: 0, tax: 267.25, taxIncluded: true, roundOff: 0, total: 1752, confidence: 'high', notes: '',
  },
  {
    // Their "PREV.BAL" still counts the 1,752 that was paid by UPI: khata milan flags it.
    supplierName: 'Radha Raman Traders', supplierGstin: RADHA_GSTIN, billNumber: 'RRT-0947', offset: -9,
    items: [
      { name: 'FYC Korean Glass Bleach 270 gm', qty: 2, unit: 'pcs', rate: 274.45, amount: 548.9, mrp: 499, discountPct: 45 },
      { name: 'Lakme Eyeconic Kajal', qty: 6, unit: 'pcs', rate: 146, amount: 876, mrp: 199 },
      { name: 'Himalaya Lip Balm 10g', qty: 4, unit: 'pcs', rate: 82, amount: 328, mrp: 110 },
    ],
    subtotal: 1752.9, discount: 0, tax: 267.39, taxIncluded: true, roundOff: 0.1, total: 1753,
    previousBalance: 1752, outstanding: 3505, confidence: 'high', notes: '',
  },
]);

const SAMPLE_PAYMENTS = Object.freeze([
  { supplierName: 'Shree Balaji Hosiery', offset: -10, amount: 9000, mode: 'upi', note: 'Weekly payment' },
  { supplierName: 'Glamour Cosmetics Distributors', offset: -12, amount: 3000, mode: 'cash', note: '' },
  { supplierName: 'Radha Raman Traders', offset: -18, amount: 1752, mode: 'upi', note: 'UPI via PhonePe · Ref 433518200417' },
  { supplierName: 'Radha Raman Traders', offset: -4, amount: 1753, mode: 'cash', note: '' },
]);

// A bill layout Hisaab learned when an earlier Radha Raman bill was corrected.
const SAMPLE_SUPPLIERS = Object.freeze([{ name: 'Radha Raman Traders', gstin: RADHA_GSTIN, layout: { columns: { 'n r': 'net_rate' } } }]);

/** The sample shop, dated relative to `today` (an ISO date). Ids are stable: sample-1, sample-2… */
export function buildSampleData(today) {
  let counter = 0;
  const dated = (field) => ({ offset, ...record }) => {
    const date = addDays(today, offset);
    counter += 1;
    return { ...copy(record), [field]: date, id: `sample-${counter}`, createdAt: `${date}T10:00:0${counter % 10}Z` };
  };
  const bills = SAMPLE_BILLS.map(dated('billDate'));
  const payments = SAMPLE_PAYMENTS.map(dated('date'));
  const suppliers = SAMPLE_SUPPLIERS.map(copy);
  return { bills, payments, suppliers };
}
