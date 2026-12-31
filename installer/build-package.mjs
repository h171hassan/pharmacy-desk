// Assemble the Windows install package: server + the Node runtime it needs,
// so the cashier PC does not need Node installed at all.
//
//   node installer/build-package.mjs --node-exe "C:\Program Files\nodejs\node.exe"
//
// The result is dist/pharmadesk-<version>/ which you copy to the pharmacy PC
// and run install.ps1 from (as Administrator).
import {
  copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

// (بند ٧ v1.3.4) الإصدار في package.json كان بيفضل قديم، فالنسخة المحمولة تقول
// 1.3.2 والتطبيق 1.3.4. المصدر الوحيد للحقيقة بقى app/pubspec.yaml.
function appVersion() {
  try {
    const pub = readFileSync(join(ROOT, 'app', 'pubspec.yaml'), 'utf8');
    const m = pub.match(/^version:\s*([^+\s]+)/m);
    if (m && m[1]) return m[1];
  } catch { /* مش موجود — نرجع لـpackage.json */ }
  return pkg.version || '0.0.0';
}
const version = appVersion();

const argOf = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const nodeExe = argOf('--node-exe', process.execPath);
const outDir = resolve(argOf('--out', join(ROOT, 'dist', `pharmadesk-${version}`)));

if (!existsSync(nodeExe)) {
  console.error(`مش لاقي ملف Node: ${nodeExe}`);
  console.error('مرّر --node-exe بمسار node.exe (نسخة ٢٢ LTS) من جهاز ويندوز.');
  process.exit(1);
}
if (process.platform !== 'win32' && !nodeExe.toLowerCase().endsWith('.exe')) {
  console.warn(`تنبيه: ${nodeExe} مش node.exe — الحزمة دي صالحة للتجربة على لينكس بس،`);
  console.warn('        عشان توزّع على ويندوز ابنيها على ويندوز أو مرّر --node-exe لـnode.exe.');
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

// كل اللي السيرفر محتاجه وقت التشغيل — من غير اختبارات ولا تطبيق Flutter.
// ممنوع scripts/: فيها سكربتات الاختبار والـfixtures اللي العميل مش محتاجها
// (وهي كمان اللي كانت بتخلي اختبار التحديث يفشل جوه الحزمة).
for (const entry of ['src', 'vendor', 'db', 'public']) {
  const from = join(ROOT, entry);
  if (!existsSync(from)) continue;
  cpSync(from, join(outDir, entry), { recursive: true });
}
// من installer/ بناخد سكربتات التثبيت بس، مش سكربتات البناء.
mkdirSync(join(outDir, 'installer'), { recursive: true });
for (const f of ['install.ps1', 'uninstall.ps1', 'install-service.ps1', 'uninstall-service.ps1', 'README.md']) {
  const from = join(ROOT, 'installer', f);
  if (existsSync(from)) copyFileSync(from, join(outDir, 'installer', f));
}
// package.json بتاع الحزمة: بيانات التشغيل بس — من غير سكربتات الاختبار
// (مفيش scripts/ في الحزمة، فسكربت زي `npm test` كان بيشاور على ملفات مش موجودة).
writeFileSync(join(outDir, 'package.json'), JSON.stringify({
  name: pkg.name,
  version: pkg.version,
  private: true,
  type: pkg.type || 'module',
  description: pkg.description || 'PharmaDesk local server',
  main: pkg.main || 'src/server.mjs',
}, null, 2) + '\n');
for (const doc of ['README.md', 'docs/DECISION.md', 'docs/KNOWN-ISSUES.md']) {
  const from = join(ROOT, doc);
  if (!existsSync(from)) continue;
  const to = join(outDir, 'docs', doc.replace(/^docs\//, ''));
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}

// Node نفسه — عشان الجهاز ما يحتاجش تثبيت حاجة.
mkdirSync(join(outDir, 'node'), { recursive: true });
copyFileSync(nodeExe, join(outDir, 'node', process.platform === 'win32' ? 'node.exe' : 'node'));

mkdirSync(join(outDir, 'config'), { recursive: true });
writeFileSync(join(outDir, 'config', 'server.json'), JSON.stringify({
  host: '0.0.0.0',
  port: 8787,
  dataDir: 'C:\\PharmaDeskData',
  backupTargets: [],
}, null, 2));

writeFileSync(join(outDir, 'start.cmd'), [
  '@echo off',
  'cd /d "%~dp0"',
  'if not exist "%~dp0data" mkdir "%~dp0data"',
  'set PHARMADESK_CONFIG=%~dp0config\\server.json',
  '"%~dp0node\\node.exe" "%~dp0src\\server.mjs"',
  '',
].join('\r\n'));

writeFileSync(join(outDir, 'VERSION'), version + '\n');

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full);
    else files.push({ path: full.slice(outDir.length + 1), bytes: st.size });
  }
};
walk(outDir);

const total = files.reduce((n, f) => n + f.bytes, 0);
writeFileSync(join(outDir, 'FILES.txt'), files.map((f) => `${f.path}\t${f.bytes}`).join('\n') + '\n');
console.log(`الحزمة: ${outDir}`);
console.log(`الملفات: ${files.length} · الحجم: ${(total / 1048576).toFixed(1)} ميجا`);
console.log(`Node: ${nodeExe}`);
