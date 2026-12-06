import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  matchSupplier,
  normalizeText,
  parseAmount,
  parseDate,
  parseMode,
  phoneticKey,
  transliterate,
  understand,
} from '../../public/js/intent.js';

const suppliers = [
  { key: 'glamour cosmetics distributors', name: 'Glamour Cosmetics Distributors' },
  { key: 'shree balaji hosiery', name: 'Shree Balaji Hosiery' },
  { key: 'kanpur garment house', name: 'Kanpur Garment House' },
];
const today = '2026-11-29';
const ctx = { suppliers, today };

describe('transliterate / normalise', () => {
  it('turns Devanagari into Latin letters', () => {
    assert.equal(transliterate('दस हज़ार'), 'das hazaar');
    assert.equal(transliterate('पाँच'), 'paanch');
    assert.equal(transliterate('नकद'), 'nakad');
    assert.equal(transliterate('१०'), '10');
  });
  it('normalises currency and digit grouping', () => {
    assert.equal(normalizeText('Paid ₹12,500 to Balaji.'), 'paid rs 12500 to balaji');
  });
  it('makes sound-alike spellings match', () => {
    assert.equal(phoneticKey('hazaar'), phoneticKey('hajar'));
    assert.equal(phoneticKey('dhaai'), phoneticKey('dhai'));
  });
});

describe('parseAmount', () => {
  const cases = [
    ['Glamour ko das hazaar rupaye UPI se diye', 10000],
    ['Balaji ko 5000 nakad diye', 5000],
    ['Kanpur ko dhai hazaar diye', 2500],
    ['dedh hazaar cheque se', 1500],
    ['sava do hazaar', 2250],
    ['saadhe teen hazaar', 3500],
    ['paune do hazaar', 1750],
    ['Paid ₹ 12,500 to Shree Balaji Hosiery by cheque', 12500],
    ['paid twelve thousand five hundred rupees', 12500],
    ['two and a half thousand', 2500],
    ['10k diye', 10000],
    ['1.5 lakh', 150000],
    ['do lakh pachas hazaar', 250000],
    ['ग्लैमर को दस हज़ार रुपये दिए', 10000],
    ['bill 2236 ka 1768 rupaye diye', 1768],
    ['5 hazaar', 5000],
  ];
  for (const [text, expected] of cases) {
    it(`"${text}" -> ${expected}`, () => assert.equal(parseAmount(text), expected));
  }
  it('ignores English "do" and dates', () => {
    assert.equal(parseAmount('How much do I owe Kanpur Garment House'), null);
    assert.equal(parseAmount('5 tarikh ko diye'), null);
  });
});

describe('parseMode / parseDate', () => {
  it('reads payment modes in Hindi and English', () => {
    assert.equal(parseMode('UPI se diye'), 'upi');
    assert.equal(parseMode('PhonePe kiya'), 'upi');
    assert.equal(parseMode('nakad diye'), 'cash');
    assert.equal(parseMode('cash diya'), 'cash');
    assert.equal(parseMode('by cheque'), 'cheque');
    assert.equal(parseMode('NEFT kiya'), 'bank');
    assert.equal(parseMode('bas diye'), null);
  });
  it('reads relative and day-of-month dates', () => {
    assert.equal(parseDate('aaj diye', today), today);
    assert.equal(parseDate('kal diye', today), '2026-11-28');
    assert.equal(parseDate('parso diye', today), '2026-11-27');
    assert.equal(parseDate('5 tarikh ko diye', today), '2026-11-05');
    assert.equal(parseDate('30 tarikh ko', today), '2026-10-30'); // later than today -> last month
    assert.equal(parseDate('diye', today), null);
  });
});

describe('matchSupplier', () => {
  const cases = [
    ['Glamour ko das hazaar diye', 'glamour cosmetics distributors'],
    ['Glamour ko osmatikse ko das hazaar', 'glamour cosmetics distributors'],
    ['Balaji Hojri ko paanch hazaar', 'shree balaji hosiery'],
    ['Sri Balaji Hoziri', 'shree balaji hosiery'],
    ['How much do I owe Kanpur Garment House', 'kanpur garment house'],
    ['kampur wale ko diye', 'kanpur garment house'],
    ['ग्लैमर का कितना बाकी है', 'glamour cosmetics distributors'],
  ];
  for (const [text, key] of cases) {
    it(`"${text}" -> ${key}`, () => assert.equal(matchSupplier(text, suppliers).supplier?.key, key));
  }
  it('returns nothing when no supplier is mentioned', () => {
    assert.equal(matchSupplier('is hafte kitna dena hai', suppliers).supplier, null);
  });
  it('flags a tie instead of guessing', () => {
    const twins = [
      { key: 'a', name: 'Krishna Hosiery' },
      { key: 'b', name: 'Krishna Cosmetics' },
    ];
    const result = matchSupplier('Krishna ko 500 diye', twins);
    assert.equal(result.supplier, null);
    assert.equal(result.alternatives.length, 2);
  });
});

describe('understand', () => {
  it('records a Hinglish payment', () => {
    const result = understand('Glamour Cosmetics ko das hazaar rupaye UPI se diye.', ctx);
    assert.equal(result.intent, 'record_payment');
    assert.equal(result.supplier.key, 'glamour cosmetics distributors');
    assert.equal(result.amount, 10000);
    assert.equal(result.mode, 'upi');
    assert.equal(result.date, today);
    assert.equal(result.language, 'hi');
    assert.deepEqual(result.missing, []);
  });

  it('records yesterday’s cash payment and defaults the mode to cash', () => {
    const result = understand('Kanpur Garment House ko dhai hazaar rupaye kal diye.', ctx);
    assert.deepEqual([result.intent, result.amount, result.mode, result.date], ['record_payment', 2500, 'cash', '2026-11-28']);
  });

  it('records an English payment', () => {
    const result = understand('Paid ₹ 12,500 to Shree Balaji Hosiery by cheque.', ctx);
    assert.deepEqual([result.intent, result.supplier.key, result.amount, result.mode, result.language], [
      'record_payment', 'shree balaji hosiery', 12500, 'cheque', 'en',
    ]);
  });

  it('asks for the supplier when it is missing', () => {
    const result = understand('5000 UPI se diye', ctx);
    assert.equal(result.intent, 'record_payment');
    assert.deepEqual(result.missing, ['supplier']);
  });

  it('uses the supplier page the user is on', () => {
    const result = understand('3000 nakad diye', { ...ctx, currentSupplierKey: 'kanpur garment house' });
    assert.equal(result.supplier.key, 'kanpur garment house');
    const question = understand('kitna baaki hai?', { ...ctx, currentSupplierKey: 'kanpur garment house' });
    assert.equal(question.intent, 'supplier_due');
  });

  const questions = [
    ['Glamour ka kitna baaki hai?', 'supplier_due'],
    ['How much do I owe Kanpur Garment House?', 'supplier_due'],
    ['Is hafte kitna dena hai?', 'week_due'],
    ['Total kitna baaki hai sabka?', 'total_due'],
    ['Sabse zyada kiska baaki hai?', 'top_due'],
    ['Balaji ka kab tak ka paid hai?', 'paid_till'],
    ['Glamour ko last payment kab kiya?', 'last_payment'],
    ['इस हफ्ते कितना देना है', 'week_due'],
  ];
  for (const [text, intent] of questions) {
    it(`"${text}" -> ${intent}`, () => assert.equal(understand(text, ctx).intent, intent));
  }

  it('does not treat a question with a number as a payment', () => {
    assert.equal(understand('Kya maine Glamour ko 5000 diye?', ctx).intent, 'supplier_due');
  });

  it('gives up politely on unrelated speech', () => {
    assert.equal(understand('namaste bhaiya', ctx).intent, 'unknown');
    assert.equal(understand('', ctx).intent, 'unknown');
  });
});

describe('understand: whole words only', () => {
  it('does not read "due" inside another word as a question about dues', () => {
    assert.equal(understand('underdue', ctx).intent, 'unknown');
  });

  it('asking "how much" while naming an amount is a question, not a payment to make', () => {
    assert.notEqual(understand('I want to pay 2000 to Shree Balaji Hosiery how much', ctx).intent, 'make_payment');
  });

  it('keeps each kind of due question apart', () => {
    assert.equal(understand('Shree Balaji Hosiery ka kitna baaki hai', ctx).intent, 'supplier_due');
    assert.equal(understand('total kitna baaki hai', ctx).intent, 'total_due');
    assert.equal(understand('Shree Balaji Hosiery ko last payment kab diya', ctx).intent, 'last_payment');
  });
});
