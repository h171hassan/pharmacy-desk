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

/// نسخة من ملف قاعدة واحدة + فحص سلامتها.
function copyDatabase(source, dest) {
  source.db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  const check = new DatabaseSync(dest);
  const integrity = check.prepare('PRAGMA integrity_check').get();
  const tables = check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get();
  check.close();
  return {
    ok: String(integrity?.integrity_check || '').toLowerCase() === 'ok',
    file: dest,
    bytes: statSync(dest).size,
    tables: Number(tables?.n || 0),
  };
}

export function makeBackup({ db, filesDb, dataDir, cfg = {}, targets = [], keep = 14, at = new Date() }) {
  const dir = backupDir(dataDir, cfg);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${PREFIX}${stamp(at)}.db`);
  const main = copyDatabase(db, file);
  // مرفقات وملفات الفواتير في قاعدة تانية — من غيرها النسخة ناقصة.
  let files = null;
  if (filesDb) {
    const filesFile = join(dir, `${PREFIX}${stamp(at)}.files.db`);
    try {
      files = copyDatabase(filesDb, filesFile);
    } catch (e) {
      files = { ok: false, file: filesFile, bytes: 0, error: String(e && e.message || e) };
    }
  }
  const result = {
    ok: main.ok && (files ? files.ok : true),
    file,
    bytes: main.bytes,
    tables: main.tables,
    files,
    copies: [],
  };
  for (const t of targets) {
    try {
      mkdirSync(t, { recursive: true });
      const dest = join(t, file.split(/[\\/]/).pop());
      copyFileSync(file, dest);
      const entry = { target: t, ok: true, bytes: statSync(dest).size };
      if (files && files.ok) {
        const filesDest = join(t, files.file.split(/[\\/]/).pop());
        copyFileSync(files.file, filesDest);
        entry.files = filesDest;
      }
      result.copies.push(entry);
    } catch (e) {
      result.copies.push({ target: t, ok: false, error: String(e.message || e) });
    }
  }
  // الاحتفاظ بيتحسب بالنسخ (مش بالملفات) عشان القاعدتين يتشالوا مع بعض.
  const all = readdirSync(dir).filter((f) => f.startsWith(PREFIX) && f.endsWith('.db') && !f.endsWith('.files.db')).sort();
  for (const old of all.slice(0, Math.max(0, all.length - keep))) {
    try { rmSync(join(dir, old)); } catch {}
    try { rmSync(join(dir, old.replace(/\.db$/, '.files.db'))); } catch {}
  }
  result.kept = Math.min(all.length, keep);
  result.keep = keep;
  return result;
}

/// استرجاع نسخة: بيتأكد إنها سليمة، بياخد نسخة أمان من الحالي، وبعدها بيحط
/// النسخة مكان القاعدة. لازم السيرفر يكون واقف.
export function restoreBackup({ dataDir, cfg = {}, file, filesFile, dbFile, filesDbFile, at = new Date() }) {
  if (!file || !existsSync(file)) return { ok: false, error: 'ملف النسخة مش موجود' };
  if (!dbFile) return { ok: false, error: 'مسار قاعدة البيانات مش معروف' };
  const check = new DatabaseSync(file);
  const integrity = check.prepare('PRAGMA integrity_check').get();
  const tables = check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get();
  check.close();
  if (String(integrity?.integrity_check || '').toLowerCase() !== 'ok') {
    return { ok: false, error: 'النسخة تالفة (integrity_check فشل)' };
  }
  const dir = backupDir(dataDir, cfg);
  mkdirSync(dir, { recursive: true });
  const safety = join(dir, `pharmadesk_prerestore_${stamp(at)}.db`);
  if (existsSync(dbFile)) copyFileSync(dbFile, safety);
  // -wal/-shm بتاعة القاعدة القديمة لازم تتشال، وإلا SQLite يقراها فوق النسخة.
  for (const suffix of ['-wal', '-shm']) {
    try { rmSync(dbFile + suffix, { force: true }); } catch {}
  }
  copyFileSync(file, dbFile);
  let files = null;
  if (filesFile && filesDbFile) {
    if (!existsSync(filesFile)) return { ok: false, error: 'نسخة الملفات مش موجودة', restored: { file } };
    for (const suffix of ['-wal', '-shm']) {
      try { rmSync(filesDbFile + suffix, { force: true }); } catch {}
    }
    copyFileSync(filesFile, filesDbFile);
    files = { file: filesDbFile, bytes: statSync(filesDbFile).size };
  }
  return {
    ok: true,
    file: dbFile,
    bytes: statSync(dbFile).size,
    tables: Number(tables?.n || 0),
    safety_copy: safety,
    files,
    restored_at: new Date().toISOString(),
  };
}

export function listBackups({ dataDir, cfg = {} }) {
  const dir = backupDir(dataDir, cfg);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.startsWith(PREFIX) && f.endsWith('.db') && !f.endsWith('.files.db'))
    .sort()
    .reverse()
    .map((f) => {
      const filesName = f.replace(/\.db$/, '.files.db');
      const filesPath = join(dir, filesName);
      return {
        file: join(dir, f),
        bytes: statSync(join(dir, f)).size,
        files: existsSync(filesPath) ? { file: filesPath, bytes: statSync(filesPath).size } : null,
      };
    });
}
