// اختبار دخان: كود بناء التطبيق مقابل الحد الأدنى اللي السيرفر بيطلبه.
//
// العطل اللي ده بيمنعه: تطبيق ويندوز بيبعت كود البناء من pubspec (١٠) والسيرفر
// المرفق بيطلب ٥٧ (بوابة تحديث سحابي)، فكل كتابة حساسة بتترفض — بيع، جرد،
// مرتجع، تحويل، تشغيلات، أوامر شراء. النسخة المحلية مالهاش تحديث سحابي، فالحد
// الأدنى بقى ٠ (patch ٩)، والاختبار ده بيفشل البناء لو رجع تاني أو لو النسخة
// اللي بتتسلّم كودها أقل من الحد.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from '../src/server.mjs';
import { loadConfig } from '../src/env.mjs';

let pass = 0;
let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra); }
};

// ١) الحد الأدنى في السيرفر المرفق
const worker = readFileSync(new URL('../vendor/worker.js', import.meta.url), 'utf8');
const minMatch = worker.match(/var MIN_APP_CODE = (\d+)/);
const minCode = minMatch ? Number(minMatch[1]) : NaN;
ok('الحد الأدنى للكود مقروء', Number.isInteger(minCode), String(minMatch && minMatch[1]));
ok('النسخة المحلية مالهاش بوابة تحديث سحابي (MIN_APP_CODE=0)', minCode === 0, String(minCode));

// ٢) كود البناء اللي التطبيق هيبعته (نفس اللي package_info بيرجّعه)
const pubspec = readFileSync(new URL('../app/pubspec.yaml', import.meta.url), 'utf8');
const versionLine = pubspec.split('\n').find((l) => l.startsWith('version:')) || '';
const buildNumber = Number((versionLine.split('+')[1] || '0').trim());
ok('كود البناء في pubspec رقم موجب', buildNumber > 0, String(buildNumber));
ok('كود البناء مش أقل من الحد الأدنى', buildNumber >= minCode, `${buildNumber} < ${minCode}`);

// ٣) اختبار حي: الكتابة الحساسة مش بترجع 426 مع كود الويندوز
const root = '/tmp/pd-appcode';
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
const cfgFile = join(root, 'config.json');
writeFileSync(cfgFile, JSON.stringify({ dataDir: join(root, 'data'), port: 8803 }));
process.env.PHARMADESK_CONFIG = cfgFile;
// المسار من مكان السكربت نفسه: الـCI بيشغّله من جوه app/ فالمسار النسبي بيفشل.
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
execFileSync(process.execPath, [join(repoRoot, 'scripts/init-db.mjs')], { env: process.env, stdio: 'ignore', cwd: repoRoot });
const cfg = { ...loadConfig(), port: 8803, host: '127.0.0.1' };
const { server } = await start(cfg);
process.on('uncaughtException', (e) => { console.log('FAIL uncaught', String(e && e.message || e)); try { server.close(); } catch {} process.exit(1); });

const post = async (path, code) => {
  const res = await fetch(`http://127.0.0.1:8803${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-app-code': String(code) },
    body: '{}',
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json };
};

for (const path of ['/api/stocktake/apply', '/api/checkout', '/api/purchase-orders']) {
  const res = await post(path, buildNumber);
  ok(`كود الويندوز (${buildNumber}) مقبول على ${path}`, res.status !== 426 && res.json?.code !== 'update_required', `${res.status} ${JSON.stringify(res.json).slice(0, 120)}`);
}

// (v1.3.6) الوضع الإجباري بقى على السيرفر: كود أقدم من كود البناء المطلوب
// بيترفض بـ426 «لازم تحديث التطبيق». ده العكس المقصود لتغيير v1.3.3 القديم
// (اللي كان بيقول مفيش بوابة في النسخة المحلية).
const legacy = await post('/api/checkout', Math.max(1, buildNumber - 1));
ok('كود أقدم من الحد الأدنى بيترفض ببوابة التحديث', legacy.status === 426 && legacy.json?.code === 'update_required',
  `${legacy.status} ${JSON.stringify(legacy.json).slice(0, 140)}`);

server.close();
console.log(`\n${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
