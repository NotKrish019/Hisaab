import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  cellNumber, cleanLayoutColumns, describeChanges, headerKey, learnFormat, learnLayout, profilesForScan,
} from '../../public/js/layoutLearning.js';
import { findSupplier, forgetSupplierLayout, getData, loadStore, onStoreChange, saveSupplier } from '../../public/js/store.js';

// The layout the server reported for a bill whose net rate is printed as "N.R." (a header
// it does not know), so it took the MRP column "Rate" as the rate.
const scanned = {
  headers: ['Item', 'Qty', 'Rate', 'N.R.', 'Amount'],
  kinds: ['name', 'qty', 'rate', 'ignore', 'amount'],
  lines: [
    ['Soap 100g', '2', '100.00', '55.00', '110.00'],
    ['Shampoo 200ml', '3', '200.00', '120.00', '360.00'],
  ],
};
// What the shopkeeper saved after fixing the rates.
const corrected = [
  { name: 'Soap 100g', qty: 2, rate: 55, amount: 110 },
  { name: 'Shampoo 200ml', qty: 3, rate: 120, amount: 360 },
];

describe('learning a supplier’s bill layout from corrections', () => {
  it('learns that "N.R." is the net rate', () => {
    const learned = learnLayout(scanned, corrected);
    assert.deepEqual(learned.columns, { 'n r': 'net_rate' });
    assert.equal(describeChanges(learned.changes), '“N.R.” is the net rate (what you pay)');
  });

  it('learns nothing when the scan was already right', () => {
    const right = { ...scanned, kinds: ['name', 'qty', 'mrp', 'rate', 'amount'] };
    assert.equal(learnLayout(right, corrected), null);
  });

  it('learns nothing from one line, or when lines were added or removed', () => {
    assert.equal(learnLayout({ ...scanned, lines: scanned.lines.slice(0, 1) }, corrected.slice(0, 1)), null);
    assert.equal(learnLayout(scanned, corrected.slice(0, 1)), null);
  });

  it('does not guess when a column fits two fields equally (every qty is 1, so rate = amount)', () => {
    const layout = {
      headers: ['Item', 'Qty', 'Price'],
      kinds: ['name', 'qty', 'ignore'],
      lines: [['A', '1', '50'], ['B', '1', '70']],
    };
    assert.equal(learnLayout(layout, [{ qty: 1, rate: 50, amount: 50 }, { qty: 1, rate: 70, amount: 70 }]), null);
  });

  it('marks a column the parser misread as the amount as not used', () => {
    const layout = {
      headers: ['Item', 'Qty', 'Rate', 'Value', 'Rs.'],
      kinds: ['name', 'qty', 'rate', 'amount', 'ignore'],
      lines: [['A', '2', '50', '7', '100'], ['B', '3', '20', '9', '60']],
    };
    const learned = learnLayout(layout, [{ qty: 2, rate: 50, amount: 100 }, { qty: 3, rate: 20, amount: 60 }]);
    assert.deepEqual(learned.columns, { rs: 'amount', value: 'ignore' });
  });

  it('reads numbers out of cells', () => {
    assert.equal(cellNumber('1,647.30'), 1647.3);
    assert.equal(cellNumber('Rs. 55'), 55);
    assert.equal(cellNumber('—'), null);
  });

  it('uses the same header key as the server ("N.R." → "n r")', () => {
    assert.equal(headerKey('N.R.'), 'n r');
    assert.equal(headerKey('Disc %'), 'disc %');
    assert.equal(headerKey('  Rate (Rs) '), 'rate rs');
  });

  it('only keeps valid header → kind pairs from storage', () => {
    assert.deepEqual(cleanLayoutColumns({ 'n r': 'net_rate', '<b>': 'rate', qty: 'drop', amt: 3 }), { 'n r': 'net_rate' });
    assert.deepEqual(cleanLayoutColumns(['n r']), {});
  });
});

describe('learned layouts are kept with the supplier', () => {
  beforeEach(() => {
    const items = new Map();
    globalThis.localStorage = {
      getItem: (key) => (items.has(key) ? items.get(key) : null),
      setItem: (key, value) => items.set(key, String(value)),
      removeItem: (key) => items.delete(key),
    };
    onStoreChange(null);
    loadStore();
  });

  it('saves, merges, sends with scans and can be forgotten', () => {
    saveSupplier({ name: 'Ravi Traders', phone: '9876501234', gstin: '07AAKFR4821C1ZE', layout: { columns: { 'n r': 'net_rate' } } });
    saveSupplier({ name: 'Ravi Traders', layout: { columns: { 'rs': 'amount' } } });
    const ravi = findSupplier('Ravi Traders');
    assert.deepEqual(ravi.layout.columns, { 'n r': 'net_rate', rs: 'amount' });
    assert.equal(ravi.phone, '919876501234'); // nothing else was wiped
    assert.deepEqual(profilesForScan(getData().suppliers), [
      { name: 'Ravi Traders', gstin: '07AAKFR4821C1ZE', columns: { 'n r': 'net_rate', rs: 'amount' } },
    ]);

    const changes = [];
    onStoreChange((change) => changes.push(change));
    assert.ok(forgetSupplierLayout(ravi.key));
    assert.equal(findSupplier('Ravi Traders').layout, undefined);
    assert.equal(changes[0].record.layout, undefined); // synced to the cloud too
    assert.deepEqual(profilesForScan(getData().suppliers), []);
  });
});

describe('saving a new supplier’s bill format from their first bill', () => {
  // A Marg-style table as the server read it: MRP, a GST-exclusive "Rate", NtRate, Dis1.
  const layout = {
    headers: ['SNO.', 'Product', 'Qty', 'MRP', 'Rate', 'NtRate', 'Dis1', 'GST', 'Amount'],
    kinds: ['ignore', 'name', 'qty', 'mrp', 'ignore', 'rate', 'disc_pct', 'ignore', 'amount'],
    lines: [
      ['1.', 'Lipstick 02', '8', '329', '105.93', '125.00', '0.00', '18.0', '1000.00'],
      ['2.', 'Kajal', '4', '199', '84.75', '100.00', '0.00', '18.0', '400.00'],
    ],
  };
  const saved = [
    { name: 'Lipstick 02', qty: 8, rate: 125, mrp: 329, amount: 1000 },
    { name: 'Kajal', qty: 4, rate: 100, mrp: 199, amount: 400 },
  ];

  it('saves every header, with the value columns confirmed by the saved numbers', () => {
    const format = learnFormat(layout, saved);
    assert.deepEqual(format.columns, {
      sno: 'ignore', product: 'name', qty: 'qty', mrp: 'mrp', rate: 'ignore', ntrate: 'net_rate', dis1: 'disc_pct', gst: 'ignore', amount: 'amount',
    });
    assert.equal(format.confirmed, 4); // qty, MRP, NtRate and Amount match the saved items
    assert.equal(format.total, 9);
  });

  it('on a one-line bill, a coincidence (serial no. 1 = qty 1) cannot change a column', () => {
    const one = {
      headers: ['S.N.', 'Description', 'Qty.', 'Price', 'Amount'],
      kinds: ['ignore', 'name', 'qty', 'rate', 'amount'],
      lines: [['1.', 'Hair straightener', '1.00Pcs.', '1,073.00', '1,073.00']],
    };
    const format = learnFormat(one, [{ name: 'Hair straightener', qty: 1, rate: 1073, amount: 1073 }]);
    assert.equal(format.columns['s n'], 'ignore');
    assert.equal(format.columns.qty, 'qty');
  });

  it('saves nothing when no column could be confirmed', () => {
    assert.equal(learnFormat(layout, [{ qty: 99, rate: 1, amount: 2 }, { qty: 98, rate: 1, amount: 2 }]), null);
    assert.equal(learnFormat({ headers: [] }, []), null);
  });
});
