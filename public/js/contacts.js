/**
 * Supplier phone numbers, so "Send on WhatsApp" opens that supplier's own chat.
 *
 * Numbers come from three places: the phone's contact book (Contact Picker
 * API: the shopkeeper picks one contact, the app never sees the rest), the
 * number printed on a scanned bill, or typed in by hand.
 */

/**
 * An Indian mobile number in WhatsApp's format ("919876543210"), or null.
 * Accepts +91 / 0091 / 0 prefixes, spaces, dashes and brackets.
 */
export function normalizeMobile(raw) {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 14 && digits.startsWith('0091')) digits = digits.slice(4);
  else if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : null;
}

/** "919876543210" → "+91 98765 43210" for display. */
export function formatMobile(phone) {
  const local = String(phone ?? '').replace(/^91/, '');
  return local.length === 10 ? `+91 ${local.slice(0, 5)} ${local.slice(5)}` : String(phone ?? '');
}

/**
 * The Contact Picker API (not yet in TypeScript's DOM types).
 * @returns {{ select: (props: string[], options: { multiple: boolean }) => Promise<Array<{ name?: string[], tel?: string[] }>> } | undefined}
 */
const contactsManager = () => /** @type {any} */ (navigator).contacts;

/** True where the browser can open the phone's contact book (Chrome on Android). */
export const contactPickerSupported = () =>
  typeof navigator !== 'undefined' && typeof contactsManager()?.select === 'function';

/**
 * Opens the phone's contact picker for one contact. Resolves to
 * { name, phone } with the first mobile number, or null if cancelled or none.
 */
export async function pickContact() {
  if (!contactPickerSupported()) return null;
  const [contact] = await contactsManager().select(['name', 'tel'], { multiple: false });
  if (!contact) return null;
  const phone = (contact.tel ?? []).map(normalizeMobile).find(Boolean) ?? null;
  return { name: contact.name?.[0] ?? '', phone, hadNumbers: (contact.tel ?? []).length > 0 };
}

/** WhatsApp link: straight to the supplier's chat when the number is known. */
export function whatsappUrl(phone, text) {
  const number = normalizeMobile(phone);
  return `https://wa.me/${number ?? ''}?text=${encodeURIComponent(text)}`;
}

/* ---------- UPI ---------- */

const UPI_ID = /^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9.-]{1,63}$/i;

/** A UPI ID ("radharaman@okaxis") in canonical lower case, or null. */
export function normalizeUpiId(raw) {
  const value = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '');
  return UPI_ID.test(value) ? value : null;
}

/**
 * Reads the UPI ID and name out of a payment QR ("upi://pay?pa=...&pn=...").
 * Returns { upi, name } or null for any other QR.
 */
export function parseUpiQr(text) {
  const raw = String(text ?? '').trim();
  if (!/^upi:\/\/pay\?/i.test(raw)) return null;
  const params = new URLSearchParams(raw.replace(/^upi:\/\/pay\?/i, ''));
  const upi = normalizeUpiId(params.get('pa'));
  return upi ? { upi, name: (params.get('pn') ?? '').slice(0, 120) } : null;
}

// Each app's own link opens it directly; plain "upi://" lets Android offer every installed UPI app.
const APP_SCHEMES = { phonepe: 'phonepe://pay', gpay: 'tez://upi/pay', paytm: 'paytmmp://pay' };
export const UPI_APP_NAMES = { any: 'Any UPI app', phonepe: 'PhonePe', gpay: 'Google Pay', paytm: 'Paytm' };

/** The UPI payment link for an amount, optionally for one named app. */
export function upiPayUrl({ upi, name, amount, note, app = 'any' }) {
  const query = new URLSearchParams({
    pa: normalizeUpiId(upi) ?? '',
    pn: String(name ?? '').slice(0, 50),
    am: Number(amount).toFixed(2),
    cu: 'INR',
    tn: String(note ?? '').slice(0, 50),
  });
  return `${APP_SCHEMES[app] ?? 'upi://pay'}?${query.toString().replace(/\+/g, '%20')}`;
}
