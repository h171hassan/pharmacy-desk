// بناء أدلة فارما ديسك من HTML لـPDF باستخدام Chrome headless.
//
// التشغيل:
//   node guides/build.mjs                 # يبني كل الملفات في guides/src
//   node guides/build.mjs what-changed    # يبني ملف واحد بالاسم
//
// الناتج في guides/out/. الصور المتوقعة في guides/shots/ (بتتنسخ من
// app/test/golden/goldens تلقائيًا لو موجودة، شوف guides/README.md).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, 'src');
const outDir = join(here, 'out');
const shotsDir = join(here, 'shots');
const goldensDir = join(here, '..', 'app', 'test', 'golden', 'goldens');

const CHROME = process.env.CHROME_BIN || 'google-chrome-stable';

// الصور اللي الأدلة بتستخدمها. لو الـgolden موجود بيتنسخ لـguides/shots،
// ولو مش موجود البناء بيكمل والصورة بتطلع ناقصة (علامة إنها محتاجة لقطة جديدة).
const SHOTS = [
  'activation_light.png',
  'pos_card_390.png',
  'receipt_sample.png',
  'offers_360.png',
  'central_360.png',
  'opening_light.png',
  'owner_home_360_light.png',
  'invoice_doc_sale.png',
  'invoice_doc_return.png',
];

mkdirSync(outDir, { recursive: true });
mkdirSync(shotsDir, { recursive: true });

for (const name of SHOTS) {
  const from = join(goldensDir, name);
  const to = join(shotsDir, name);
  if (existsSync(from) && !existsSync(to)) copyFileSync(from, to);
}

const only = process.argv[2];
const files = readdirSync(srcDir)
  .filter((f) => f.endsWith('.html'))
  .filter((f) => !only || f === `${only}.html` || f === only);

if (files.length === 0) {
  console.error(`مفيش HTML مطابق في ${srcDir}`);
  process.exit(1);
}

for (const file of files) {
  const html = resolve(srcDir, file);
  const pdf = resolve(outDir, file.replace(/\.html$/, '.pdf'));
  execFileSync(CHROME, [
    '--headless',
    '--disable-gpu',
    '--no-sandbox',
    '--no-pdf-header-footer',
    '--virtual-time-budget=4000',
    `--print-to-pdf=${pdf}`,
    `file://${html}`,
  ], { stdio: 'ignore' });
  console.log(`${file} -> ${pdf}`);
}
