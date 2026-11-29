import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyItemMemory, closestKnown, knownItems } from '../../public/js/itemMemory.js';

const saved = [
  {
    supplierName: 'Shree Balaji Hosiery',
    items: [{ name: 'Sports Bra 34B' }, { name: 'Rupa Frontline Vest 80cm' }, { name: 'Rupa Frontline Vest 85cm' }],
  },
  { supplierName: 'Glamour Cosmetics', items: [{ name: 'Elle18 Color Pops Lipstick' }, { name: 'Lakme Eyeconic Kajal' }] },
];

describe('item memory', () => {
  it('lists the supplier’s own items first', () => {
    assert.deepEqual(knownItems(saved, 'shree balaji hosiery').slice(0, 1), ['Sports Bra 34B']);
    assert.equal(knownItems(saved, 'Someone New').length, 5);
  });

  it('fixes OCR look-alike slips', () => {
    assert.equal(closestKnown('Sports Bra 348', knownItems(saved, 'Shree Balaji Hosiery')), 'Sports Bra 34B');
    assert.equal(closestKnown('Rupa Frontline Vest S0cm', knownItems(saved, 'Shree Balaji Hosiery')), 'Rupa Frontline Vest 80cm');
    assert.equal(closestKnown('Ellel8 Color Pops Lipstick', knownItems(saved, 'Glamour Cosmetics')), 'Elle18 Color Pops Lipstick');
  });

  it('never swaps a genuinely different size', () => {
    const catalogue = knownItems(saved, 'Shree Balaji Hosiery');
    assert.equal(closestKnown('Rupa Frontline Vest 90cm', catalogue), null);
    assert.equal(closestKnown('Rupa Frontline Vest 85cm', catalogue), null); // already exact
  });

  it('leaves new products alone', () => {
    assert.equal(closestKnown('Ladies Nighty Printed', knownItems(saved, 'Shree Balaji Hosiery')), null);
    assert.equal(closestKnown('abc', ['abcd']), null);
  });

  it('corrects a whole scanned bill and reports the changes', () => {
    const scanned = { supplierName: 'Shree Balaji Hosiery', items: [{ name: 'Sports Bra 348', qty: 6 }, { name: 'New Item' }] };
    const { bill, corrections } = applyItemMemory(scanned, saved);
    assert.equal(bill.items[0].name, 'Sports Bra 34B');
    assert.equal(bill.items[0].qty, 6);
    assert.deepEqual(corrections, [{ from: 'Sports Bra 348', to: 'Sports Bra 34B' }]);
  });
});
