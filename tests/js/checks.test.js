import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkArithmetic, checkDuplicates, checkRateChanges, runChecks } from '../../public/js/checks.js';

const baseBill = {
  id: 'new',
  supplierName: 'Glamour Cosmetics',
  billNumber: 'GCD/2236',
  billDate: '2026-11-28',
  items: [
    { name: 'Maybelline Fit Me 128', qty: 2, unit: 'pcs', rate: 395, amount: 790 },
    { name: 'Elle18 Nail Pop', qty: 12, unit: 'pcs', rate: 45, amount: 540 },
  ],
  subtotal: 1330,
  discount: 0,
  tax: 239.4,
  roundOff: 0.6,
  total: 1570,
};

const types = (issues) => issues.map((issue) => issue.type);

describe('checkArithmetic', () => {
  it('passes a bill whose numbers add up', () => {
    assert.deepEqual(checkArithmetic(baseBill), []);
  });

  it('flags an overcharged line as money at risk', () => {
    const bill = { ...baseBill, items: [{ name: 'Lakme Kajal', qty: 1, unit: 'pcs', rate: 155, amount: 168 }], subtotal: 168, tax: 0, roundOff: 0, total: 168 };
    const [issue] = checkArithmetic(bill);
    assert.equal(issue.type, 'line_mismatch');
    assert.equal(issue.severity, 'danger');
    assert.match(issue.message, /overcharged by ₹13/);
  });

  it('flags a subtotal that does not match the items', () => {
    assert.deepEqual(types(checkArithmetic({ ...baseBill, subtotal: 1400, total: 1640 })), ['subtotal_mismatch']);
  });

  it('flags a total that does not match subtotal, tax and discount', () => {
    const [issue] = checkArithmetic({ ...baseBill, total: 1700 });
    assert.equal(issue.type, 'total_mismatch');
    assert.equal(issue.severity, 'danger');
  });

  it('treats an undercharge as a warning, not danger', () => {
    const [issue] = checkArithmetic({ ...baseBill, total: 1500 });
    assert.equal(issue.severity, 'warning');
  });

  it('allows ₹1 of rounding slack', () => {
    assert.deepEqual(checkArithmetic({ ...baseBill, total: 1570.9 }), []);
  });

  it('uses the items sum when no subtotal is printed', () => {
    assert.deepEqual(checkArithmetic({ ...baseBill, subtotal: null }), []);
    assert.deepEqual(types(checkArithmetic({ ...baseBill, subtotal: null, total: 2000 })), ['total_mismatch']);
  });

  it('skips lines with missing numbers instead of guessing', () => {
    const bill = { ...baseBill, items: [{ name: 'Unreadable', qty: null, rate: null, amount: null }], subtotal: null };
    assert.deepEqual(checkArithmetic(bill), []);
  });
});

describe('checkDuplicates', () => {
  it('flags the same bill number from the same supplier', () => {
    const existing = [{ ...baseBill, id: 'old', billNumber: 'gcd 2236', supplierName: 'GLAMOUR COSMETICS' }];
    assert.deepEqual(types(checkDuplicates(baseBill, existing)), ['duplicate']);
  });

  it('warns about the same date and total when bill numbers differ', () => {
    const existing = [{ ...baseBill, id: 'old', billNumber: 'OTHER' }];
    assert.deepEqual(types(checkDuplicates(baseBill, existing)), ['possible_duplicate']);
  });

  it('ignores other suppliers and the bill itself', () => {
    const existing = [{ ...baseBill, supplierName: 'Someone Else', id: 'old' }, baseBill];
    assert.deepEqual(checkDuplicates(baseBill, existing), []);
  });
});

describe('checkRateChanges', () => {
  const earlier = {
    ...baseBill,
    id: 'old',
    billNumber: 'GCD/2100',
    billDate: '2026-11-10',
    items: [
      { name: 'Maybelline Fit Me 128', qty: 6, unit: 'pcs', rate: 370, amount: 2220 },
      { name: 'Elle18 Nail Pop', qty: 12, unit: 'pcs', rate: 50, amount: 600 },
    ],
  };

  it('reports increases as warnings and decreases as info', () => {
    const issues = checkRateChanges(baseBill, [earlier]);
    assert.deepEqual(issues.map((i) => [i.type, i.severity]), [
      ['rate_increase', 'warning'],
      ['rate_decrease', 'info'],
    ]);
    assert.match(issues[0].message, /₹370 to ₹395 \(\+6\.8%\)/);
  });

  it('compares against the most recent earlier rate', () => {
    const middle = { ...earlier, id: 'mid', billDate: '2026-11-20', items: [{ name: 'Maybelline Fit Me 128', unit: 'pcs', rate: 395 }] };
    const issues = checkRateChanges({ ...baseBill, items: [baseBill.items[0]] }, [earlier, middle]);
    assert.deepEqual(issues, []);
  });

  it('ignores later bills, tiny changes and different units', () => {
    const later = { ...earlier, billDate: '2026-12-10' };
    assert.deepEqual(checkRateChanges(baseBill, [later]), []);
    const tiny = { ...earlier, items: [{ name: 'Maybelline Fit Me 128', unit: 'pcs', rate: 394 }] };
    assert.deepEqual(checkRateChanges(baseBill, [tiny]), []);
    const dozen = { ...earlier, items: [{ name: 'Elle18 Nail Pop', unit: 'dz', rate: 500 }] };
    assert.deepEqual(checkRateChanges(baseBill, [dozen]), []);
  });
});

describe('runChecks', () => {
  it('orders issues from most to least serious', () => {
    const existing = [
      { ...baseBill, id: 'old', billNumber: 'GCD/2001', billDate: '2026-11-01', items: [{ name: 'Elle18 Nail Pop', unit: 'pcs', rate: 50 }] },
    ];
    const issues = runChecks({ ...baseBill, total: 1700 }, existing);
    assert.deepEqual(issues.map((i) => i.severity), ['danger', 'info']);
  });

  it('works with no existing bills', () => {
    assert.deepEqual(runChecks(baseBill), []);
  });
});

describe('MRP-based bills (GST already inside the item amounts)', () => {
  // Sample Cosmetics Wholesale, bill SC-004517: items 5026.35, round off -0.35, total 5026, GST 766.76 included.
  const marg = {
    items: [
      { name: 'FYC Korean Glass Bleach', qty: 2, rate: 274.45, amount: 548.9, mrp: 499, discountPct: 45 },
      { name: 'FYC Hydra Boost Bleach', qty: 2, rate: 274.45, amount: 548.9, mrp: 499, discountPct: 45 },
      { name: 'FYC R Glow Pop Boba Cream', qty: 2, rate: 659.4, amount: 1318.8, mrp: 1099, discountPct: 40 },
      { name: 'FYC Red Wine Kit Small', qty: 1, rate: 962.5, amount: 962.5, mrp: 1750, discountPct: 45 },
      { name: 'FYC Wedding Glow Pouch Kit', qty: 1, rate: 1647.3, amount: 1647.25, mrp: 2995, discountPct: 45 },
    ],
    subtotal: 5026.35,
    discount: 0,
    tax: 766.76,
    roundOff: -0.35,
    total: 5026,
  };

  it('adds up when GST is marked as included', () => {
    assert.deepEqual(checkArithmetic({ ...marg, taxIncluded: true }), []);
  });

  it('would wrongly flag the total if GST were added on top', () => {
    assert.deepEqual(checkArithmetic(marg).map((issue) => issue.type), ['total_mismatch']);
  });
});
