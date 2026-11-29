import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, amountInWords, formatDate, formatINR, todayISO } from '../../public/js/format.js';

describe('format', () => {
  it('formats rupees with Indian digit grouping', () => {
    assert.equal(formatINR(123456.5), '₹1,23,456.5');
    assert.equal(formatINR('oops'), '₹0');
  });
  it('formats ISO dates and handles blanks', () => {
    assert.equal(formatDate('2026-11-28'), '28 Nov 2026');
    assert.equal(formatDate(''), '—');
    assert.equal(formatDate('nonsense'), '—');
  });
  it('shifts dates across month ends', () => {
    assert.equal(addDays('2026-11-28', 5), '2026-12-03');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  });
  it('returns today as YYYY-MM-DD', () => {
    assert.match(todayISO(), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(todayISO(new Date(2026, 10, 28, 23, 30)), '2026-11-28');
  });
});

describe('amountInWords', () => {
  it('writes amounts the way Indian cheques do', () => {
    assert.equal(amountInWords(10000), 'Rupees Ten Thousand Only');
    assert.equal(amountInWords(9938), 'Rupees Nine Thousand Nine Hundred Thirty Eight Only');
    assert.equal(amountInWords(123456), 'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six Only');
    assert.equal(amountInWords(12345678), 'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only');
    assert.equal(amountInWords(1768.5), 'Rupees One Thousand Seven Hundred Sixty Eight and Fifty Paise Only');
  });
  it('handles zero and bad input', () => {
    assert.equal(amountInWords(0), 'Rupees Zero Only');
    assert.equal(amountInWords(-5), '');
    assert.equal(amountInWords('x'), '');
  });
});
