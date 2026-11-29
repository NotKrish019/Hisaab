import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkSupplierBalance, claimedPrevious, compareBalance, khataMilan, moneyFound, openingBalanceBill, priceWatch,
} from '../../public/js/audit.js';
import { runChecks } from '../../public/js/checks.js';
import { buildSampleData } from '../../public/js/sampleData.js';
import { parseData } from '../../public/js/store.js';

const bill = (id, billDate, total, extra = {}) => ({
  id, supplierName: 'Ravi Traders', billNumber: id, billDate, total, items: [], createdAt: `${billDate}T10:00:00Z`, ...extra,
});
const pay = (date, amount, mode = 'upi') => ({ supplierName: 'Ravi Traders', date, amount, mode });

describe('khata milan: the supplier’s balance against your khata', () => {
  const earlier = [bill('B1', '2026-10-01', 3000), bill('B2', '2026-10-10', 2000)];

  it('matches when their previous balance equals bills minus payments', () => {
    const latest = bill('B3', '2026-10-20', 1500, { previousBalance: 3000 });
    const result = compareBalance(latest, [...earlier, latest], [pay('2026-10-12', 2000)]);
    assert.equal(result.status, 'match');
    assert.equal(result.ours, 3000);
  });

  it('names the payment they have not credited when they claim more', () => {
    const latest = bill('B3', '2026-10-20', 1500, { previousBalance: 5000 });
    const result = compareBalance(latest, [...earlier, latest], [pay('2026-10-12', 2000)]);
    assert.equal(result.status, 'supplier_higher');
    assert.equal(result.difference, 2000);
    assert.match(result.hint, /₹2,000 payment on 12 Oct 2026 is probably not credited/);
  });

  it('names the bill missing on their side when they claim less', () => {
    const latest = bill('B3', '2026-10-20', 1500, { previousBalance: 3000 });
    const result = compareBalance(latest, [...earlier, latest], []);
    assert.equal(result.status, 'supplier_lower');
    assert.match(result.hint, /Bill no\. B2 \(₹2,000, 10 Oct 2026\) may be missing/);
  });

  it('accepts a same-day payment either way', () => {
    const latest = bill('B3', '2026-10-20', 1500, { previousBalance: 5000 });
    assert.equal(compareBalance(latest, [...earlier, latest], [pay('2026-10-20', 2000)]).status, 'match');
    const after = bill('B4', '2026-10-20', 1500, { previousBalance: 3000 });
    assert.equal(compareBalance(after, [...earlier, after], [pay('2026-10-20', 2000)]).status, 'match');
  });

  it('treats a first bill’s balance as history from before Hisaab', () => {
    const first = bill('B1', '2026-10-01', 5026, { previousBalance: 4361, outstanding: 9387 });
    const result = compareBalance(first, [first], []);
    assert.equal(result.status, 'opening');
    const opening = openingBalanceBill(first, 4361);
    assert.deepEqual([opening.billDate, opening.total, opening.isOpening], ['2026-09-30', 4361, true]);
    assert.equal(compareBalance(first, [opening, first], []).status, 'match');
  });

  it('works out the previous balance from TOTAL O/S when PREV.BAL is not printed', () => {
    assert.equal(claimedPrevious({ outstanding: 9387, total: 5026 }), 4361);
    assert.equal(claimedPrevious({ total: 5026 }), null);
  });

  it('flags a bill whose own figures do not add up', () => {
    const odd = bill('B1', '2026-10-01', 5026, { previousBalance: 4361, outstanding: 9000 });
    const types = checkSupplierBalance(odd, [odd], []).map((issue) => issue.type);
    assert.ok(types.includes('balance_inconsistent'));
  });

  it('is part of the bill check, with money at risk shown first', () => {
    const latest = bill('B3', '2026-10-20', 1500, { previousBalance: 5000 });
    const [first] = runChecks(latest, earlier, [pay('2026-10-12', 2000)]);
    assert.equal(first.type, 'balance_mismatch');
    assert.equal(first.severity, 'danger');
  });

  it('uses each supplier’s newest bill that prints a balance', () => {
    const a = bill('B3', '2026-10-20', 1500, { previousBalance: 3000 });
    const b = bill('B4', '2026-10-25', 700, { previousBalance: 4500 });
    const [entry] = khataMilan([...earlier, a, b], [pay('2026-10-12', 2000)]);
    assert.equal(entry.bill.id, 'B4');
    assert.equal(entry.status, 'match');
  });
});

describe('price watch', () => {
  const today = '2026-11-29';
  const item = (name, qty, rate, extra = {}) => ({ name, qty, unit: 'pcs', rate, amount: qty * rate, ...extra });
  const bills = [
    { supplierName: 'Glamour', billDate: '2026-10-01', items: [item('Lakme Kajal', 12, 150)] },
    { supplierName: 'Glamour', billDate: '2026-11-20', items: [item('Lakme Kajal', 12, 155)] },
    { supplierName: 'Radha Raman', billDate: '2026-11-10', items: [item('Lakme Kajal', 6, 146, { mrp: 199 })], taxIncluded: true },
    { supplierName: 'Radha Raman', billDate: '2026-11-11', items: [item('Bleach', 2, 274.45, { mrp: 499 })], taxIncluded: true },
    { supplierName: 'Kanpur', billDate: '2026-11-12', items: [item('Vest', 10, 90, { mrp: 120 })] }, // GST not included
  ];
  const watch = priceWatch(bills, { today });

  it('finds a rate rise from the same supplier and what it cost on the last bill', () => {
    assert.deepEqual(watch.rises.map((r) => [r.item, r.from, r.to, r.percent, r.extra]), [['Lakme Kajal', 150, 155, 3.3, 60]]);
  });

  it('finds the same item cheaper from another supplier', () => {
    const [offer] = watch.cheaper;
    assert.deepEqual([offer.supplier, offer.rate, offer.cheaperSupplier, offer.cheaperRate, offer.saving], ['Glamour', 155, 'Radha Raman', 146, 108]);
  });

  it('shows margins only where MRP and rate are both GST-inclusive', () => {
    assert.deepEqual(watch.margins.map((m) => [m.item, m.percent]), [['Bleach', 45], ['Lakme Kajal', 26.6]]);
  });

  it('ignores prices older than 90 days', () => {
    assert.equal(priceWatch(bills, { today: '2027-06-01' }).rises.length, 0);
  });
});

describe('money found: the sample shop', () => {
  const data = parseData(buildSampleData('2026-11-29'));
  const found = moneyFound(data.bills, data.payments, '2026-11-29');

  it('adds up overcharges, price rises, cheaper suppliers and balance gaps', () => {
    assert.deepEqual(
      [found.overcharged, found.priceRises, found.cheaperElsewhere, found.balanceGaps, found.total],
      [13, 288, 135, 1752, 2188],
    );
  });

  it('explains the balance gap: a UPI payment Radha Raman has not credited', () => {
    const [gap] = found.details.gaps;
    assert.equal(gap.name, 'Radha Raman Traders');
    assert.match(gap.hint, /₹1,752 payment on .* is probably not credited/);
  });

  it('keeps the shop’s dues unchanged (Radha Raman’s account nets to zero)', () => {
    const radha = data.bills.filter((b) => b.supplierName === 'Radha Raman Traders').reduce((s, b) => s + b.total, 0);
    const paid = data.payments.filter((p) => p.supplierName === 'Radha Raman Traders').reduce((s, p) => s + p.amount, 0);
    assert.equal(radha, paid);
  });
});
