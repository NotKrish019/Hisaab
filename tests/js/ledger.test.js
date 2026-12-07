import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLedgers, buildSupplierLedger, suggestPayment, supplierKey, toPaise } from '../../public/js/ledger.js';

const bill = (billDate, total, extra = {}) => ({ supplierName: 'Glamour Cosmetics', billDate, total, items: [], ...extra });
const payment = (date, amount, extra = {}) => ({ supplierName: 'Glamour Cosmetics', date, amount, ...extra });

describe('toPaise', () => {
  it('converts rupees to integer paise without float drift', () => {
    assert.equal(toPaise(0.1 + 0.2), 30);
    assert.equal(toPaise(1768.55), 176855);
  });
  it('treats non-numbers as zero', () => {
    assert.equal(toPaise('abc'), 0);
    assert.equal(toPaise(undefined), 0);
  });
});

describe('supplierKey', () => {
  it('matches the same supplier written differently', () => {
    assert.equal(supplierKey('M/s. Shree Balaji Hosiery'), supplierKey('shree  balaji hosiery'));
    assert.equal(supplierKey('A & B Traders'), supplierKey('A and B traders'));
  });
});

describe('buildSupplierLedger', () => {
  it('applies a lump-sum payment to the oldest bills first', () => {
    const ledger = buildSupplierLedger(
      [bill('2026-11-27', 1768), bill('2026-11-25', 5691), bill('2026-11-26', 2479)],
      [payment('2026-11-28', 6000)],
    );
    assert.deepEqual(
      ledger.bills.map((b) => [b.billDate, b.status, b.dueAmount]),
      [
        ['2026-11-25', 'paid', 0],
        ['2026-11-26', 'partial', 2170],
        ['2026-11-27', 'unpaid', 1768],
      ],
    );
    assert.equal(ledger.paidTill, '2026-11-25');
    assert.equal(ledger.balanceDue, 3938);
    assert.equal(ledger.oldestUnpaidDate, '2026-11-26');
    assert.equal(ledger.unpaidCount, 2);
  });

  it('reports an advance when more is paid than billed', () => {
    const ledger = buildSupplierLedger([bill('2026-11-01', 1000)], [payment('2026-11-02', 1500)]);
    assert.equal(ledger.balanceDue, 0);
    assert.equal(ledger.advance, 500);
    assert.equal(ledger.paidTill, '2026-11-01');
  });

  it('has no paid-till date when nothing is paid', () => {
    const ledger = buildSupplierLedger([bill('2026-11-01', 1000)], []);
    assert.equal(ledger.paidTill, null);
    assert.equal(ledger.balanceDue, 1000);
    assert.equal(ledger.lastPaymentDate, null);
  });

  it('lists payments newest first and tracks the last payment date', () => {
    const ledger = buildSupplierLedger([], [payment('2026-11-01', 100), payment('2026-11-08', 200)]);
    assert.deepEqual(ledger.payments.map((p) => p.date), ['2026-11-08', '2026-11-01']);
    assert.equal(ledger.lastPaymentDate, '2026-11-08');
  });

  it('keeps paise precision across many small bills', () => {
    const bills = Array.from({ length: 10 }, (_, i) => bill(`2026-11-${String(i + 1).padStart(2, '0')}`, 0.1));
    assert.equal(buildSupplierLedger(bills, []).totalBilled, 1);
  });
});

describe('buildLedgers', () => {
  it('groups by supplier and sorts by amount due', () => {
    const ledgers = buildLedgers(
      [bill('2026-11-01', 500), { ...bill('2026-11-02', 900), supplierName: 'Shree Balaji Hosiery' }],
      [payment('2026-11-03', 100)],
    );
    assert.deepEqual(ledgers.map((l) => [l.name, l.balanceDue]), [
      ['Shree Balaji Hosiery', 900],
      ['Glamour Cosmetics', 400],
    ]);
  });

  it('shows the most recent spelling of a supplier name', () => {
    const [ledger] = buildLedgers(
      [{ ...bill('2026-11-01', 100), supplierName: 'glamour cosmetics' }, bill('2026-11-05', 100)],
      [],
    );
    assert.equal(ledger.name, 'Glamour Cosmetics');
  });

  it('includes suppliers that only have payments', () => {
    const ledgers = buildLedgers([], [payment('2026-11-01', 300)]);
    assert.equal(ledgers.length, 1);
    assert.equal(ledgers[0].advance, 300);
  });
});

describe('suggestPayment', () => {
  const ledger = buildSupplierLedger(
    [bill('2026-11-26', 5691), bill('2026-11-27', 2479), bill('2026-11-28', 1768)],
    [],
  );

  it('rounds the week’s dues up the way shopkeepers pay (₹9,938 → ₹10,000)', () => {
    const suggestion = suggestPayment(ledger, { roundTo: 1000 });
    assert.deepEqual(suggestion, {
      billCount: 3,
      dueAmount: 9938,
      suggestedAmount: 10000,
      extraAmount: 62,
      clearsTill: '2026-11-28',
    });
  });

  it('only counts bills up to the chosen date', () => {
    const suggestion = suggestPayment(ledger, { uptoDate: '2026-11-27', roundTo: 500 });
    assert.equal(suggestion.billCount, 2);
    assert.equal(suggestion.dueAmount, 8170);
    assert.equal(suggestion.suggestedAmount, 8500);
  });

  it('suggests nothing when all is paid', () => {
    const paid = buildSupplierLedger([bill('2026-11-01', 100)], [payment('2026-11-02', 100)]);
    assert.equal(suggestPayment(paid).suggestedAmount, 0);
    assert.equal(suggestPayment(paid).clearsTill, null);
  });

  it('does not add extra when the due is already a round number', () => {
    const round = buildSupplierLedger([bill('2026-11-01', 2000)], []);
    assert.equal(suggestPayment(round, { roundTo: 500 }).extraAmount, 0);
  });
});

describe('supplierKey with Indian scripts', () => {
  it('keeps Hindi names intact', () => {
    assert.equal(supplierKey('बालाजी होज़री'), 'बालाजी होज़री');
  });
});

describe('home week summary', () => {
  it('totals what is owed and the bills of the last seven days', async () => {
    const { weekSummary } = await import('../../public/js/views/home.js');
    const bills = [
      { billDate: '2026-12-07', total: 1000 },
      { billDate: '2026-12-01', total: 500 },
      { billDate: '2026-11-30', total: 9999 },
    ];
    const ledgers = [{ balanceDue: 1200 }, { balanceDue: 0 }, { balanceDue: 300 }];
    assert.deepEqual(weekSummary(bills, ledgers, '2026-12-07'), { totalDue: 1500, withDues: 2, billsThisWeek: 2, spentThisWeek: 1500 });
  });
});

describe('supplier facts', () => {
  it('lists the advance first only when there is one', async () => {
    const { supplierFacts } = await import('../../public/js/views/supplier.js');
    const base = { paidTill: null, unpaidCount: 2, lastPaymentDate: null, advance: 0 };
    assert.deepEqual(supplierFacts(base).map(([label]) => label), ['Paid till', 'Unpaid bills', 'Last payment']);
    assert.deepEqual(supplierFacts(base).map(([, value]) => value), ['Not yet', '2', '—']);
    const withAdvance = supplierFacts({ ...base, advance: 500 });
    assert.equal(withAdvance[0][0], 'Advance');
    assert.match(withAdvance[0][1], /500/);
  });
});
