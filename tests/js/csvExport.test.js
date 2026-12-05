import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { billsCsv, csvCell, itemsCsv, paymentsCsv } from '../../public/js/csvExport.js';

const bills = [
  {
    billDate: '2026-11-20', supplierName: 'Ravi, Traders', supplierGstin: '', billNumber: 'R-2', subtotal: 470, discount: 0, tax: 0, roundOff: 0, total: 470,
    items: [{ name: 'Soap "100g"', qty: 2, unit: '', rate: 55, amount: 110 }],
  },
  { billDate: '2026-11-01', supplierName: 'Asha Stores', billNumber: 'A-1', total: 100, items: [] },
];

describe('csv export', () => {
  it('quotes commas, quotes and new lines', () => {
    assert.equal(csvCell('a,b'), '"a,b"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(csvCell('two\nlines'), '"two\nlines"');
    assert.equal(csvCell(null), '');
  });

  it('keeps formula-like text as text, but not negative numbers', () => {
    assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
    assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(csvCell(-12.5), '-12.5');
  });

  it('writes bills oldest first with a BOM for Excel', () => {
    const csv = billsCsv(bills);
    assert.ok(csv.startsWith('﻿Bill date,'));
    const lines = csv.trim().split('\r\n');
    assert.equal(lines.length, 3);
    assert.ok(lines[1].startsWith('2026-11-01,Asha Stores'));
    assert.ok(lines[2].includes('"Ravi, Traders"'));
  });

  it('writes one row per bill line', () => {
    const lines = itemsCsv(bills).trim().split('\r\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[1].includes('"Soap ""100g"""'));
  });

  it('writes payments', () => {
    const csv = paymentsCsv([{ date: '2026-11-21', supplierName: 'Asha Stores', amount: 100, mode: 'upi', note: '' }]);
    assert.ok(csv.includes('2026-11-21,Asha Stores,100,upi,'));
  });
});
