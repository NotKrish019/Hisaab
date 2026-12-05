/**
 * Spreadsheet (CSV) export of the khata, for the shop's accountant or CA.
 * Opens in Excel, Google Sheets and LibreOffice. A leading BOM makes Excel
 * read ₹ and Hindi names as UTF-8.
 */

const BOM = '﻿';

/** One CSV cell: quoted when needed, and guarded against spreadsheet formula injection. */
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  // A supplier name like "=HYPERLINK(...)" must stay text, not run as a formula.
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

const toCsv = (rows) => BOM + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';

const byDate = (key) => (a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? ''));

/** Every bill as one row, oldest first. */
export function billsCsv(bills) {
  const header = ['Bill date', 'Supplier', 'Supplier GSTIN', 'Bill number', 'Items', 'Subtotal', 'Discount', 'Tax', 'Round off', 'Total'];
  const rows = [...bills].sort(byDate('billDate')).map((bill) => [
    bill.billDate,
    bill.supplierName,
    bill.supplierGstin ?? '',
    bill.billNumber ?? '',
    bill.items?.length ?? 0,
    bill.subtotal ?? '',
    bill.discount ?? 0,
    bill.tax ?? 0,
    bill.roundOff ?? 0,
    bill.total,
  ]);
  return toCsv([header, ...rows]);
}

/** Every bill line, for item-level price checks in a spreadsheet. */
export function itemsCsv(bills) {
  const header = ['Bill date', 'Supplier', 'Bill number', 'Item', 'Qty', 'Unit', 'Rate', 'Amount'];
  const rows = [...bills].sort(byDate('billDate')).flatMap((bill) =>
    (bill.items ?? []).map((item) => [bill.billDate, bill.supplierName, bill.billNumber ?? '', item.name, item.qty, item.unit ?? '', item.rate, item.amount]),
  );
  return toCsv([header, ...rows]);
}

/** Every payment, oldest first. */
export function paymentsCsv(payments) {
  const header = ['Date', 'Supplier', 'Amount', 'Mode', 'Note'];
  const rows = [...payments].sort(byDate('date')).map((p) => [p.date, p.supplierName, p.amount, p.mode, p.note ?? '']);
  return toCsv([header, ...rows]);
}
