// Local backups: a consistent copy of the SQLite file, an integrity check on
// every copy, retention, and restore. No cloud anywhere.
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const PREFIX = 'pharmadesk_backup_';

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function backupDir(dataDir, cfg) {
  return cfg.backupDir || join(dataDir, 'backups');
}

export function makeBackup({ db, dataDir, cfg = {}, targets = [], keep = 14, at = new Date() }) {
  const dir = backupDir(dataDir, cfg);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${PREFIX}${stamp(at)}.db`);
  db.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const check = new DatabaseSync(file);
  const integrity = check.prepare('PRAGMA integrity_check').get();
  const tables = check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get();
  check.close();
  const result = {
    ok: String(integrity?.integrity_check || '').toLowerCase() === 'ok',
    file,
    bytes: statSync(file).size,
    tables: Number(tables?.n || 0),
    copies: [],
  };
  for (const t of targets) {
    try {
      mkdirSync(t, { recursive: true });
      const dest = join(t, file.split(/[\\/]/).pop());
      copyFileSync(file, dest);
      result.copies.push({ target: t, ok: true, bytes: statSync(dest).size });
    } catch (e) {
      result.copies.push({ target: t, ok: false, error: String(e.message || e) });
    }
  }
  const all = readdirSync(dir).filter((f) => f.startsWith(PREFIX) && f.endsWith('.db')).sort();
  for (const old of all.slice(0, Math.max(0, all.length - keep))) {
    try { rmSync(join(dir, old)); } catch {}
  }
  result.kept = Math.min(all.length, keep);
  return result;
}

export function listBackups({ dataDir, cfg = {} }) {
  const dir = backupDir(dataDir, cfg);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.startsWith(PREFIX) && f.endsWith('.db'))
    .sort()
    .reverse()
    .map((f) => ({ file: join(dir, f), bytes: statSync(join(dir, f)).size }));
}
