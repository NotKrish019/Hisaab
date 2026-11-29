import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchKnownSupplier } from '../../public/js/supplierMatch.js';

const suppliers = [
  { key: 'glamour', name: 'Glamour', gstin: '06AAMFM1234B1ZS', phone: '919800011122' },
  { key: 'prakash agencies', name: 'Prakash Agencies', phone: '919812100000' },
];

describe('tying a scanned bill to known suppliers', () => {
  it('uses the shop’s own name for a supplier recognised by GSTIN', () => {
    const bill = matchKnownSupplier({ supplierName: 'GLAMOUR COSMETICS DISTRIBUTORS PVT LTD', supplierGstin: '06aamfm1234b1zs', notes: '' }, suppliers);
    assert.equal(bill.supplierName, 'Glamour');
    assert.match(bill.notes, /matched by GSTIN/);
  });

  it('drops a phone already saved for a different supplier (the shop’s own number)', () => {
    const bill = matchKnownSupplier({ supplierName: 'Kapoor Agencies', supplierPhone: '+91 98000 11122', notes: '' }, suppliers);
    assert.equal(bill.supplierPhone, '');
    assert.match(bill.notes, /probably your own number/);
  });

  it('keeps the supplier’s own saved number, and new numbers', () => {
    assert.equal(matchKnownSupplier({ supplierName: 'Prakash Agencies', supplierPhone: '9812100000' }, suppliers).supplierPhone, '9812100000');
    assert.equal(matchKnownSupplier({ supplierName: 'New Supplier', supplierPhone: '9876543210' }, suppliers).supplierPhone, '9876543210');
  });
});
