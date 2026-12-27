// ينزّل آرتيفاكتس البناء من GitHub ويعمل Release عام بأصول قابلة للتحميل.
//
//   node scripts/make-release.mjs --tag v1.0.0-trial
//
// التوكن بيتقرا من $GH_TOKEN (مش بيتكتب في الريبو).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const REPO = 'h171hassan/pharmacy-desk';
const token = process.env.GH_TOKEN || '';
if (!token) {
  console.error('محتاج GH_TOKEN');
  process.exit(1);
}
const argOf = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const tag = argOf('--tag', 'v1.0.0-trial');
const work = '/tmp/pd-release';

const api = async (path, init = {}) => {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'pharmadesk-release',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${text.slice(0, 300)}`);
  return body;
};

const runs = await api(`/repos/${REPO}/actions/runs?per_page=10`);
const latest = (name) => runs.workflow_runs.find((r) => r.name === name && r.conclusion === 'success');
const android = latest('build-android');
const windows = latest('release-trial');
console.log('android run:', android && `${android.id} ${android.head_sha.slice(0, 7)}`);
console.log('windows run:', windows && `${windows.id} ${windows.head_sha.slice(0, 7)}`);
if (!android || !windows) {
  console.error('مفيش بناء ناجح للاتنين — استنى البناء يخلص.');
  process.exit(1);
}

rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

const download = async (runId, name, out) => {
  const arts = await api(`/repos/${REPO}/actions/runs/${runId}/artifacts`);
  const art = arts.artifacts.find((a) => a.name === name || a.name.startsWith(name));
  if (!art) throw new Error(`مفيش آرتيفاكت ${name} في ${runId}`);
  const res = await fetch(art.archive_download_url, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`تنزيل ${name}: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const zip = join(work, `${name}.zip`);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(zip, buf);
  execFileSync('unzip', ['-o', '-q', zip, '-d', join(work, out)]);
  return art.name;
};

const apkArt = await download(android.id, 'pharmadesk-apk', 'apk');
const winArt = await download(windows.id, 'pharmadesk-windows-trial', 'win');
console.log('artifacts:', apkArt, winArt);

const apkDir = join(work, 'apk');
const winDir = join(work, 'win');
const apkFiles = readdirSync(apkDir).filter((f) => f.endsWith('.apk'));
// بناء معماري: arm64 لأغلب الأجهزة، وarm32 للقديم، والـuniversal لو موجود.
const apkFile =
  apkFiles.find((f) => f.includes('arm64-v8a')) ||
  apkFiles.find((f) => f === 'app-release.apk') ||
  apkFiles[0];
const apk32File = apkFiles.find((f) => f.includes('armeabi-v7a'));
const apk64x86File = apkFiles.find((f) => f.includes('x86_64'));
// الآرتيفاكت بيحافظ على مجلد dist جوه الـzip.
const setupIn = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? setupIn(join(dir, e.name)) : [join(dir, e.name)]))
  .find((f) => /PharmaDesk-Setup-.*\.exe$/i.test(f));
const setupPath = setupIn(winDir);
const portableFile = readdirSync(winDir).find((f) => f.endsWith('.zip'));
if (!apkFile || !setupPath) {
  console.error('الملفات مش موجودة زي المتوقع:', { apkFile, setupPath, win: readdirSync(winDir) });
  process.exit(1);
}
const setupFile = setupPath.split(/[\\/]/).pop();
const size = (f) => `${(statSync(f).size / 1048576).toFixed(1)} ميجا`;
console.log('apk:', apkFile, size(join(apkDir, apkFile)));
if (apk32File) console.log('apk32:', apk32File, size(join(apkDir, apk32File)));
console.log('setup:', setupFile, size(setupPath));
if (portableFile) console.log('portable:', portableFile, size(join(winDir, portableFile)));

const body = [
  'نسخة تجربة للنسخة المحلية من فارما ديسك — كل حاجة على الشبكة المحلية، مفيش إنترنت.',
  '',
  '**جهاز الكاشير (ويندوز ١٠/١١ ٦٤-بت):**',
  '1. نزّل `' + setupFile + '` ودوس عليه دبل كليك.',
  '2. Next → Install → Finish. مفيش أي أوامر ولا إعدادات.',
  '3. هتلاقي اختصار «PharmaDesk» على سطح المكتب وفي قائمة ابدأ.',
  '',
  '**الأجهزة التانية (أندرويد):**',
  '4. ثبّت `pharmadesk.apk`.',
  '5. في شاشة التفعيل اضغط «ابحث على الشبكة» واختار السيرفر اللي ظهر.',
  '',
  'التجربة ١٤ يوم بتبدأ لوحدها. بعدها شاشة القفل بتعرض خمس مدد اشتراك بأسعارها:',
  'اختار المدة، وهتلاقي كود اشتراك واحد شايل جهازك والمدة اللي اخترتها — ابعته للمالك',
  'وهو يرجّعلك مفتاح التفعيل بنفس المدة. الكود نفسه بيفضل ظاهر في شاشة «التفعيل والدخول»',
  'جوه البرنامج للتجديد بنفس المدة.',
  '',
  'البيانات في `C:\\PharmaDeskData` (نسخ احتياطي يومي في `backups`، ولوج في `logs`).',
  'إلغاء التثبيت من «إضافة وإزالة البرامج» **مش** بيمسح البيانات.',
].join('\n');

let release = null;
try {
  release = await api(`/repos/${REPO}/releases/tags/${tag}`);
} catch {
  release = await api(`/repos/${REPO}/releases`, {
    method: 'POST',
    body: JSON.stringify({ tag_name: tag, name: `فارما ديسك — تجربة ${tag.replace(/^v/, '')}`, body, draft: false, prerelease: true }),
  });
}
console.log('release:', release.html_url);

const upload = async (file, name, type) => {
  const existing = (release.assets || []).find((a) => a.name === name);
  if (existing) await api(`/repos/${REPO}/releases/assets/${existing.id}`, { method: 'DELETE' });
  const { readFileSync } = await import('node:fs');
  const data = readFileSync(file);
  const res = await fetch(`https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'content-type': type,
      'content-length': String(data.length),
      'user-agent': 'pharmadesk-release',
    },
    body: data,
  });
  if (!res.ok) throw new Error(`رفع ${name}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const out = await res.json();
  console.log(`${name}: ${out.browser_download_url} (${(out.size / 1048576).toFixed(1)} ميجا)`);
  return out.browser_download_url;
};

const apkUrl = await upload(join(apkDir, apkFile), 'pharmadesk.apk', 'application/vnd.android.package-archive');
const setupUrl = await upload(setupPath, setupFile, 'application/octet-stream');
let apk32Url = null;
if (apk32File) {
  apk32Url = await upload(join(apkDir, apk32File), 'pharmadesk-arm32.apk',
    'application/vnd.android.package-archive');
}
let portableUrl = null;
if (portableFile) {
  portableUrl = await upload(join(winDir, portableFile), 'pharmadesk-windows-portable.zip', 'application/zip');
}
console.log('\nAPK:', apkUrl);
console.log('SETUP:', setupUrl);
if (portableUrl) console.log('PORTABLE:', portableUrl);
if (apk32Url) console.log('APK32:', apk32Url);
let apkX86Url = null;
if (apk64x86File) {
  apkX86Url = await upload(join(apkDir, apk64x86File), 'pharmadesk-x86_64.apk',
    'application/vnd.android.package-archive');
  console.log('APK_X86_64:', apkX86Url);
}
