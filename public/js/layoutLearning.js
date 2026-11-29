/**
 * Learns each supplier's bill layout from the shopkeeper's corrections.
 *
 * The server sends, with each scanned bill, its item table as read: the header
 * texts, the column kind it gave each header, and each item line's cell texts.
 * When the shopkeeper saves the bill after fixing numbers, we look at which
 * printed column actually holds the saved quantity, rate, MRP, discount % or
 * amount. Where that differs from what the parser assumed, the header is
 * remembered for this supplier ("N.R." is the net rate) and sent with their
 * next bill, so the same mistake is not made twice.
 */

const FIELD_TO_KIND = { qty: 'qty', rate: 'net_rate', mrp: 'mrp', discountPct: 'disc_pct', amount: 'amount' };
const KINDS = new Set(['qty', 'name', 'unit', 'rate', 'net_rate', 'mrp', 'disc_pct', 'sch_pct', 'amount', 'ignore']);
const MIN_LINES = 2; // one line can't tell a rate from an amount
const AGREEMENT = 0.8; // share of lines a column must explain
const MAX_COLUMNS = 20;

export const KIND_LABELS = {
  qty: 'quantity', rate: 'rate', net_rate: 'net rate (what you pay)', mrp: 'MRP',
  disc_pct: 'discount %', sch_pct: 'scheme %', amount: 'amount', ignore: 'not used',
  name: 'item name', unit: 'unit',
};

/** Same rule as the server's header_key: "N.R." -> "n r". */
export function headerKey(text) {
  return (String(text ?? '').toLowerCase().match(/[a-z0-9]+|%/g) ?? []).join(' ');
}

/** The number in a cell ("1,647.30" -> 1647.3), or null. */
export function cellNumber(text) {
  const match = String(text ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

const close = (a, b) => Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * 0.005);
const sameKind = (a, b) => a === b || (a === 'rate' && b === 'net_rate') || (a === 'net_rate' && b === 'rate');

/**
 * Compares the scanned layout with the saved items. Returns
 * { columns: { headerKey: kind }, changes: [{ header, kind }] }, where `columns`
 * holds only the headers the parser got wrong, or null when nothing was learned.
 */
export function learnLayout(layout, savedItems) {
  const headers = Array.isArray(layout?.headers) ? layout.headers : [];
  const kinds = Array.isArray(layout?.kinds) ? layout.kinds : [];
  const lines = Array.isArray(layout?.lines) ? layout.lines : [];
  const items = Array.isArray(savedItems) ? savedItems : [];
  if (!headers.length || lines.length < MIN_LINES || lines.length !== items.length) return null;

  const learned = headers.map((header, column) => {
    if (kinds[column] === 'name' || kinds[column] === 'unit') return null;
    const values = lines.map((cells) => cellNumber(cells?.[column]));
    if (values.filter((v) => v !== null).length < MIN_LINES) return null;
    const scores = Object.keys(FIELD_TO_KIND).map((field) => {
      const hits = values.filter((v, i) => v !== null && typeof items[i][field] === 'number' && close(v, items[i][field])).length;
      return { field, share: hits / lines.length };
    });
    const best = scores.filter((s) => s.share >= AGREEMENT).sort((a, b) => b.share - a.share);
    // A column that fits two fields equally (rate = amount when every qty is 1) teaches nothing.
    if (!best.length || (best[1] && best[1].share === best[0].share)) return null;
    return FIELD_TO_KIND[best[0].field];
  });

  const columns = {};
  const changes = [];
  headers.forEach((header, column) => {
    const kind = learned[column];
    const key = headerKey(header);
    if (!kind || !key || sameKind(kinds[column], kind)) return;
    columns[key] = kind;
    changes.push({ header, kind });
  });
  // A column the parser read as quantity or amount that is now explained by another column is not that.
  headers.forEach((header, column) => {
    const key = headerKey(header);
    const was = kinds[column];
    const takenElsewhere = learned.some((kind, other) => other !== column && kind && sameKind(kind, was));
    if (key && !learned[column] && ['qty', 'amount', 'disc_pct'].includes(was) && takenElsewhere && !(key in columns)) {
      columns[key] = 'ignore';
      changes.push({ header, kind: 'ignore' });
    }
  });
  return changes.length ? { columns, changes } : null;
}

/** Keeps only valid header → kind pairs (stored layouts come back from the cloud too). */
export function cleanLayoutColumns(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const columns = {};
  for (const [key, kind] of Object.entries(raw).slice(0, MAX_COLUMNS)) {
    if (typeof key === 'string' && key.length <= 40 && /^[a-z0-9%]+( [a-z0-9%]+)*$/.test(key) && KINDS.has(kind)) {
      columns[key] = kind;
    }
  }
  return columns;
}

/** The layouts to send with a scan: every supplier that has taught Hisaab something. */
export function profilesForScan(suppliers) {
  return suppliers
    .filter((supplier) => Object.keys(supplier.layout?.columns ?? {}).length)
    .map((supplier) => ({ name: supplier.name, gstin: supplier.gstin || '', columns: supplier.layout.columns }));
}

/** “N.R.” is the net rate (what you pay); “Rs.” is not used. */
export function describeChanges(changes) {
  return changes
    .map(({ header, kind }) => (kind === 'ignore' ? `“${header}” is not used` : `“${header}” is the ${KIND_LABELS[kind] ?? kind}`))
    .join('; ');
}
