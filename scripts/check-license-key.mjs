// فحص إن مفتاح الترخيص العام واحد في كل مكان، وإنه هو مفتاح الإنتاج المعتمد،
// وإن المفتاح الخاص ونسخته المشفّرة **مش متسجّلين** في الريبو.
//
// (٣٠ ديسمبر ٢٠٢٦) الملف المشفّر خرج من الريبو وبقى يتحقن وقت البناء من سر
// `LICENSE_KEY_ENC_B64`، عشان الريبو العام مايبقاش فيه أي نسخة من المفتاح.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/// مفتاح الإنتاج المعتمد (نفس اللي المفتاح الخاص بتاعه في الـvault).
export const PRODUCTION_PUBLIC_KEY_B64 = 'Ok4GoB+BgK8k1IBA5A8G78cKP/X3PtzJ83rDp1gxuTA=';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

function read(file) {
  try {
    return readFileSync(join(REPO, file), 'utf8');
  } catch {
    return null;
  }
}

let fail = 0;
const check = (name, actual, expected) => {
  if (actual === expected) {
    console.log('PASS', name);
  } else {
    fail++;
    console.log('FAIL', name, '\n  متوقع:', expected, '\n  الموجود:', actual);
  }
};
const ok = (name, cond, extra = '') => {
  if (cond) console.log('PASS', name);
  else { fail++; console.log('FAIL', name, extra); }
};

const serverSrc = read('src/license.mjs') || '';
const toolsSrc = read('tools_app/lib/keys.dart');
const server = serverSrc.match(/PUBLIC_KEY_B64 = '([^']+)'/);
const tools = toolsSrc === null ? null : toolsSrc.match(/productionPublicKeyB64 = '([^']+)'/);

ok('src/license.mjs فيه المفتاح', !!server);
check('مفتاح السيرفر = مفتاح الإنتاج', server?.[1], PRODUCTION_PUBLIC_KEY_B64);
if (toolsSrc !== null) {
  ok('tools_app/lib/keys.dart فيه المفتاح', !!tools);
  check('مفتاح أداة الموبايل = مفتاح الإنتاج', tools?.[1], PRODUCTION_PUBLIC_KEY_B64);
  check('الاتنين زي بعض', server?.[1], tools?.[1]);
} else {
  console.log('SKIP tools_app/lib/keys.dart (مش موجود على الفرع ده)');
}

// المفتاح الخاص أو نسخته المشفّرة ممنوع يكونوا متسجّلين في الريبو.
const tracked = (path) => {
  try {
    execFileSync('git', ['-C', REPO, 'ls-files', '--error-unmatch', path], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
for (const path of ['secrets/license-key.enc', 'tools_app/assets/license-key.enc', 'secrets/private.b64', 'license.key']) {
  ok(`مش متسجّل في الريبو: ${path}`, !tracked(path));
}

if (fail) {
  console.log(`\n${fail} فحص فشل — البناء ده مش هيطلع بمفتاح الإنتاج.`);
  process.exit(1);
}
console.log('\nكل الفحوص عدّت — البناء بمفتاح الإنتاج.');
