import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CATALOG } from '../../public/js/lang/catalog.js';
import { hasTranslation, translateText } from '../../public/js/translate.js';

const slots = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((name) => name !== 's').sort();

describe('phrase catalog', () => {
  it('gives every phrase a Hindi and a Hinglish version', () => {
    for (const row of CATALOG) {
      assert.equal(row.length, 3, `row for "${row[0]}" needs English, Hindi and Hinglish`);
      for (const text of row) assert.ok(text.trim(), `empty translation for "${row[0]}"`);
    }
  });

  it('lists each English phrase once', () => {
    const seen = new Set();
    for (const [english] of CATALOG) {
      assert.ok(!seen.has(english), `"${english}" is listed twice`);
      seen.add(english);
    }
  });

  it('keeps the same blanks ({amount}, {name}…) in every language', () => {
    for (const [english, hindi, hinglish] of CATALOG) {
      assert.deepEqual(slots(hindi), slots(english), `Hindi blanks differ for "${english}"`);
      assert.deepEqual(slots(hinglish), slots(english), `Hinglish blanks differ for "${english}"`);
    }
  });

  it('writes Hindi in Devanagari and Hinglish in Roman letters', () => {
    const latinOnly = /^[\u0020-\u024F\u2000-\u20CF\u2190-\u21FF\u2260₹✓—…’“”×−]*$/;
    for (const [english, hindi, hinglish] of CATALOG) {
      assert.ok(latinOnly.test(hinglish), `Hinglish for "${english}" has non-Roman letters: ${hinglish}`);
      const hasLetters = /[A-Za-z]{3,}/.test(english.replace(/\{\w+\}/g, '').replace(/\b(UPI|GST|GSTIN|CGST|SGST|IGST|MRP|NEFT|IMPS|CSV|QR|UTR|ID|PNG|JPEG|WhatsApp|Google|Gmail|Excel|Sheets|Marg|ERP|PREV|BAL|TOTAL|Old|balance|Closing|PhonePe|Paytm|JavaScript|Firebase|CA|DELETE|Pay)\b/g, ''));
      if (hasLetters) assert.match(hindi, /[\u0900-\u097F]/, `Hindi for "${english}" has no Devanagari: ${hindi}`);
    }
  });
});

describe('translateText', () => {
  it('leaves English mode alone', () => {
    assert.equal(translateText('Save bill', 'en'), 'Save bill');
  });

  it('translates exact phrases and keeps surrounding spaces', () => {
    assert.equal(translateText('Save payment', 'hi'), 'भुगतान सेव करें');
    assert.equal(translateText('Save payment', 'hn'), 'Payment save karein');
    assert.equal(translateText(' Check', 'hn'), ' Jaanchein');
  });

  it('fills patterns and keeps names and amounts', () => {
    assert.equal(translateText('Did ₹5,000 reach Balaji Traders?', 'hi'), 'क्या Balaji Traders को ₹5,000 पहुंच गए?');
    assert.equal(translateText('3 unpaid bills', 'hn'), '3 bill baaki');
    assert.equal(translateText('1 unpaid bill', 'hn'), '1 bill baaki');
  });

  it('translates the parts of a phrase joined with " · " and sentence by sentence', () => {
    assert.equal(translateText('Paid till 12 Dec 2026 · 2 unpaid bills', 'hn'), '12 Dec 2026 tak chukaaya · 2 bill baaki');
    assert.equal(translateText('2 bills cleared. ₹500 still due.', 'hn'), '2 bill chuk gaye. ₹500 abhi baaki.');
  });

  it('writes month names in Hindi for Hindi mode', () => {
    assert.equal(translateText('Paid till 12 Dec 2026', 'hi'), '12 दिस॰ 2026 तक चुकाया');
  });

  it('translates words inside a filled blank when they are phrases too', () => {
    assert.equal(translateText('Scanned · high confidence', 'hi'), 'स्कैन किया · भरोसा पूरा');
  });

  it('never changes text it does not know, like a supplier name', () => {
    assert.equal(translateText('Radha Raman Traders', 'hi'), 'Radha Raman Traders');
    assert.equal(hasTranslation('Radha Raman Traders'), false);
    assert.equal(hasTranslation('Bills · 4'), true);
  });
});
