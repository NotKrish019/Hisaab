import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { draftFrom, sameMeaning, supplierHint, supplierSavedText } from '../../public/js/views/voiceCards.js';

describe('voice confirmation cards', () => {
  it('turns an understood payment into an editable draft', () => {
    const draft = draftFrom({ supplier: { name: 'Glamour Traders' }, amount: 10000, mode: 'upi', date: '2026-12-01' });
    assert.deepEqual(draft, { supplierKey: 'glamour traders', amount: 10000, mode: 'upi', date: '2026-12-01' });
    assert.equal(draftFrom({ amount: 500 }).supplierKey, '');
  });

  it('treats two readings as the same only when the payment would be the same', () => {
    const base = { intent: 'record_payment', supplier: { key: 'a' }, amount: 500, mode: 'cash', date: '2026-12-01' };
    assert.equal(sameMeaning(base, { ...base }), true);
    assert.equal(sameMeaning(base, { ...base, amount: 5000 }), false);
    assert.equal(sameMeaning(base, { ...base, mode: 'upi' }), false);
    assert.equal(sameMeaning(base, { ...base, date: '2026-12-02' }), false);
    // Mode and date do not matter for a question.
    const question = { intent: 'balance', supplier: { key: 'a' } };
    assert.equal(sameMeaning(question, { ...question, mode: 'upi' }), true);
  });

  it('explains what the new-supplier card needs, most urgent first', () => {
    assert.match(supplierHint({ badNumber: true, similarName: 'Balaji', hasPhone: false }, false), /10-digit/);
    assert.match(supplierHint({ badNumber: false, similarName: 'Balaji', hasPhone: true }, false), /Is this Balaji\?/);
    assert.match(supplierHint({ badNumber: false, hasPhone: true }, false), /opens this supplier’s chat/);
    assert.match(supplierHint({ badNumber: false, hasPhone: false }, false), /Add a number/);
    assert.match(supplierHint({ badNumber: true }, true), /10 digit/);
  });

  it('suggests the next sentence after a supplier is added', () => {
    const text = supplierSavedText({ name: 'Radha Raman Traders', phone: '9876543210' }, false);
    assert.match(text, /^Radha Raman Traders \(\+91 98765 43210\) is in the khata/);
    assert.match(text, /"Paid 5000 to Radha"/);
    assert.match(supplierSavedText({ name: 'Balaji' }, true), /"Balaji ko 5000 diye"/);
  });
});
