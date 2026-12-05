import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { formatMobile, normalizeMobile, whatsappUrl } from '../../public/js/contacts.js';
import { findMobile, parseNewSupplier, understand } from '../../public/js/intent.js';
import { buildLedgers } from '../../public/js/ledger.js';
import {
  addBill, getData, loadStore, parseData, removeSupplierPhone, saveSupplier, supplierPhone,
} from '../../public/js/store.js';

function installFakeStorage() {
  const items = new Map();
  globalThis.localStorage = {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
  };
}

describe('mobile numbers', () => {
  it('normalises Indian mobiles to WhatsApp form', () => {
    for (const raw of ['9876543210', '+91 98765 43210', '098765-43210', '0091 9876543210', '(+91) 98765 43210']) {
      assert.equal(normalizeMobile(raw), '919876543210', raw);
    }
  });

  it('rejects landlines and junk', () => {
    for (const raw of ['0522 2345678', '12345', '', null, '5876543210', '98765432101']) {
      assert.equal(normalizeMobile(raw), null, String(raw));
    }
  });

  it('formats for display and builds direct chat links', () => {
    assert.equal(formatMobile('919876543210'), '+91 98765 43210');
    assert.equal(whatsappUrl('9876543210', 'Namaste ji'), 'https://wa.me/919876543210?text=Namaste%20ji');
    assert.equal(whatsappUrl('', 'Hi'), 'https://wa.me/?text=Hi');
  });

  it('finds a number inside a sentence', () => {
    assert.equal(findMobile('number hai 98765 43210 unka'), '919876543210');
    assert.equal(findMobile('10000 diye'), null);
  });
});

describe('new supplier by voice', () => {
  const cases = [
    ['एक नया supplier add करो राधा रमन traders के नाम से', 'Radha Raman Traders'],
    ['राधा रमन ट्रेडर्स नाम का नया सप्लायर बनाओ', 'Radha Raman Traders'],
    ['नया सप्लायर जोड़ो श्याम गारमेंट्स', 'Shyam Garments'],
    ['नई पार्टी बनाओ महेश होजरी के नाम से', 'Mahesh Hosiery'],
    ['Radha Raman Traders naam se naya party banao', 'Radha Raman Traders'],
    ['naya supplier Gupta Hosiery add karo', 'Gupta Hosiery'],
    ['add new supplier Radha Raman Traders, number 98765 43210', 'Radha Raman Traders'],
    ['Add a supplier called Mehta Cosmetics', 'Mehta Cosmetics'],
    ['Priye Darshan ke naam se Trader add karo.', 'Priye Darshan'],
    ['Priye Darshan Traders ke naam se Trader add karo.', 'Priye Darshan Traders'],
    ['Naya trader add karo Priye Darshan', 'Priye Darshan'],
    ['Add new trader Priye Darshan Traders', 'Priye Darshan Traders'],
    ['Priye Darshan ko trader add karo', 'Priye Darshan'],
    ['Priye Darshan ko add karo', 'Priye Darshan'],
    ['Add Priye Darshan to my khata', 'Priye Darshan'],
    ['Radha Raman Traders ko add karo', 'Radha Raman Traders'],
    ['नया ट्रेडर जोड़ो प्रिये दर्शन', 'Priye Darshan'],
  ];
  for (const [sentence, name] of cases) {
    it(`reads "${sentence}"`, () => assert.equal(parseNewSupplier(sentence)?.name, name));
  }

  it('picks up a spoken mobile number', () => {
    assert.equal(parseNewSupplier('नया सप्लायर जोड़ो गुप्ता कॉस्मेटिक्स नंबर 98765 43210').phone, '919876543210');
  });

  it('leaves payments, amounts, bills and questions alone', () => {
    assert.equal(parseNewSupplier('Glamour ko 10,000 UPI se diye'), null);
    assert.equal(parseNewSupplier('Balaji ka kitna baaki hai?'), null);
    assert.equal(parseNewSupplier('new bill add karo'), null);
    assert.equal(parseNewSupplier('5000 add karo'), null);
    assert.equal(parseNewSupplier('Glamour ko 5000 add karo'), null);
  });

  it('becomes an add_supplier intent and spots one already in the khata', () => {
    const suppliers = [{ key: 'glamour cosmetics', name: 'Glamour Cosmetics' }];
    const fresh = understand('naya supplier add karo Radha Raman Traders ke naam se', { suppliers, today: '2026-11-29' });
    assert.equal(fresh.intent, 'add_supplier');
    assert.equal(fresh.newSupplier.name, 'Radha Raman Traders');
    assert.equal(fresh.existing, null);
    assert.equal(fresh.language, 'hi');
    const dupe = understand('add new supplier Glamour Cosmetics', { suppliers, today: '2026-11-29' });
    assert.equal(dupe.existing?.key, 'glamour cosmetics');
  });

  it('asks for the name when none was heard', () => {
    assert.deepEqual(understand('new supplier add karo', { suppliers: [], today: '2026-11-29' }).missing, ['name']);
  });
});

describe('saved suppliers', () => {
  beforeEach(() => {
    installFakeStorage();
    loadStore();
  });

  it('adds a supplier with no bills to the khata', () => {
    const result = saveSupplier({ name: 'Radha Raman Traders', phone: '98765 43210' });
    assert.ok(result.ok && result.created);
    const [ledger] = buildLedgers([], [], getData().suppliers);
    assert.equal(ledger.name, 'Radha Raman Traders');
    assert.equal(ledger.phone, '919876543210');
    assert.equal(ledger.balanceDue, 0);
  });

  it('links the number to bills under the same name and never wipes it', () => {
    addBill({ supplierName: 'M/s. Radha Raman Traders', billDate: '2026-11-28', total: 1768, items: [] });
    saveSupplier({ name: 'radha raman traders', phone: '9876543210' });
    assert.ok(saveSupplier({ name: 'Radha Raman Traders' }).ok);
    assert.equal(supplierPhone('M/s. Radha Raman Traders'), '919876543210');
    const ledgers = buildLedgers(getData().bills, getData().payments, getData().suppliers);
    assert.equal(ledgers.length, 1);
    assert.equal(ledgers[0].balanceDue, 1768);
    assert.equal(ledgers[0].name, 'M/s. Radha Raman Traders');
  });

  it('rejects a bad number and can forget a good one', () => {
    assert.equal(saveSupplier({ name: 'X Traders', phone: '12345' }).ok, false);
    assert.equal(saveSupplier({ name: '', phone: '9876543210' }).ok, false);
    saveSupplier({ name: 'X Traders', phone: '9876543210' });
    removeSupplierPhone('x traders');
    assert.equal(supplierPhone('X Traders'), '');
  });

  it('cleans suppliers from an untrusted backup', () => {
    const data = parseData({ suppliers: [{ name: 'A' }, { name: 'a' }, { name: '' }, { name: 'B', phone: 'bad' }, 'junk'] });
    assert.deepEqual(data.suppliers.map((s) => [s.name, s.phone]), [['A', ''], ['B', '']]);
  });
});
