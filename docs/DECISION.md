# القرار: نشغّل الـbundle زي ما هو على Node مع طبقة توافق D1

الـbundle المبني (vendor/worker.js) هو منطق السيرفر الحقيقي، ومقروء، ومطابق بايت-لو-بايت للنسخة 160 اللي شغالة على الحي (sha256 a8361253…). فبدل ما نعيد كتابة ٤٨٨ كيلو من منطق الفواتير والمخزون والمحاسبة (وده اللي بيطلع أرقام غلط)، بنشغّله على Node 22 مع طبقة توافق صغيرة:

- `src/d1.mjs`: D1 API فوق `node:sqlite` (prepare/bind/all/first/run/batch/exec + meta.changes/last_row_id)، WAL، وbatch جوه ترانزاكشن.
- `src/server.mjs`: HTTP → `Request` → `worker.fetch(req, env)` → `Response`، مع `caches` و`ASSETS` بدائل، ومعالج `scheduled` كل ساعة.
- `src/env.mjs`: الـbindings المحلية (DB وFILES على ملفين SQLite)، والأسرار السحابية فاضية عن قصد.
- المسارات السحابية بس (tenants/admin/licenses السحابي/app releases/telegram/push/online-orders/rx-requests/complaints) بترجع 404 من السيرفر المحلي.

النتيجة المقاسة: السيرفر بيقوم، تسجيل الدخول شغال، bootstrap بيرجع المستخدم والفرع والإعدادات، الأصناف بتتقرأ وتتكتب، والسحب التفاضلي since بيرجع الصفوف المتغيرة + server_time، وtriggers الـsync_changes بتولّع.

البديل اللي اترفض: إعادة كتابة السيرفر من الأول على عقد الـAPI. مرفوض لأن ٤٨٨ كيلو منطق محاسبي ومخزون بيتكتبوا من الأول = ٤ لـ٦ أسابيع زيادة، وأعلى خطر أرقام غلط، ومفيش أي مكسب.
