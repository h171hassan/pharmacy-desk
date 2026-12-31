// Updates without internet: the owner drops an installer into data/updates,
// every device on the LAN sees it and downloads it from the server.
import { readdirSync, statSync, existsSync, createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const RE = /^PharmaDesk-(?:Setup-)?(\d+\.\d+\.\d+(?:\.\d+)?)\.(exe|msi|apk|zip)$/i;

export function updatesDir(dataDir, cfg = {}) {
  return cfg.updatesDir || join(dataDir, 'updates');
}

export function sha256File(file) {
  const h = createHash('sha256');
  const fd = createReadStream(file);
  return new Promise((resolve, reject) => {
    fd.on('data', (c) => h.update(c));
    fd.on('end', () => resolve(h.digest('hex')));
    fd.on('error', reject);
  });
}

export function listUpdates({ dataDir, cfg = {} }) {
  const dir = updatesDir(dataDir, cfg);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((name) => {
      const m = name.match(RE);
      if (!m) return null;
      const file = join(dir, name);
      return { name, version: m[1], kind: m[2].toLowerCase(), file, bytes: statSync(file).size };
    })
    .filter(Boolean)
    .sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }))
    .reverse();
}

export async function latestUpdate({ dataDir, cfg = {}, current }) {
  const all = listUpdates({ dataDir, cfg });
  const latest = all[0];
  if (!latest) return { ok: true, current, available: null };
  const newer = latest.version.localeCompare(current, undefined, { numeric: true }) > 0;
  return {
    ok: true,
    current,
    available: newer
      ? { version: latest.version, kind: latest.kind, name: latest.name, bytes: latest.bytes, sha256: await sha256File(latest.file) }
      : null,
  };
}


/// إصدار «شكل الإعدادات والكاش» — بيزيد مع كل نسخة بتغيّر شكل الإعدادات
/// أو معنى القيم المحفوظة. أي جهاز إصداره أقل بيمسح كاشه وضبطه القديم
/// ويجيب الوضع الحالي من السيرفر.
export const SETTINGS_VERSION = 2;

const cmpVer = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { numeric: true });

/// معلومات النسخة اللي الأجهزة بتقراها عند الفتح:
/// - `latest_version`: أحدث نسخة لازم كل الأجهزة تكون عليها (السيرفر أو أحدث
///   مثبّت اتحط في data/updates).
/// - `min_version`: نفس القيمة — الوضع الإجباري: مفيش تشغيل بأقل من كده.
/// - `settings_version`: رقم شكل الإعدادات (بيمسح الكاش القديم).
/// - `download_url`: لينك التحديث (ملف على السيرفر لو موجود، وإلا صفحة الإصدار).
export async function localVersionInfo({ dataDir, cfg = {}, current, settingsVersionDb = 0 }) {
  const upd = await latestUpdate({ dataDir, cfg, current });
  const fileVersion = upd.available ? String(upd.available.version || '') : '';
  const latest = fileVersion && cmpVer(fileVersion, current) > 0 ? fileVersion : String(current || '');
  const forced = Math.max(
    SETTINGS_VERSION,
    Number(cfg.settingsVersion) || 0,
    Number(settingsVersionDb) || 0,
  );
  return {
    ok: true,
    current: String(current || ''),
    latest_version: latest,
    min_version: latest,
    settings_version: forced,
    download_url: upd.available
      ? '/api/local/update/file'
      : `https://github.com/h171hassan/pharmacy-desk/releases/tag/v${latest}`,
    download_name: upd.available ? upd.available.name : '',
    available: upd.available,
  };
}
