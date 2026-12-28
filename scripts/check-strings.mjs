// فحص قاموس الترجمة: مفتاح مكرر بيكسر البناء (equal_keys_in_const_map).
// بيتشغّل قبل الدفع، وأي تكرار بيطلّع كود خروج 1.
import { readFileSync } from 'node:fs';

const file = 'app/lib/app/strings_en.dart';
const lines = readFileSync(file, 'utf8').split('\n');
const seen = new Map();
const dups = [];
lines.forEach((line, i) => {
  const s = line.trim();
  if (!s.startsWith("'")) return;
  const j = s.indexOf("':");
  if (j < 0) return;
  const key = s.slice(1, j);
  if (seen.has(key)) dups.push(`${key} (سطر ${seen.get(key)} و ${i + 1})`);
  else seen.set(key, i + 1);
});
if (dups.length) {
  console.log('FAIL مفاتيح مكررة:', dups.slice(0, 5).join(' | '));
  process.exit(1);
}
console.log('PASS قاموس الترجمة: مفيش مفاتيح مكررة (' + seen.size + ' مفتاح)');
