/**
 * Ties a scanned bill to the shop's known suppliers before review.
 *
 * - A GSTIN identifies a supplier exactly: if the shop already has them under a name of
 *   its own choosing ("Glamour" for "GLAMOUR COSMETICS DISTRIBUTORS PVT LTD"), that name
 *   is used so the bill lands in the same khata.
 * - A "supplier phone" already saved for a DIFFERENT supplier is almost always the shop's
 *   own number, printed in the buyer's block of every bill. It is dropped: using it would
 *   send the supplier's WhatsApp note to the shop itself.
 */
import { normalizeMobile } from './contacts.js';
import { supplierKey } from './ledger.js';

const joinNotes = (...notes) => notes.filter(Boolean).join(' ');

export function matchKnownSupplier(bill, suppliers) {
  let result = bill;
  const gstin = String(bill.supplierGstin ?? '').toUpperCase();
  const known = gstin && suppliers.find((supplier) => supplier.gstin === gstin);
  if (known && known.name !== bill.supplierName) {
    result = {
      ...result,
      supplierName: known.name,
      notes: joinNotes(result.notes, `Supplier matched by GSTIN to “${known.name}” in your khata.`),
    };
  }
  const phone = normalizeMobile(result.supplierPhone);
  const owner = phone && suppliers.find((supplier) => supplier.phone === phone);
  if (owner && supplierKey(owner.name) !== supplierKey(result.supplierName)) {
    result = {
      ...result,
      supplierPhone: '',
      notes: joinNotes(result.notes, 'The phone number on this bill is saved for another supplier (probably your own number), so it was not used.'),
    };
  }
  return result;
}
