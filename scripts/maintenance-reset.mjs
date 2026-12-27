// استرجاع حساب الصيانة — يدوي على جهاز السيرفر بس.
//
// مفيش «نسيت كلمة السر» في البرنامج: الحساب بيتعمل أول تركيب، واللي بيتخزن
// بصمة كلمة السر. لو المالك نسيها، الطريق اليدوي (وصول فعلي لجهاز السيرفر):
//
//   node scripts/maintenance-reset.mjs            # بيوري الحالة وبس
//   node scripts/maintenance-reset.mjs --yes      # بيمسح الحساب
//
// بعد المسح، التطبيق بيرجّع شاشة «إنشاء حساب الصيانة» ويختار اسم وكلمة جديدة.
// البديل التاني: استرجاع نسخة احتياطية فيها الحساب القديم.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../src/env.mjs';
import { maintenanceState, deleteMaintenanceAccount, ensureMaintenanceTables, recentLog } from '../src/maintenance.mjs';
import { D1 } from '../src/d1.mjs';

const cfg = loadConfig();
if (!existsSync(cfg.dbFile)) {
  console.error('مفيش قاعدة بيانات على المسار:', cfg.dbFile);
  process.exit(2);
}
const db = new D1(cfg.dbFile);
await ensureMaintenanceTables(db);
const state = await maintenanceState(db);

console.log('قاعدة البيانات:', cfg.dbFile);
console.log('حساب الصيانة:', state.exists ? `موجود (${state.username}) — اتعمل في ${state.created_at}` : 'مش موجود');

if (!process.argv.includes('--yes')) {
  const rows = await recentLog(db, 5);
  if (rows.length) {
    console.log('\nآخر ٥ عمليات على الحساب:');
    for (const r of rows) console.log(' -', r.at, r.action, r.ok ? 'نجح' : 'فشل', r.ip || '', r.note || '');
  }
  console.log('\nللمسح: node scripts/maintenance-reset.mjs --yes');
  console.log('(بعد المسح، التطبيق بيرجّع شاشة «إنشاء حساب الصيانة».)');
  process.exit(0);
}

const out = await deleteMaintenanceAccount(db, { ip: 'local-shell', note: 'reset from server machine' });
console.log(out.deleted ? 'اتمسح الحساب. افتح التطبيق وأنشئ حساب صيانة جديد من الشاشة.' : 'مفيش حساب أتمسح.');
