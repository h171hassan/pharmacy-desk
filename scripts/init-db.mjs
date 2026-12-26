// Build the local SQLite database from the D1 schema.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/env.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = loadConfig();
mkdirSync(cfg.dataDir, { recursive: true });
if (existsSync(cfg.dbFile) && !process.argv.includes('--force')) {
  console.error(`${cfg.dbFile} موجود بالفعل. استخدم --force لإعادة البناء.`);
  process.exit(1);
}
for (const f of [cfg.dbFile, cfg.dbFile + '-wal', cfg.dbFile + '-shm', cfg.filesDbFile]) {
  if (existsSync(f)) (await import('node:fs')).rmSync(f);
}
const db = new DatabaseSync(cfg.dbFile);
db.exec('PRAGMA journal_mode = WAL');
for (const name of ['schema.sql', 'sync_changes.sql', 'sync_changes_invoices.sql']) {
  const sql = readFileSync(join(ROOT, 'db', name), 'utf8');
  db.exec(sql);
  console.log(`applied ${name}`);
}
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
const indexes = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='index'").get();
const triggers = db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger'").get();
console.log(`tables=${tables.length} indexes=${indexes.n} triggers=${triggers.n}`);
console.log(tables.map((t) => t.name).join(' '));
db.close();
const files = new DatabaseSync(cfg.filesDbFile);
files.exec('PRAGMA journal_mode = WAL');
files.close();
console.log(`db: ${cfg.dbFile}`);
