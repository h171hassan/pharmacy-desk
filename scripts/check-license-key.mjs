// فحص إن مفتاح الترخيص العام واحد في كل مكان، وإنه هو مفتاح الإنتاج المعتمد.
//
// السبب: مرة اتولّد زوج مفاتيح اختبار محلي (لمحاكي CI) واتكتب في
// `src/license.mjs` بالغلط، فبقى البناء اللي بيتسلّم بيثق في مفتاح مش بتاع
// الإنتاج. الفحص ده بيمنع تكرارها في أي بناء بيتسلّم.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/// مفتاح الإنتاج المعتمد (نفس اللي المفتاح الخاص بتاعه في secrets/license-key.enc).
export const PRODUCTION_PUBLIC_KEY_B64 = 'Ok4GoB+BgK8k1IBA5A8G78cKP/X3PtzJ83rDp1gxuTA=';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

function read(file) {
  return readFileSync(join(REPO, file), 'utf8');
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

const server = read('src/license.mjs').match(/PUBLIC_KEY_B64 = '([^']+)'/);
const tools = read('tools_app/lib/keys.dart').match(/productionPublicKeyB64 = '([^']+)'/);

check('src/license.mjs فيه المفتاح', server ? 'ok' : 'missing', 'ok');
check('tools_app/lib/keys.dart فيه المفتاح', tools ? 'ok' : 'missing', 'ok');
check('مفتاح السيرفر = مفتاح الإنتاج', server?.[1], PRODUCTION_PUBLIC_KEY_B64);
check('مفتاح أداة الموبايل = مفتاح الإنتاج', tools?.[1], PRODUCTION_PUBLIC_KEY_B64);
check('الاتنين زي بعض', server?.[1], tools?.[1]);

if (fail) {
  console.log(`\n${fail} فحص فشل — البناء ده مش هيطلع بمفتاح الإنتاج.`);
  process.exit(1);
}
console.log('\nكل الفحوص عدّت — البناء بمفتاح الإنتاج.');
