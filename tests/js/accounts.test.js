import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  addBill, addPayment, clearData, deleteBill, forgetAccount, getData, loadStore, mergeData, onStoreChange,
  replaceData, saveSupplier, setCollection, takeUnclaimedData, useAccount,
} from '../../public/js/store.js';

function installFakeStorage() {
  const items = new Map();
  globalThis.localStorage = {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
  };
  return items;
}

const bill = { supplierName: 'Sample Cosmetics Wholesale', billDate: '2026-10-14', total: 5026, items: [] };

describe('accounts and cloud sync hooks', () => {
  let items;
  beforeEach(() => {
    items = installFakeStorage();
    onStoreChange(null);
    forgetAccount();
    loadStore();
  });

  it('reports every change so it can be saved to Firestore', () => {
    const changes = [];
    onStoreChange((change) => changes.push(change));
    const { record } = addBill(bill);
    addPayment({ supplierName: 'Sample Cosmetics Wholesale', amount: 2000, date: '2026-11-29', mode: 'cash' });
    saveSupplier({ name: 'Sample Cosmetics Wholesale', phone: '9876501234' });
    deleteBill(record.id);
    replaceData({ bills: [bill] });
    assert.deepEqual(changes.map((c) => `${c.type}:${c.collection ?? ''}`), [
      'put:bills', 'put:payments', 'put:suppliers', 'delete:bills', 'replace:',
    ]);
    assert.equal(changes[0].record.id, record.id);
    assert.equal(changes[3].id, record.id);
  });

  it('a failing sync never stops a bill being saved on the phone', () => {
    onStoreChange(() => {
      throw new Error('offline');
    });
    assert.equal(addBill(bill).ok, true);
    assert.equal(getData().bills.length, 1);
  });

  it('keeps each account’s khata separate on a shared phone', () => {
    useAccount('dad');
    addBill(bill);
    useAccount('son');
    assert.equal(getData().bills.length, 0);
    useAccount('dad');
    assert.equal(getData().bills.length, 1);
    forgetAccount();
    assert.equal(items.has('hisaab:data:v1:dad'), false);
  });

  it('the first account to sign in claims the bills already on the phone, once', () => {
    addBill(bill); // entered before sign-in existed
    useAccount('dad');
    const unclaimed = takeUnclaimedData();
    assert.equal(unclaimed.bills.length, 1);
    mergeData(unclaimed);
    assert.equal(getData().bills.length, 1);
    assert.equal(takeUnclaimedData(), null);
  });

  it('merging claimed data never duplicates a record', () => {
    useAccount('dad');
    const { record } = addBill(bill);
    mergeData({ bills: [record], payments: [], suppliers: [{ name: 'Sample Cosmetics Wholesale' }] });
    assert.equal(getData().bills.length, 1);
    assert.equal(getData().suppliers.length, 1);
  });

  it('data from the cloud is validated, sorted and only counted as a change when it differs', () => {
    useAccount('dad');
    const cloud = [
      { ...bill, id: 'b2', createdAt: '2026-11-02T00:00:00Z' },
      { ...bill, id: 'b1', createdAt: '2026-11-01T00:00:00Z' },
      { supplierName: '', total: -5, id: 'junk' }, // tampered or broken: dropped
    ];
    assert.equal(setCollection('bills', cloud), true);
    assert.deepEqual(getData().bills.map((b) => b.id), ['b1', 'b2']);
    assert.equal(setCollection('bills', cloud), false);
    assert.equal(setCollection('secrets', []), false);
  });

  it('clearing the khata is reported as replacing everything with nothing', () => {
    const changes = [];
    onStoreChange((change) => changes.push(change));
    clearData();
    assert.deepEqual(changes, [{ type: 'replace', data: { bills: [], payments: [], suppliers: [] } }]);
  });
});
