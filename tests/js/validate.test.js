import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cleanAmount,
  cleanText,
  normalizeBill,
  normalizeDate,
  normalizePayment,
  validateBill,
  validatePayment,
} from '../../public/js/validate.js';

describe('cleanAmount', () => {
  it('parses Indian-formatted rupee strings', () => {
    assert.equal(cleanAmount('₹1,23,456.50'), 123456.5);
    assert.equal(cleanAmount('Rs. 1768'), 1768);
    assert.equal(cleanAmount(' 2,479 '), 2479);
  });
  it('rounds to paise', () => {
    assert.equal(cleanAmount(10.005), 10.01);
  });
  it('rejects blanks, text, negatives and absurd values', () => {
    for (const value of [null, undefined, '', 'abc', -5, Infinity, 1e12]) {
      assert.equal(cleanAmount(value), null, `expected null for ${value}`);
    }
  });
  it('allows negatives when asked (round-off)', () => {
    assert.equal(cleanAmount('-0.40', { allowNegative: true }), -0.4);
  });
});

describe('normalizeDate', () => {
  it('reads day-first Indian dates', () => {
    assert.equal(normalizeDate('05/11/26'), '2026-11-05');
    assert.equal(normalizeDate('5-11-2026'), '2026-11-05');
    assert.equal(normalizeDate('28.11.2026'), '2026-11-28');
    assert.equal(normalizeDate('2026-11-28'), '2026-11-28');
  });
  it('rejects impossible or malformed dates', () => {
    for (const value of ['31/02/2026', '2026-13-01', 'yesterday', '', null, '01/01/1999']) {
      assert.equal(normalizeDate(value), '', `expected '' for ${value}`);
    }
  });
});

describe('cleanText', () => {
  it('strips control characters, collapses spaces and caps length', () => {
    assert.equal(cleanText('  Rupa\n\tVest  '), 'Rupa Vest');
    assert.equal(cleanText('x'.repeat(500), 10).length, 10);
    assert.equal(cleanText({ evil: true }), '');
  });
});

describe('normalizeBill', () => {
  it('cleans AI output into a safe bill', () => {
    const bill = normalizeBill({
      supplierName: '  Shree Balaji Hosiery ',
      supplierGstin: '09abcde1234f1z5',
      billNumber: 'SBH/451',
      billDate: '26/11/2026',
      items: [
        { name: 'Rupa Vest 85cm', qty: '24', unit: 'pcs', rate: '102', amount: null },
        { name: '', qty: null, rate: null, amount: null },
      ],
      subtotal: '2,448',
      tax: null,
      roundOff: '-0.4',
      total: '2,447.60',
      confidence: 'HIGH',
      notes: 'ok',
    });
    assert.equal(bill.supplierName, 'Shree Balaji Hosiery');
    assert.equal(bill.supplierGstin, '09ABCDE1234F1Z5');
    assert.equal(bill.billDate, '2026-11-26');
    assert.equal(bill.items.length, 1, 'blank lines are dropped');
    assert.equal(bill.items[0].amount, 2448, 'missing amount is computed from qty × rate');
    assert.equal(bill.tax, 0);
    assert.equal(bill.roundOff, -0.4);
    assert.equal(bill.total, 2447.6);
    assert.equal(bill.confidence, 'high');
  });

  it('survives garbage input', () => {
    for (const value of [null, 'text', 42, [], { items: 'nope' }]) {
      const bill = normalizeBill(value);
      assert.deepEqual(bill.items, []);
      assert.equal(bill.confidence, 'medium');
    }
  });

  it('drops invalid GSTINs and caps item count', () => {
    const bill = normalizeBill({ supplierGstin: 'not-a-gstin', items: Array.from({ length: 500 }, () => ({ name: 'x' })) });
    assert.equal(bill.supplierGstin, '');
    assert.equal(bill.items.length, 200);
  });
});

describe('validateBill / validatePayment', () => {
  it('requires supplier, date and a positive total', () => {
    assert.equal(validateBill(normalizeBill({})).length, 3);
    assert.deepEqual(validateBill(normalizeBill({ supplierName: 'A', billDate: '2026-11-01', total: 10 })), []);
  });

  it('requires supplier, date and a positive amount for payments', () => {
    assert.equal(validatePayment(normalizePayment({ amount: 0 })).length, 3);
    const payment = normalizePayment({ supplierName: 'A', date: '2026-11-01', amount: '6,000', mode: 'UPI' });
    assert.deepEqual(validatePayment(payment), []);
    assert.equal(payment.mode, 'upi');
    assert.equal(normalizePayment({ mode: 'bitcoin' }).mode, 'cash');
  });
});

describe('MRP, discount % and GST-included bills', () => {
  it('keeps the MRP and discount % of an item, and drops a bad percent', () => {
    const bill = normalizeBill({
      items: [
        { name: 'FYC Bleach', qty: '2', rate: '274.45', amount: '548.90', mrp: '499', discountPct: '45' },
        { name: 'Soap', qty: 1, rate: 10, amount: 10, discountPct: 140 },
      ],
      taxIncluded: true,
    });
    assert.deepEqual(bill.items[0], { name: 'FYC Bleach', qty: 2, unit: '', rate: 274.45, amount: 548.9, mrp: 499, discountPct: 45 });
    assert.equal('discountPct' in bill.items[1], false);
    assert.equal(bill.taxIncluded, true);
    assert.equal('taxIncluded' in normalizeBill({ taxIncluded: false }), false);
  });
});

describe('khata milan fields', () => {
  it('keeps the supplier’s printed balance and the opening-balance flag, and drops junk', () => {
    const bill = normalizeBill({ supplierName: 'Ravi', previousBalance: '4,361', outstanding: '9387.00', isOpening: true });
    assert.deepEqual([bill.previousBalance, bill.outstanding, bill.isOpening], [4361, 9387, true]);
    const plain = normalizeBill({ supplierName: 'Ravi', previousBalance: 'abc', isOpening: 'yes' });
    assert.equal('previousBalance' in plain, false);
    assert.equal('isOpening' in plain, false);
  });
});

describe('bill form items total', () => {
  it('adds the priced lines and says nothing when none is priced', async () => {
    const { itemsTotalText } = await import('../../public/js/views/billForm.js');
    assert.equal(itemsTotalText([{ amount: 100 }, { amount: null }, { amount: 50.5 }]), 'Items add up to ₹150.5');
    assert.equal(itemsTotalText([{ amount: null }]), '');
    assert.equal(itemsTotalText([]), '');
  });
});
