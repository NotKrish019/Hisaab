import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { answer, paymentSummary, previewPayment } from '../../public/js/assistant.js';
import { understand } from '../../public/js/intent.js';
import { buildLedgers } from '../../public/js/ledger.js';
import { buildSampleData } from '../../public/js/sampleData.js';

const today = '2026-11-28';
const data = buildSampleData(today);
const ledgers = buildLedgers(data.bills, data.payments);
const suppliers = ledgers.map(({ key, name }) => ({ key, name }));
const ask = (text) => answer(understand(text, { suppliers, today }), ledgers);

describe('answer', () => {
  it('answers a supplier’s dues in Hinglish', () => {
    assert.match(ask('Glamour ka kitna baaki hai?'), /^Glamour Cosmetics Distributors ka ₹9,487 baaki hai, 3 bill ka\. 13 Nov tak ka hisaab saaf hai\.$/);
  });
  it('answers in English when asked in English', () => {
    assert.match(ask('How much do I owe Kanpur Garment House?'), /^You owe Kanpur Garment House ₹3,250 across 1 bill\.$/);
  });
  it('totals all dues with the biggest first', () => {
    assert.match(ask('Is hafte kitna dena hai?'), /^Kul ₹17,206 dena hai, 3 supplier ko: Glamour Cosmetics Distributors ₹9,487/);
  });
  it('names the biggest due', () => {
    assert.match(ask('Sabse zyada kiska baaki hai?'), /Glamour Cosmetics Distributors.*₹9,487/);
  });
  it('tells paid-till and last payment', () => {
    assert.match(ask('Balaji ka kab tak ka paid hai?'), /15 Nov tak/);
    assert.match(ask('Glamour ko last payment kab kiya?'), /₹3,000, 16 Nov/);
  });
  it('helps when it does not understand', () => {
    assert.match(ask('namaste'), /Samajh nahi aaya|didn’t get/);
  });
});

describe('payment preview', () => {
  it('shows what the account looks like after paying', () => {
    const preview = previewPayment(data, 'Glamour Cosmetics Distributors', 10000, today);
    assert.equal(preview.before.balanceDue, 9487);
    assert.equal(preview.after.balanceDue, 0);
    assert.equal(preview.after.advance, 513);
    const text = paymentSummary({ supplierName: 'Glamour Cosmetics Distributors', amount: 10000, mode: 'upi', date: today }, preview, 'hn');
    assert.equal(text, 'Glamour Cosmetics Distributors ko ₹10,000 UPI se, 28 Nov. Saare bill clear, ₹513 advance mein.');
  });
  it('writes the same summary in Devanagari for Hindi mode', () => {
    const preview = previewPayment(data, 'Glamour Cosmetics Distributors', 10000, today);
    const text = paymentSummary({ supplierName: 'Glamour', amount: 10000, mode: 'cash', date: today }, preview, 'hi');
    assert.equal(text, 'Glamour को ₹10,000 नकद से, 28 Nov। सारे बिल चुक गए, ₹513 एडवांस में।');
  });
  it('describes a part payment in English', () => {
    const preview = previewPayment(data, 'Glamour Cosmetics Distributors', 6000, today);
    const text = paymentSummary({ supplierName: 'Glamour', amount: 6000, mode: 'cash', date: today }, preview, 'en');
    assert.match(text, /^₹6,000 to Glamour by cash, 28 Nov\. ₹3,487 will still be due \(paid till 26 Nov\)\.$/);
  });
});

describe('supplier message', () => {
  it('writes the WhatsApp note in Hinglish or English', async () => {
    const { paymentMessage } = await import('../../public/js/views/components.js');
    const payment = { supplierName: 'Glamour Cosmetics', amount: 10000, mode: 'upi', date: '2026-11-29' };
    assert.equal(paymentMessage(payment, 'hi'), 'Namaste Glamour Cosmetics ji, 29 Nov ko ₹10,000 UPI se aapke account mein bheje hain. Kripya hisaab mein jama kar lijiye.');
    assert.equal(paymentMessage(payment, 'en'), 'Hello Glamour Cosmetics, I have paid ₹10,000 by UPI to your account on 29 Nov. Please update your ledger. Thank you.');
    assert.match(paymentMessage({ ...payment, reference: '433512345678' }, 'hi'), /\(UPI Ref: 433512345678\)/);
    assert.match(paymentMessage({ ...payment, mode: 'cash' }, 'hi'), /₹10,000 nakad diye hain\./);
  });
});
