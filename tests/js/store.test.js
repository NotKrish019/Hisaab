import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { buildSampleData } from '../../public/js/sampleData.js';
import { runChecks } from '../../public/js/checks.js';
import { buildLedgers } from '../../public/js/ledger.js';
import {
  addBill, addPayment, clearData, deleteBill, deletePayment, findBill, getData, loadStore, onStoreChange, parseData,
  replaceData, updateBill,
} from '../../public/js/store.js';

/** Minimal in-memory localStorage for Node. */
function installFakeStorage({ failWrites = false } = {}) {
  const items = new Map();
  globalThis.localStorage = {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => {
      if (failWrites) throw new Error('QuotaExceededError');
      items.set(key, String(value));
    },
  };
  return items;
}

const validBill = { supplierName: 'Glamour Cosmetics', billDate: '2026-11-28', total: 1768, items: [] };

describe('store', () => {
  beforeEach(() => {
    installFakeStorage();
    loadStore();
  });

  it('saves, reloads and deletes bills and payments', () => {
    const bill = addBill(validBill);
    const payment = addPayment({ supplierName: 'Glamour Cosmetics', date: '2026-11-28', amount: 1000 });
    assert.ok(bill.ok && bill.persisted && payment.ok);

    loadStore();
    assert.equal(getData().bills.length, 1);
    assert.equal(getData().payments[0].amount, 1000);

    deleteBill(bill.record.id);
    deletePayment(payment.record.id);
    loadStore();
    assert.deepEqual(getData(), { bills: [], payments: [], suppliers: [] });
  });

  it('refuses invalid records', () => {
    const result = addBill({ supplierName: '', total: -1 });
    assert.equal(result.ok, false);
    assert.ok(result.errors.length > 0);
    assert.equal(addPayment({ amount: 'free' }).ok, false);
  });

  it('recovers from corrupted storage', () => {
    globalThis.localStorage.setItem('hisaab:data:v1', '{not json');
    loadStore();
    assert.deepEqual(getData(), { bills: [], payments: [], suppliers: [] });
  });

  it('keeps working in memory when storage is full', () => {
    installFakeStorage({ failWrites: true });
    const result = addBill(validBill);
    assert.equal(result.ok, true);
    assert.equal(result.persisted, false);
    assert.equal(getData().bills.length, 1);
  });

  it('replaces and clears all data', () => {
    replaceData({ bills: [validBill], payments: [] });
    assert.equal(getData().bills.length, 1);
    clearData();
    assert.equal(getData().bills.length, 0);
  });

  it('updates an existing saved bill while preserving id and createdAt', () => {
    const events = [];
    onStoreChange((evt) => events.push(evt));
    const added = addBill(validBill);
    assert.ok(added.ok);
    const id = added.record.id;
    const found = findBill(id);
    assert.equal(found?.total, 1768);

    const updated = updateBill(id, { ...validBill, billNumber: 'INV-99', total: 2100 });
    assert.equal(updated.ok, true);
    assert.equal(updated.record.id, id);
    assert.equal(updated.record.createdAt, added.record.createdAt);
    assert.equal(updated.record.total, 2100);
    assert.equal(findBill(id)?.billNumber, 'INV-99');
    assert.equal(events.at(-1)?.type, 'put');
    assert.equal(events.at(-1)?.collection, 'bills');

    assert.equal(updateBill('missing-id', validBill).ok, false);
    assert.equal(updateBill(id, { supplierName: '', total: -5 }).ok, false);
    onStoreChange(null);
  });

  it('memoizes buildLedgers on unchanged inputs and recomputes after mutations', () => {
    addBill(validBill);
    const { bills, payments, suppliers } = getData();
    const first = buildLedgers(bills, payments, suppliers);
    const second = buildLedgers(bills, payments, suppliers);
    assert.equal(first, second);

    addPayment({ supplierName: 'Glamour Cosmetics', date: '2026-11-28', amount: 500 });
    const after = getData();
    const third = buildLedgers(after.bills, after.payments, after.suppliers);
    assert.notEqual(first, third);
    assert.equal(third[0].balanceDue, 1268);
  });
});

describe('parseData', () => {
  it('drops invalid records from a backup file and keeps ids', () => {
    const data = parseData({
      bills: [{ ...validBill, id: 'keep-me' }, { supplierName: '<script>', total: 0 }, null],
      payments: 'not an array',
    });
    assert.equal(data.bills.length, 1);
    assert.equal(data.bills[0].id, 'keep-me');
    assert.deepEqual(data.payments, []);
  });

  it('handles a non-object', () => {
    assert.deepEqual(parseData('garbage'), { bills: [], payments: [], suppliers: [] });
  });
});

describe('sample data', () => {
  const data = parseData(buildSampleData('2026-11-28'));

  it('is fully valid', () => {
    const raw = buildSampleData('2026-11-28');
    assert.equal(data.bills.length, raw.bills.length);
    assert.equal(data.payments.length, raw.payments.length);
  });

  it('demonstrates the dad’s weekly scenario (5,691 + 2,479 + 1,768)', () => {
    const glamour = buildLedgers(data.bills, data.payments).find((l) => l.name.startsWith('Glamour'));
    assert.equal(glamour.balanceDue, 5691 + 2479 + 1768 - 451);
  });

  it('contains an overcharge and a rate increase for the demo', () => {
    const issueTypes = data.bills.flatMap((bill) => runChecks(bill, data.bills)).map((issue) => issue.type);
    assert.ok(issueTypes.includes('line_mismatch'));
    assert.ok(issueTypes.includes('rate_increase'));
    assert.ok(!issueTypes.includes('duplicate'));
  });
});
