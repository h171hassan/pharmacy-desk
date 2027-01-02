// D1 compatibility layer over node:sqlite.
// Mirrors the Cloudflare D1 API surface the worker bundle uses:
//   db.prepare(sql) -> { bind(...), all(), first(col?), run(), raw() }
//   db.batch([stmts]) -> [results]   (atomic, like D1)
//   db.exec(sql) -> { count, duration }
import { DatabaseSync } from 'node:sqlite';

const norm = (v) => {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return v;
  return v;
};

const meta = (changes = 0, lastRowId = 0) => ({
  duration: 0,
  changes,
  last_row_id: lastRowId,
  rows_read: 0,
  rows_written: changes,
  changed_db: changes > 0,
});

class Stmt {
  constructor(db, sql, params) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...args) {
    return new Stmt(this.db, this.sql, args.map(norm));
  }
  all() {
    const st = this.db.prepare(this.sql);
    const rows = st.all(...this.params);
    return Promise.resolve({ results: rows, success: true, meta: meta(0, 0) });
  }
  first(col) {
    const st = this.db.prepare(this.sql);
    const row = st.get(...this.params);
    if (!row) return Promise.resolve(null);
    if (col === undefined) return Promise.resolve(row);
    return Promise.resolve(Object.prototype.hasOwnProperty.call(row, col) ? row[col] : null);
  }
  run() {
    const st = this.db.prepare(this.sql);
    const info = st.run(...this.params);
    return Promise.resolve({ results: [], success: true, meta: meta(Number(info.changes || 0), Number(info.lastInsertRowid || 0)) });
  }
  raw() {
    const st = this.db.prepare(this.sql);
    const rows = st.all(...this.params);
    const cols = rows.length ? Object.keys(rows[0]) : [];
    return Promise.resolve(rows.map((r) => cols.map((c) => r[c])));
  }
}

export class D1 {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
  }
  prepare(sql) {
    return new Stmt(this.db, sql, []);
  }
  // Synchronous on purpose: node:sqlite is synchronous, and yielding between
  // statements would let another request's BEGIN/COMMIT land inside this
  // transaction. `await` on the returned plain objects still works.
  batch(stmts) {
    const out = [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const s of stmts) out.push(s.run());
      this.db.exec('COMMIT');
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch {}
      throw e;
    }
    // Executed synchronously above; the promise is only for D1's .catch()/await shape.
    return Promise.resolve(out);
  }
  exec(sql) {
    this.db.exec(sql);
    return Promise.resolve({ count: 0, duration: 0 });
  }
  close() {
    this.db.close();
  }
  /// (بند ٦ v1.4.1) إعادة فتح القاعدة على ملف تاني — لازم للاسترجاع من الواجهة:
  /// بنقفل، بنستبدل الملف بالنسخة، وبعدين بنفتح من جديد على نفس الكائن عشان
  /// كل المسارات اللي شايلة `env.DB` تفضل شغالة.
  reopen(file) {
    try { this.db.close(); } catch {}
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL');
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec('PRAGMA busy_timeout = 5000');
  }
}
