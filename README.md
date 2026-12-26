# PharmaDesk — النسخة المحلية (سيرفر)

نسخة محلية بالكامل من نظام إدارة الصيدليات: جهاز الكاشير هو السيرفر على الشبكة المحلية، مفيش إنترنت ولا كلاودفلير ولا نفق.

## الحالة

مرحلة ١ خلصت: السيرفر بيقوم على SQLite وبيتكلم بنفس عقد الـAPI بتاع التطبيق.
التفاصيل والقرار المعماري في `docs/DECISION.md`.

## التشغيل

```bash
npm run init-db      # يبني data/pharmacy.db من db/schema.sql + db/sync_changes.sql
npm run seed         # (تطوير) installation + tenant + فرع + مستخدم مالك
npm start            # السيرفر على 0.0.0.0:8787
```

فحص سريع:

```bash
npm run smoke         # المسارات الأساسية + إن مفيش 500
node scripts/smoke-local.mjs   # دخول + bootstrap + أصناف
node scripts/smoke-write.mjs   # إنشاء صنف + سحب تفاضلي + triggers
```

مستخدم التطوير الافتراضي: `owner@pharmadesk.local` / `admin123` (seed تطوير بس، بيتغيّر في شاشة أول تشغيل).

## المكوّنات

| المسار | إيه ده |
|---|---|
| `vendor/worker.js` | الـbundle المنشور (نسخة 160)، مرجع ثابت. البصمة في `vendor/worker.sha256` |
| `db/schema.sql` | ٦٥ جدول + ١٠٢ index من D1 الحية |
| `db/sync_changes.sql` | جدول السحب التفاضلي + ١١ trigger |
| `src/d1.mjs` | طبقة توافق D1 فوق node:sqlite |
| `src/server.mjs` | سيرفر HTTP بيشغّل الـbundle |
| `src/env.mjs` | الـbindings والإعدادات |

## اللي لسه

- وحدة الترخيص الأوفلاين PHL1 (تجربة ١٤ يوم + كود الجهاز + مفتاح دائم) بدل ترخيص السحابة.
- شاشة أول تشغيل: اسم الصيدلية، الفرع، مستخدم المالك.
- اكتشاف السيرفر على الشبكة + إعدادات الجهاز.
- النسخ الاحتياطي والاسترجاع، المثبت وخدمة ويندوز، التحديث من الشبكة، ملف التشخيص.
- فرع التطبيق (Flutter) في نفس الريبو: إزالة فايربيز وتليجرام وشاشات السحابة.

## البناء (GitHub Actions)

`.github/workflows/build-android.yml` و `build-windows.yml` بيبنوا `app/` بنفس نسخة Flutter (3.50.4) وJDK 17.
التشغيل يدوي بس (workflow_dispatch) عشان دقايق Actions محدودة.

## الاختبارات

```bash
node scripts/check-secrets.mjs   # قبل كل push (الريبو عام)
node scripts/test-license.mjs    # PHL1 ضد فيكتورز فريق الترخيص
node scripts/test-features.mjs   # أول تشغيل + نسخ احتياطي + اكتشاف
node scripts/test-sync-cycle.mjs # السحب التفاضلي: إنشاء/تعديل/حذف
node scripts/test-idempotency.mjs# إعادة إرسال نفس الفاتورة
node scripts/test-sync-load.mjs  # ٣ أجهزة × ٣٠ فاتورة متزامنة
node scripts/test-ops.mjs        # قفل النسخة الواحدة + قناة التحديث
node scripts/smoke-endpoints.mjs # ٤٦ مسار من مسارات التطبيق
```

كل الاختبارات بتشتغل على قاعدة مؤقتة في `/tmp`، مش على قرص الشبكة.

## قيود

- SQLite بكاتب واحد: مناسب لحد ٥ أجهزة، ومحتاج اختبار ضغط قبل البيع.
- قاعدة البيانات لازم تكون على قرص محلي. SQLite على مجلد شبكة بيرجّع disk I/O error.
- node:sqlite لسه experimental في Node 22 (تحذير في الكونسول، مش مشكلة وظيفية).
