// دليل الحسابات: من غيره كل تقارير المحاسبة بتطلع أصفار.
//
// السيرفر بيسجّل قيود يومية (بيع/مرتجع/مصروف/شراء…) في journal_lines بأكواد
// حسابات (4010 إيراد، 5010 تكلفة، 1010 خزنة…)، وتقرير الأرباح والخسائر بيعمل
// JOIN مع جدول accounts — فلو الجدول فاضي، القيود موجودة بس التقارير بتقرا صفر.
// النسخة السحابية بتزرع الدليل وقت إنشاء الصيدلية؛ النسخة المحلية مكنتش بتزرعه.
import { readFileSync } from 'node:fs';

const FILE = new URL('../db/accounts.sql', import.meta.url);

/// بيزرع الدليل لو ناقص (INSERT OR IGNORE، فآمن مع كل تشغيل).
export async function ensureAccounts(db) {
  const sql = readFileSync(FILE, 'utf8');
  await db.exec(sql);
  const row = await db.prepare('SELECT COUNT(*) AS n FROM accounts').first();
  return Number(row?.n || 0);
}
