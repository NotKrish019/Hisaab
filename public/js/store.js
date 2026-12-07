/**
 * Local-first storage. Reads are instant from this phone's copy (localStorage).
 * When the shopkeeper is signed in, every change is also reported to cloud.js,
 * which saves it to their own Firestore account; our server never stores it.
 * Every record passes through the shared validators before it is kept.
 */
import { normalizeMobile, normalizeUpiId } from './contacts.js';
import { cleanLayoutColumns } from './layoutLearning.js';
import { supplierKey } from './ledger.js';
import { cleanText, normalizeBill, normalizePayment, validateBill, validatePayment } from './validate.js';

const STORAGE_KEY = 'hisaab:data:v1';
const COLLECTIONS = ['bills', 'payments', 'suppliers'];
const emptyData = () => ({ bills: [], payments: [], suppliers: [] });

let state = emptyData();
// Signed in: each account keeps its own copy on the phone, so two people sharing a phone never mix khatas.
let storageKey = STORAGE_KEY;
let changeListener = null;

/**
 * Receives every change: { type: 'put', collection, record } | { type: 'delete', collection, id }
 * | { type: 'replace', data }. cloud.js uses it to save to Firestore.
 */
export function onStoreChange(listener) {
  changeListener = listener;
}

function emit(change) {
  try {
    changeListener?.(change);
  } catch {
    /* syncing must never break saving on the phone */
  }
}

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function withMeta(record, original) {
  return {
    ...record,
    id: typeof original.id === 'string' && original.id ? original.id.slice(0, 64) : newId(),
    createdAt: typeof original.createdAt === 'string' ? original.createdAt.slice(0, 40) : new Date().toISOString(),
  };
}

const GSTIN = /^[0-9]{2}[A-Z0-9]{13}$/;

/** A supplier record: WhatsApp number, UPI ID, GSTIN and the bill layout learned for them. */
function normalizeSupplier(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const name = cleanText(source.name);
  const key = supplierKey(name);
  if (!key) return null;
  const gstin = String(source.gstin ?? '').trim().toUpperCase();
  const columns = cleanLayoutColumns(source.layout?.columns);
  return {
    key,
    name,
    phone: normalizeMobile(source.phone) ?? '',
    upi: normalizeUpiId(source.upi) ?? '',
    ...(GSTIN.test(gstin) ? { gstin } : {}),
    ...(Object.keys(columns).length ? { layout: { columns } } : {}),
    createdAt: typeof source.createdAt === 'string' ? source.createdAt.slice(0, 40) : new Date().toISOString(),
  };
}

/** Validates untrusted data (storage or a backup file), dropping bad records. */
export function parseData(data) {
  const source = data && typeof data === 'object' ? data : {};
  const bills = (Array.isArray(source.bills) ? source.bills : [])
    .map((raw) => ({ raw, bill: normalizeBill(raw) }))
    .filter(({ bill }) => validateBill(bill).length === 0)
    .map(({ raw, bill }) => withMeta(bill, raw ?? {}));
  const payments = (Array.isArray(source.payments) ? source.payments : [])
    .map((raw) => ({ raw, payment: normalizePayment(raw) }))
    .filter(({ payment }) => validatePayment(payment).length === 0)
    .map(({ raw, payment }) => withMeta(payment, raw ?? {}));
  const suppliers = [];
  for (const raw of Array.isArray(source.suppliers) ? source.suppliers : []) {
    const supplier = normalizeSupplier(raw);
    if (supplier && !suppliers.some((s) => s.key === supplier.key)) suppliers.push(supplier);
  }
  return { bills, payments, suppliers };
}

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function loadStore() {
  try {
    const raw = localStorage.getItem(storageKey);
    state = raw ? parseData(JSON.parse(raw)) : emptyData();
  } catch {
    state = emptyData();
  }
}

export const getData = () => state;

export const findBill = (id) => state.bills.find((bill) => bill.id === id) ?? null;

export function addBill(input) {
  const bill = normalizeBill(input);
  const errors = validateBill(bill);
  if (errors.length) return { ok: false, errors };
  const record = withMeta(bill, {});
  state = { ...state, bills: [...state.bills, record] };
  emit({ type: 'put', collection: 'bills', record });
  return { ok: true, record, persisted: persist() };
}

/** Updates an existing saved bill, keeping its id and createdAt for cloud sync. */
export function updateBill(id, input) {
  const existing = findBill(id);
  if (!existing) return { ok: false, errors: ['Bill not found.'] };
  const bill = normalizeBill(input);
  const errors = validateBill(bill);
  if (errors.length) return { ok: false, errors };
  const record = withMeta(bill, existing);
  state = { ...state, bills: state.bills.map((item) => (item.id === id ? record : item)) };
  emit({ type: 'put', collection: 'bills', record });
  return { ok: true, record, persisted: persist() };
}

export function addPayment(input) {
  const payment = normalizePayment(input);
  const errors = validatePayment(payment);
  if (errors.length) return { ok: false, errors };
  const record = withMeta(payment, {});
  state = { ...state, payments: [...state.payments, record] };
  emit({ type: 'put', collection: 'payments', record });
  return { ok: true, record, persisted: persist() };
}

export function deleteBill(id) {
  state = { ...state, bills: state.bills.filter((bill) => bill.id !== id) };
  emit({ type: 'delete', collection: 'bills', id });
  return persist();
}

export function deletePayment(id) {
  state = { ...state, payments: state.payments.filter((payment) => payment.id !== id) };
  emit({ type: 'delete', collection: 'payments', id });
  return persist();
}

/**
 * Adds a supplier, or updates a known one. A phone number is only replaced
 * when a valid new one is given, so "add supplier" never wipes a saved number.
 * @param {{ name?: string, phone?: string | null, upi?: string, gstin?: string, layout?: object }} [supplier]
 */
export function saveSupplier({ name, phone, upi, gstin, layout } = {}) {
  const supplier = normalizeSupplier({ name, phone, upi, gstin, layout });
  const error = supplierError(supplier, { phone, upi });
  if (error) return { ok: false, errors: [error] };
  const existing = state.suppliers.find((item) => item.key === supplier.key);
  const record = existing ? mergeSupplier(existing, supplier) : supplier;
  state = { ...state, suppliers: [...state.suppliers.filter((item) => item.key !== supplier.key), record] };
  emit({ type: 'put', collection: 'suppliers', record });
  return { ok: true, record, created: !existing, persisted: persist() };
}

/** Why a supplier cannot be saved: no name, or a phone or UPI ID that did not survive cleaning. */
function supplierError(supplier, given) {
  if (!supplier) return 'Supplier name is required.';
  if (given.phone && !supplier.phone) return 'Enter a 10-digit Indian mobile number.';
  if (given.upi && !supplier.upi) return 'Enter a UPI ID like name@okaxis.';
  return '';
}

/** New details win; anything not given keeps its saved value. */
function mergeSupplier(existing, update) {
  const gstin = update.gstin || existing.gstin;
  return {
    ...existing,
    name: update.name || existing.name,
    phone: update.phone || existing.phone,
    upi: update.upi || existing.upi || '',
    ...(gstin ? { gstin } : {}),
    ...mergedLayout(existing.layout, update.layout),
  };
}

function mergedLayout(saved, learned) {
  const columns = { ...(saved?.columns ?? {}), ...(learned?.columns ?? {}) };
  return Object.keys(columns).length ? { layout: { columns } } : {};
}

/** Forgets the bill layout learned for a supplier. */
export function forgetSupplierLayout(key) {
  const record = state.suppliers.find((item) => item.key === key);
  if (!record?.layout) return false;
  const rest = { ...record };
  delete rest.layout;
  state = { ...state, suppliers: state.suppliers.map((item) => (item.key === key ? rest : item)) };
  emit({ type: 'put', collection: 'suppliers', record: rest });
  return persist();
}

/** Forgets a supplier's WhatsApp number. */
export function removeSupplierPhone(key) {
  state = { ...state, suppliers: state.suppliers.map((item) => (item.key === key ? { ...item, phone: '' } : item)) };
  const record = state.suppliers.find((item) => item.key === key);
  if (record) emit({ type: 'put', collection: 'suppliers', record });
  return persist();
}

/** The saved record (phone, UPI ID) for a supplier name or key, or null. */
export const findSupplier = (nameOrKey) => state.suppliers.find((item) => item.key === supplierKey(nameOrKey)) ?? null;

/** The saved WhatsApp number for a supplier name or key, or ''. */
export const supplierPhone = (nameOrKey) =>
  state.suppliers.find((item) => item.key === supplierKey(nameOrKey))?.phone ?? '';

/** Replaces everything (restore from backup or load sample data). */
export function replaceData(data) {
  state = parseData(data);
  emit({ type: 'replace', data: state });
  return persist();
}

export function clearData() {
  state = emptyData();
  emit({ type: 'replace', data: state });
  return persist();
}

/* ---------- Accounts ---------- */

/** Switches to a signed-in account's own copy on this phone, and loads it. */
export function useAccount(uid) {
  storageKey = `${STORAGE_KEY}:${uid}`;
  loadStore();
}

/** Back to the signed-out state, forgetting the account's copy on this phone. */
export function forgetAccount() {
  try {
    if (storageKey !== STORAGE_KEY) localStorage.removeItem(storageKey);
  } catch {
    /* nothing to forget */
  }
  storageKey = STORAGE_KEY;
  state = emptyData();
}

/**
 * Bills kept on this phone before sign-in existed. The first account to sign in
 * claims them (they are uploaded to it), and they are removed from the shared slot.
 */
export function takeUnclaimedData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw || storageKey === STORAGE_KEY) return null;
    const data = parseData(JSON.parse(raw));
    localStorage.removeItem(STORAGE_KEY);
    return COLLECTIONS.some((name) => data[name].length) ? data : null;
  } catch {
    return null;
  }
}

/** Replaces one collection with the copy from the cloud (validated like any other input). */
export function setCollection(name, records) {
  if (!COLLECTIONS.includes(name)) return false;
  const next = parseData({ [name]: records })[name].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  if (JSON.stringify(next) === JSON.stringify(state[name])) return false;
  state = { ...state, [name]: next };
  persist();
  return true;
}

/** Adds records claimed from this phone without reporting them (cloud.js uploads them itself). */
export function mergeData(data) {
  const merged = { ...state };
  for (const name of COLLECTIONS) {
    const idOf = name === 'suppliers' ? (item) => item.key : (item) => item.id;
    const known = new Set(state[name].map(idOf));
    merged[name] = [...state[name], ...data[name].filter((item) => !known.has(idOf(item)))];
  }
  state = parseData(merged);
  persist();
}

/* ---------- A UPI payment waiting for the shopkeeper to confirm ---------- */

const PENDING_KEY = 'hisaab:upi-pending:v1';
const PENDING_TTL_MS = 30 * 60 * 1000;

/**
 * Remembers a UPI payment handed to a UPI app. A web page cannot read the
 * app's result, so when the shopkeeper comes back we ask "did it go through?".
 * Kept in storage because the phone may reload the tab while the UPI app is open.
 */
export function setPendingUpi(pending) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ ...pending, startedAt: Date.now() }));
  } catch {
    /* storage full or blocked: the confirm panel still shows in this tab */
  }
}

export function getPendingUpi() {
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null');
    if (!pending || typeof pending !== 'object' || Date.now() - Number(pending.startedAt) > PENDING_TTL_MS) return null;
    return pending;
  } catch {
    return null;
  }
}

export function clearPendingUpi() {
  try {
    localStorage.removeItem?.(PENDING_KEY);
  } catch {
    /* nothing to clear */
  }
}
