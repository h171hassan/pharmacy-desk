// استرجاع نسخة احتياطية (pharmacy.db + files.db).
//
//   node scripts/restore.mjs --list
//   node scripts/restore.mjs --backup "C:\PharmaDeskData\backups\pharmadesk_backup_20261226_030000.db"
//
// لازم السيرفر يكون واقف: الاسترجاع بيستبدل ملف القاعدة، ولو السيرفر شغال
// هيفضل شايف النسخة القديمة في الذاكرة ويكتب فوق الجديدة.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../src/env.mjs';
import { listBackups, restoreBackup } from '../src/backup.mjs';

const cfg = loadConfig();
const argOf = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};

if (process.argv.includes('--list')) {
  const all = listBackups({ dataDir: cfg.dataDir, cfg });
  if (!all.length) console.log('مفيش نسخ احتياطية في', cfg.dataDir);
  for (const b of all) {
    console.log(
      `${b.file}  (${(b.bytes / 1048576).toFixed(2)} ميجا)` +
        (b.files ? ` + ملفات ${(b.files.bytes / 1048576).toFixed(2)} ميجا` : ''),
    );
  }
  process.exit(0);
}

const backup = argOf('--backup');
if (!backup) {
  console.error('استخدم: node scripts/restore.mjs --list  أو  --backup <مسار النسخة>');
  process.exit(1);
}

// السيرفر شغال؟ القفل بيقول الـpid.
const lockFile = join(cfg.dataDir, 'server.lock');
if (existsSync(lockFile)) {
  const pid = Number(readFileSync(lockFile, 'utf8').trim());
  let alive = false;
  if (pid) {
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {
      alive = false;
    }
  }
  if (alive) {
    console.error(`السيرفر شغال (pid ${pid}). وقّفه الأول:  Stop-ScheduledTask -TaskName "PharmaDesk Server"`);
    process.exit(1);
  }
}

const filesBackup = backup.replace(/\.db$/, '.files.db');
const out = restoreBackup({
  dataDir: cfg.dataDir,
  cfg,
  file: backup,
  filesFile: existsSync(filesBackup) ? filesBackup : undefined,
  dbFile: cfg.dbFile,
  filesDbFile: cfg.filesDbFile,
});
if (!out.ok) {
  console.error('فشل الاسترجاع:', out.error);
  process.exit(1);
}
console.log('تم الاسترجاع:', out.file, `(${out.tables} جدول)`);
if (out.files) console.log('الملفات:', out.files.file);
console.log('نسخة الأمان من الحالة القديمة:', out.safety_copy);
console.log('شغّل السيرفر تاني:  Start-ScheduledTask -TaskName "PharmaDesk Server"');
