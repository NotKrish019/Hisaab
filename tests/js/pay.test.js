import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { normalizeUpiId, parseUpiQr, upiPayUrl } from '../../public/js/contacts.js';
import { parseUpiApp, understand } from '../../public/js/intent.js';
import { allocatePayment, amountToClear, buildLedgers } from '../../public/js/ledger.js';
import {
  addBill, addPayment, clearPendingUpi, findSupplier, getData, getPendingUpi, loadStore, saveSupplier, setPendingUpi,
} from '../../public/js/store.js';

function installFakeStorage() {
  const items = new Map();
  globalThis.localStorage = {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
  };
}

const bills = [
  { id: 'a', supplierName: 'Radha Raman Traders', billDate: '2026-11-20', total: 1768, items: [] },
  { id: 'b', supplierName: 'Radha Raman Traders', billDate: '2026-11-24', total: 2479, items: [] },
  { id: 'c', supplierName: 'Radha Raman Traders', billDate: '2026-11-27', total: 5691, items: [] },
];
const ledgerWith = (payments = []) => buildLedgers(bills, payments)[0];

describe('how a payment settles the bills (oldest first)', () => {
  it('clears the oldest bill, part-pays the next, leaves the rest', () => {
    const plan = allocatePayment(ledgerWith(), 2000);
    assert.deepEqual(plan.rows.map((row) => [row.bill.id, row.result, row.applied, row.dueAfter]), [
      ['a', 'cleared', 1768, 0],
      ['b', 'partial', 232, 2247],
      ['c', 'untouched', 0, 5691],
    ]);
    assert.equal(plan.clearedCount, 1);
    assert.equal(plan.dueAfter, 7938);
    assert.equal(plan.advance, 0);
  });

  it('an amount below the oldest bill only part-pays it', () => {
    const [first] = allocatePayment(ledgerWith(), 1000).rows;
    assert.equal(first.result, 'partial');
    assert.equal(first.dueAfter, 768);
  });

  it('starts from what is still due after earlier payments', () => {
    const ledger = ledgerWith([{ supplierName: 'Radha Raman Traders', amount: 2000, date: '2026-11-25' }]);
    const plan = allocatePayment(ledger, 2247);
    assert.deepEqual(plan.rows.map((row) => row.result), ['cleared', 'untouched']);
    assert.equal(plan.rows[0].dueBefore, 2247);
  });

  it('keeps anything beyond the last bill as advance, to the paisa', () => {
    const plan = allocatePayment(ledgerWith(), 10000.5);
    assert.equal(plan.dueAfter, 0);
    assert.equal(plan.advance, 62.5);
  });

  it('"pay up to this bill" adds the dues up to it', () => {
    assert.equal(amountToClear(ledgerWith(), 'a'), 1768);
    assert.equal(amountToClear(ledgerWith(), 'b'), 4247);
    assert.equal(amountToClear(ledgerWith(), 'c'), 9938);
  });
});

describe('UPI links', () => {
  it('validates UPI IDs', () => {
    assert.equal(normalizeUpiId(' RadhaRaman@OkAxis '), 'radharaman@okaxis');
    assert.equal(normalizeUpiId('9876543210@ybl'), '9876543210@ybl');
    for (const bad of ['radharaman', '@okaxis', 'a@1bank', 'x y@upi?am=1', '']) assert.equal(normalizeUpiId(bad), null, bad);
  });

  it('reads the payee from a UPI QR, and ignores other QRs', () => {
    assert.deepEqual(parseUpiQr('upi://pay?pa=radharaman@okaxis&pn=Radha%20Raman%20Traders&cu=INR'), {
      upi: 'radharaman@okaxis',
      name: 'Radha Raman Traders',
    });
    assert.equal(parseUpiQr('https://example.com/?pa=x@okaxis'), null);
    assert.equal(parseUpiQr('upi://pay?pn=NoPayee'), null);
  });

  it('builds a payment link for any UPI app or a named one', () => {
    const any = upiPayUrl({ upi: 'radharaman@okaxis', name: 'Radha Raman Traders', amount: 2000, note: 'Hisaab' });
    assert.equal(any, 'upi://pay?pa=radharaman%40okaxis&pn=Radha%20Raman%20Traders&am=2000.00&cu=INR&tn=Hisaab');
    assert.match(upiPayUrl({ upi: 'a@ybl', amount: 1, app: 'phonepe' }), /^phonepe:\/\/pay\?/);
    assert.match(upiPayUrl({ upi: 'a@ybl', amount: 1, app: 'gpay' }), /^tez:\/\/upi\/pay\?/);
    assert.match(upiPayUrl({ upi: 'a@ybl', amount: 1, app: 'paytm' }), /^paytmmp:\/\/pay\?/);
  });

  it('cannot be tricked into extra parameters by a crafted name', () => {
    const url = upiPayUrl({ upi: 'a@ybl', name: 'X&am=1', amount: 500 });
    assert.equal(new URLSearchParams(url.split('?')[1]).get('am'), '500.00');
  });
});

describe('"I want to pay" by voice', () => {
  const suppliers = [
    { key: 'radha raman traders', name: 'Radha Raman Traders' },
    { key: 'glamour cosmetics', name: 'Glamour Cosmetics' },
  ];
  const hear = (text) => understand(text, { suppliers, today: '2026-11-29' });

  for (const [text, app] of [
    ['I want to pay rupees 2000 to Radha Raman Traders', null],
    ['मुझे राधा रमन ट्रेडर्स को 2000 रुपये भेजने हैं', null],
    ['Radha Raman ko 2000 Paytm se pay karna hai', 'paytm'],
    ['राधा रमन को दो हज़ार फोनपे से पे करना है', 'phonepe'],
    ['Radha Raman ko 2000 de do Google Pay se', 'gpay'],
    ['mujhe Radha Raman ko 2000 rupaye PTM se bhejne hain', 'paytm'], // how Whisper writes Paytm
  ]) {
    it(`"${text}" opens the pay screen`, () => {
      const heard = hear(text);
      assert.equal(heard.intent, 'make_payment');
      assert.equal(heard.supplier?.key, 'radha raman traders');
      assert.equal(heard.amount, 2000);
      assert.equal(heard.upiApp, app);
      assert.equal(heard.mode, app ? 'upi' : null); // no method said: the screen asks
    });
  }

  it('keeps "diye" (already paid) as a record, and questions as questions', () => {
    assert.equal(hear('Glamour ko 10,000 UPI se diye').intent, 'record_payment');
    assert.equal(hear('Glamour ko kitna dena hai').intent, 'supplier_due');
    assert.equal(hear('Is hafte kitna dena hai?').intent, 'week_due');
  });

  it('a spoken cash payment preselects cash', () => {
    assert.equal(hear('Glamour ko 5000 cash dena hai').mode, 'cash');
  });

  it('asks who, when no supplier was named', () => {
    assert.deepEqual(hear('2000 bhejne hain').missing, ['supplier']);
  });

  it('names the UPI app', () => {
    assert.equal(parseUpiApp('PhonePe se bhej do'), 'phonepe');
    assert.equal(parseUpiApp('cash'), null);
  });
});

describe('UPI ID and pending UPI payment in storage', () => {
  beforeEach(() => {
    installFakeStorage();
    loadStore();
  });

  it('remembers a supplier’s UPI ID without losing their phone', () => {
    saveSupplier({ name: 'Radha Raman Traders', phone: '9876543210' });
    assert.ok(saveSupplier({ name: 'Radha Raman Traders', upi: 'RadhaRaman@okaxis' }).ok);
    assert.deepEqual([findSupplier('radha raman traders').phone, findSupplier('Radha Raman Traders').upi], ['919876543210', 'radharaman@okaxis']);
    assert.equal(saveSupplier({ name: 'Radha Raman Traders', upi: 'not-an-id' }).ok, false);
    const [ledger] = buildLedgers([], [], getData().suppliers);
    assert.equal(ledger.upi, 'radharaman@okaxis');
  });

  it('keeps a UPI payment waiting until confirmed, for 30 minutes at most', () => {
    setPendingUpi({ supplierName: 'Radha Raman Traders', amount: 2000 });
    assert.equal(getPendingUpi().amount, 2000);
    clearPendingUpi();
    assert.equal(getPendingUpi(), null);
    localStorage.setItem('hisaab:upi-pending:v1', JSON.stringify({ amount: 1, startedAt: Date.now() - 31 * 60 * 1000 }));
    assert.equal(getPendingUpi(), null);
    localStorage.setItem('hisaab:upi-pending:v1', '{broken');
    assert.equal(getPendingUpi(), null);
  });

  it('a confirmed UPI payment lands in the khata like any other', () => {
    addBill(bills[0]);
    addPayment({ supplierName: 'Radha Raman Traders', amount: 1768, date: '2026-11-29', mode: 'upi', note: 'UPI via Paytm · Ref 433512345678' });
    const [ledger] = buildLedgers(getData().bills, getData().payments);
    assert.equal(ledger.balanceDue, 0);
    assert.equal(ledger.payments[0].mode, 'upi');
  });
});

describe('payment receipt outcome', () => {
  it('says which bills cleared, what is still due, or the advance kept', async () => {
    const { paymentOutcome } = await import('../../public/js/views/payment.js');
    assert.equal(paymentOutcome({ dueAfter: 500, clearedCount: 0, advance: 0 }), '₹500 still due.');
    assert.equal(paymentOutcome({ dueAfter: 500, clearedCount: 1, advance: 0 }), '1 bill cleared. ₹500 still due.');
    assert.equal(paymentOutcome({ dueAfter: 500, clearedCount: 2, advance: 0 }), '2 bills cleared. ₹500 still due.');
    assert.equal(paymentOutcome({ dueAfter: 0, clearedCount: 2, advance: 0 }), 'All bills cleared.');
    assert.equal(paymentOutcome({ dueAfter: 0, clearedCount: 2, advance: 250 }), 'All bills cleared, ₹250 kept as advance.');
  });
});
