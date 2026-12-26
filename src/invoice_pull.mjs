// Differential pull for invoices and returns.
//
// A pharmacy runs several devices against one server. Each device writes its
// own invoices locally and pushes them; without this feed the invoice stays on
// the device that made it and no other till can see it, print it or return it.
//
// The cloud schema has no updated_at on sales, so the change log in
// sync_changes (db/sync_changes_invoices.sql) is the cursor: every insert,
// update and delete on sales / sale_items / returns / return_items appends the
// row id, and the pull walks that log in (at, tbl, row_id) order.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 200;

const rowsOf = (res) => (res && Array.isArray(res.results) ? res.results : []);
const marks = (list) => list.map(() => '?').join(',');

function chunks(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/// Cursor: `at|tbl|row_id`. Kept as text so the app can store it opaquely.
function parseCursor(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const parts = text.split('|');
  if (parts.length !== 3) return null;
  const rowId = Number(parts[2]);
  if (!parts[0] || !parts[1] || !Number.isFinite(rowId)) return null;
  return { at: parts[0], tbl: parts[1], row_id: rowId };
}

/// Install the change-log triggers and seed them once with the invoices that
/// already exist, so a device that joins later still sees older invoices.
export async function ensureInvoiceSync(db) {
  const sql = readFileSync(join(ROOT, 'db', 'sync_changes_invoices.sql'), 'utf8');
  await db.exec(sql);
  const seeded = await db.prepare("SELECT value FROM sync_meta WHERE key = 'invoices_seeded'").first();
  if (seeded && seeded.value) return { seeded: false };
  const now = new Date().toISOString();
  await db.prepare("INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) SELECT 'sales', id, 0, ? FROM sales").bind(now).run();
  await db.prepare("INSERT OR REPLACE INTO sync_changes(tbl,row_id,deleted,at) SELECT 'returns', id, 0, ? FROM returns").bind(now).run();
  await db.prepare("INSERT OR REPLACE INTO sync_meta(key,value) VALUES('invoices_seeded', ?)").bind(now).run();
  return { seeded: true };
}

/// One page of changed invoices/returns, newest cursor first.
export async function pullInvoices(db, { since = '', limit = DEFAULT_LIMIT } = {}) {
  const max = Math.min(Math.max(Number(limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cur = parseCursor(since);
  const sql = cur
    ? `SELECT tbl,row_id,deleted,at FROM sync_changes WHERE (at, tbl, row_id) > (?, ?, ?) ORDER BY at, tbl, row_id LIMIT ${max + 1}`
    : `SELECT tbl,row_id,deleted,at FROM sync_changes ORDER BY at, tbl, row_id LIMIT ${max + 1}`;
  const stmt = cur ? db.prepare(sql).bind(cur.at, cur.tbl, cur.row_id) : db.prepare(sql);
  const all = rowsOf(await stmt.all());
  const hasMore = all.length > max;
  const page = hasMore ? all.slice(0, max) : all;

  const saleIds = new Set();
  const returnIds = new Set();
  const deletedSales = new Set();
  const deletedReturns = new Set();
  const changedItems = new Set();
  const changedReturnItems = new Set();

  for (const c of page) {
    const id = Number(c.row_id);
    if (!Number.isFinite(id) || id <= 0) continue;
    const gone = Number(c.deleted) === 1;
    if (c.tbl === 'sales') { if (gone) deletedSales.add(id); else saleIds.add(id); }
    else if (c.tbl === 'returns') { if (gone) deletedReturns.add(id); else returnIds.add(id); }
    else if (c.tbl === 'sale_items') changedItems.add(id);
    else if (c.tbl === 'return_items') changedReturnItems.add(id);
  }

  // A changed line means its whole invoice travels again — the device rebuilds
  // the invoice from one consistent snapshot.
  for (const chunk of chunks([...changedItems], 200)) {
    const got = rowsOf(await db.prepare(`SELECT id, sale_id FROM sale_items WHERE id IN (${marks(chunk)})`).bind(...chunk).all());
    for (const r of got) saleIds.add(Number(r.sale_id));
  }
  for (const chunk of chunks([...changedReturnItems], 200)) {
    const got = rowsOf(await db.prepare(`SELECT id, return_id FROM return_items WHERE id IN (${marks(chunk)})`).bind(...chunk).all());
    for (const r of got) returnIds.add(Number(r.return_id));
  }

  const saleList = [];
  for (const chunk of chunks([...saleIds], 100)) {
    const saleRows = rowsOf(await db
      .prepare(`SELECT s.*, u.name AS cashier_name FROM sales s LEFT JOIN users u ON u.id = s.cashier_id WHERE s.id IN (${marks(chunk)})`)
      .bind(...chunk).all());
    const itemRows = rowsOf(await db
      .prepare(`SELECT si.*, p.name AS product_name FROM sale_items si LEFT JOIN products p ON p.id = si.product_id WHERE si.sale_id IN (${marks(chunk)})`)
      .bind(...chunk).all());
    const bySale = new Map();
    for (const it of itemRows) {
      const key = Number(it.sale_id);
      if (!bySale.has(key)) bySale.set(key, []);
      bySale.get(key).push(it);
    }
    for (const s of saleRows) saleList.push({ ...s, items: bySale.get(Number(s.id)) || [] });
  }

  const returnList = [];
  for (const chunk of chunks([...returnIds], 100)) {
    const retRows = rowsOf(await db
      .prepare(`SELECT r.*, u.name AS created_by_name, s.code AS sale_code FROM returns r
                LEFT JOIN users u ON u.id = r.created_by
                LEFT JOIN sales s ON s.id = r.sale_id
                WHERE r.id IN (${marks(chunk)})`)
      .bind(...chunk).all());
    const itemRows = rowsOf(await db
      .prepare(`SELECT ri.*, si.product_id AS product_id, si.batch_id AS batch_id, si.unit_price AS unit_price
                FROM return_items ri LEFT JOIN sale_items si ON si.id = ri.sale_item_id
                WHERE ri.return_id IN (${marks(chunk)})`)
      .bind(...chunk).all());
    const byReturn = new Map();
    for (const it of itemRows) {
      const key = Number(it.return_id);
      if (!byReturn.has(key)) byReturn.set(key, []);
      byReturn.get(key).push(it);
    }
    for (const r of retRows) returnList.push({ ...r, items: byReturn.get(Number(r.id)) || [] });
  }

  const last = page[page.length - 1];
  const next = last ? `${last.at}|${last.tbl}|${last.row_id}` : String(since || '').trim();
  return {
    ok: true,
    sales: saleList,
    returns: returnList,
    deleted_ids: { sales: [...deletedSales], returns: [...deletedReturns] },
    next_since: next,
    has_more: hasMore,
    changed: page.length,
    server_time: new Date().toISOString(),
  };
}
