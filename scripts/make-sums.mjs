#!/usr/bin/env node
// (بند ٩ v1.3.9) SHA256SUMS.txt كان بيتكتب بمسارات /tmp/ فـ`sha256sum -c`
// بيفشل على جهاز المستخدم. الملف بقى بأسماء الملفات بس.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('usage: node scripts/make-sums.mjs <file...>');
  process.exit(1);
}
const lines = files.map((f) => `${createHash('sha256').update(readFileSync(f)).digest('hex')}  ${basename(f)}`);
writeFileSync('/tmp/SHA.txt', lines.join('\n') + '\n');
console.log(lines.join('\n'));
