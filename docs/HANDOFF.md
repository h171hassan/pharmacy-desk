# HANDOFF — النسخة المحلية PharmaDesk (v1.1.0 / PHL2)

> آخر تحديث: ٢٧ ديسمبر ٢٠٢٦، ١٢:٤٥ ظهرًا (توقيت القاهرة).
> اتبعت من الوكيل اللي كان شغّال على المهمة قبل ما جلسته تخلص. الوكيل الجديد يقرأ الملف ده الأول، وبعده `docs/LICENSE-KEYS.md` (فورمات المفاتيح PHL1/PHL2 والسجل) و`docs/APP-CHANGES.md` (تغييرات التطبيق) و`docs/KNOWN-ISSUES.md` (الحدود المعروفة).

---

## ٠-أ) v1.1.1 — **صدرت** (٢٧ ديسمبر، ٢:٤٧ م)

- Release: `v1.1.1-trial` على commit `b44c7ac` — ٥ أصول، كل لينك HTTP 206، والـAPK
  اللي نزّلته من اللينك `versionName=1.1.1 · versionCode=2010`.
  https://github.com/h171hassan/pharmacy-desk/releases/tag/v1.1.1-trial
- البناء: build-android 52108490194 · release-trial 52108491830 (الاتنين success).
- الجديد: كود اشتراك واحد REQ2 (١٢ بايت/٢٠ حرف، ثابت لكل جهاز+مدة)، شاشة القفل
  بكروت المدة + الكود، شاشة الترخيص بكود المدة الحالية وتبديلها، شيل DC1/INS،
  تراجعات تقرير حسن (أوامر الشراء/الجرد/الحضور)، paid_credit ٤٠٠، فلترة خصم العروض،
  عنوان السيرفر من غير http، الكاشير مابيشوفش الإعدادات/اللوحة، نصوص «الرقم السري»
  وكلمة المرور ٦ حروف، معرّف التثبيت على ويندوز، رسالة «الحد الأدنى للكود null»
  (patch ٨ في vendor/worker.js).
- اختبارات: `scripts/test-report-v107.mjs` ٢٣/٢٣ · `test-license` ٢٥/٢٥ ·
  flutter analyze + ٦٦٨ اختبار وحدة + goldens على CI.

## ٠-ب) المرحلة ج (محاكي CI) — الحالة

`emulator-e2e` (workflow + `scripts/e2e-run.sh` + `scripts/emulator-harness.mjs` +
`app/integration_test/*`) بيدوس على الشاشات على محاكي أندرويد حقيقي.
آخر تشغيل وصل لآخر خطوة: القفل ✅ الكود ✅ النسخ ✅ التفعيل ✅ الدخول ✅ الرئيسية ✅
شاشة الترخيص بنفس الكود ✅ — ووقف على فحص `/api/products` (401 لأن البروكسي كان
من غير جلسة)؛ اتصلح. المتبقي: تشغيل نظيف + اختبار القفل عند انتهاء المدة (C7/C8).

## ٠-ج) طلبات جديدة من حسن (بعد v1.1.1 → v1.2.0)

1. اختيار «جهاز رئيسي / جهاز فرعي» أول تشغيل؛ الفرعي مابيشوفش شاشة قفل ولا كود،
   بيدوّر على السيرفر ويدخل. الاختيار يتحفظ + طريقة تغييره.
2. حد الأجهزة الافتراضي ٣ (السيرفر + اتنين) — **مستني رد حسن قبل التنفيذ**.
3. زرار «صيانة» في شاشة الدخول: مستخدم ثابت `Hassan@pharma.disk` + بصمة كلمة سر
   (scrypt بملح ثابت في الكود) — الكلمة في خزنة حسن، والبصمة بس في الكود.
4. لوحة صيانة: الأجهزة المتصلة/آخر ظهور/زيادة الحد، حالة الترخيص والتجديد، حالة
   السيرفر (إصدار/وقت تشغيل/حجم القاعدة/القرص)، نسخ احتياطي واسترجاع، مسح الجلسات،
   تشخيص تلقائي + سجل أخطاء + تصدير «تقرير دعم».
5. أداة التراخيص كتطبيق أندرويد منفصل في `tools_app/` بنفس صيغة PHL2 (فيكتورز من
   `license_v2.mjs` تتقارن في Dart)، مفتاح مشتق من `license-key.enc` + PIN.

## ٠) v1.1.1 — شغل جاري (٢٧ ديسمبر، بعد ١:٣٠ ظهرًا)

**اتعمل واتشاف محليًا (Node):**
- تراجعات تقرير حسن الاتلاتة اتصلحت واتأكدت بأرقام في `scripts/test-report-v107.mjs` (٢٣ فحص، كلهم PASS):
  ١) أمر شراء بـ`qty_boxes` كان ٤٠٠ — السبب كان في `src/validate.mjs` (كان بيقرا `qty_strips/qty` بس).
  ٢) الجرد: شيم محلي في `src/server.mjs` كان بيعمل جرد فاضي وللمالك بس — اتشال، والحزمة بتبني البنود وبتقبل المدير.
  ٣) الحضور: نفس الحكاية — الشيم كان بياخد `user_id/email` من الجسم (يسجل لغيره) وبيرفض الكاشير؛ اتشال والحزمة بتستخدم جلسة الموظف والـPIN.
  ٤) `paid_credit` من غير عميل → ٤٠٠ (كان ٥٠٠).
  ٥) `discount_percent` بتاع العروض بيتفلتر دلوقتي (٠–١٠٠ ورقم).
- الكود الواحد: `REQ2` (١٢ بايت / ٢٠ حرف) ثابت لنفس (جهاز السيرفر + المدة)؛ `parseRequest` لسه بيقبل `REQ1`. اختبارات `scripts/test-license.mjs` ٢٥/٢٥ (فيها ٨ فحوص جديدة للكود). الأداة `make-license.mjs` بتقبل REQ2 وتكتب «كود الاشتراك» في السجل والـCSV.
- السيرفر والأداة اتجربوا فعليًا بزوج مفاتيح اختبار في `/tmp/pdtest` (مفتاح ١٤٩ حرف، تحقق OK/DEVICE_MISMATCH، سجل فيه `requestCode`).

**اتكتب في التطبيق (محتاج CI عشان analyze/test):**
- شاشة القفل: كود واحد بس، الكروت الخمسة، والكود بيتحفظ محليًا لكل مدة (`LocalLicenseCache.rememberRequestCode`).
- شاشة الترخيص: كود الاشتراك للمدة الحالية + تبديل المدة، وشيل DC1/INS من الشاشات.
- بند ٨: عنوان السيرفر من غير `http://` بيتصلّح (في `root_gate`) ورسالة خطأ واضحة بدل الصمت.
- بند ٩: الكاشير مابيشوفش الإعدادات ولا لوحة المؤشرات (minRank ٣).
- بند ١١ (جزء): رسالة كلمة المرور ٦ حروف في كل حتة، دور المستخدم الحقيقي في السايدبار، «الرقم السري» بدل PIN، معرّف التثبيت بيفضل ظاهر على ويندوز.
- النسخة: 1.1.1+10 (pubspec، server VERSION، package.json، iss).

**فاضل:**
1. **توكن GitHub** (البيئة اتبنت من الأول؛ `/home/sandbox/.vault/...` مش موجود). من غير توكن مفيش push ولا CI ولا release.
2. `integration_test` + `test_driver` + `.github/workflows/emulator-e2e.yml` (الهارنس `scripts/emulator-harness.mjs` وزوج مفاتيح الاختبار `scripts/make-test-keypair.mjs` جاهزين).
3. CI: `flutter analyze` + الاختبارات (فيه اختبارات Dart لازم تتظبط: `local_lock_screen_test` اتحدّث، `manual_shots_test` اتحدّث — والباقي مش متأكد منه).
4. البنود اللي محتاجة تأكيد بالعين/اللقطة: «م.ج 0.00» المعكوسة، «(7) 1.0.7» المعكوسة، نقط الإرشاد في أول السطر، «الحد الأدنى للكود null» (مش لاقي مصدرها في الكود — محتاجة الشاشة نفسها)، بند ٦ (أرقام الربح)، بند ١٠ (الكاميرا/الإشعارات: مش معلنة في النسخة المحلية).
5. تحديث `docs/LICENSE-KEYS.md` و`APP-CHANGES.md` بالكود الواحد (اتكتبت بس محتاجة مراجعة بعد CI).

---

## ١) المهمة في سطر

بناء وصيانة **النسخة المحلية** من نظام صيدلية حسن: SQLite على جهاز الكاشير، سيرفر محلي على الشبكة، الأجهزة التانية بتزامن معاه، **من غير أي إنترنت**.

- الريبو: `github.com/h171hassan/pharmacy-desk` — **عام**، والفرع المحلي `master` بيتبعت لـ`main`.
- **ممنوع لمس** `pharmacy-native` (نسخة السحابة) ولا سيرفر/قاعدة السحابة. الشغل هنا بس.
- البرنامج **ما يعتمدش على الإنترنت** خالص.
- القاعدة: **إضافة فقط، ممنوع حذف** موجود، إلا اللي اتشال بقرار صريح من حسن (Firebase/Telegram/الإشعارات، شاشات السحابة، التحويلات بين الفروع، قائمة الروشتات).

---

## ٢) اللي خلص (كل حاجة متدفعة على `main`)

| الإصدار | الحالة |
|---|---|
| v1.0.6 → v1.0.7 → v1.0.8 | صدرت كـGitHub Releases. **حسن بيختبر v1.0.7 — متلمسهاش.** |
| **v1.1.0** | ✅ صدر: `v1.1.0-trial` — https://github.com/h171hassan/pharmacy-desk/releases/tag/v1.1.0-trial (٥ أصول، كلها بتتحمّل HTTP 206). versionName 1.1.0 · versionCode 2009. |

### v1.1.0 — اللي اتعمل بالتفصيل

**أ) فورمات المفتاح PHL2 (بمدة):** `src/license_v2.mjs`
- ٢٩ بايت payload + ٦٤ بايت توقيع = **٩٣ بايت = ١٤٩ حرف** Crockford.
- الحقول: `PHL` + key_id=1 + version=2 + علم دائم + كود الخطة (M/Q/H/Y/P) + serial ٣ بايت + nonce ٤ بايت + يوم الإصدار ٢ بايت + يوم الانتهاء ٣ بايت + هاش الجهاز ١٠ بايت.
- الصلاحية **آخر يوم الانتهاء نفسه** (٢٣:٥٩:٥٩) — زي ما اتوافق عليه.
- Ed25519 بنفس زوج المفاتيح القديم؛ المفتاح العام في `src/license.mjs` (`PUBLIC_KEY_B64`).
- نفس الملف فيه **كود الطلب** `buildRequest/parseRequest`: `REQ1` + هاش الجهاز (١٠ بايت) + خطة (١) + nonce (٢) + checksum (١) = ١٤ بايت = **٢٣ حرف بدون شرطات / ٣٣ بالشرطات** (`REQ1-MEPV-9BYB-40QM-660A-B7KK-MPR`). التصحيح ده مقبول من الأب: الكود لازم يحمل هاش الجهاز كامل فبقى ٢٣ مش ١٨.

**ب) السيرفر:** `src/license.mjs` + `src/server.mjs`
- التفعيل بيقبل PHL2 الأول وبعده PHL1 (المفتاح الدائم القديم).
- `requestCode(fingerprint, plan)` و `plans()`.
- مسارات جديدة: `GET /api/local/license/plans` · `GET /api/local/license/request?plan=M` · (موجود من قبل) `GET /api/local/license` · `GET /api/local/license/device-code` · `GET /api/local/license/install/:INS` · `POST /api/local/license/activate`.
- `GET /api/license/status` بقى بيرجّع الخطة الحقيقية من المفتاح (`plan`: monthly/quarterly/half_yearly/yearly/perpetual) + `expires_at` + `days_left` + `plan_label` + `perpetual` + `expired` (true لو المفتاح موجود ومنتهي).
- القفل عند انتهاء المفتاح = زي التجربة: `licensed=false` + `locked=true` + كل `/api/*` بترد **423**.
- حماية رجوع الساعة زي ما هي (٦ ساعات سماحية، `last_seen_at` في القاعدة والملف).

**ج) أداة إصدار المفاتيح:** `scripts/make-license.mjs` (اتكتبت من أول وجديد)
```
node scripts/make-license.mjs                      # وضع تفاعلي بلا وسائط
node scripts/make-license.mjs --request REQ1-… --pharmacy "اسم الصيدلية"
node scripts/make-license.mjs --device-code DC1-XXXX-XXXX-XXXX-XXXX --plan M --pharmacy "…"
node scripts/make-license.mjs --install-id INS-… --server http://127.0.0.1:8787 --plan Y --pharmacy "…"
node scripts/make-license.mjs --fingerprint "WINDOWS|…" --plan P --pharmacy "…"
node scripts/make-license.mjs --list            # كل المفاتيح + الإجمالي بالجنيه
node scripts/make-license.mjs --find "النور"    # بحث بالصيدلية/الجهاز/المسلسل/المفتاح
node scripts/make-license.mjs --export licenses/licenses.csv
```
- المفتاح الخاص بيتقرا من `PHARMADESK_LICENSE_KEY` أو `--key-file PATH`؛ الأداة بتتأكد إنه يطابق المفتاح العام المدموج قبل ما تطلّع أي مفتاح.
- فحص ذاتي قبل التسليم: التوقيع سليم + هاش الجهاز مطابق + الصلاحية بتتحسب صح.
- **الأسعار في الكود:** شهري ٥٠٠ · ربع ١٥٠٠ · نصف ٣٠٠٠ · سنوي ٦٠٠٠ · دائم ١٥٠٠٠ (`PLANS` في `src/license_v2.mjs`).

**د) السجل (append-only):** `<repo>/licenses/licenses.json` + `<repo>/licenses/licenses.csv`
- **مستثنى في `.gitignore`** (`licenses/`) — فيه بيانات عملاء، **مايتدفعش أبدًا**.
- بيرفض: مسلسل مستخدم، nonce مستخدم، مفتاح مطابق. المسلسل بيتزاد لوحده. الحفظ atomic (tmp + rename) وبيرفض أي حفظ بيقلّل عدد المفاتيح.
- الأب طلب **CSV محدّث بعد كل مفتاح حقيقي** يتبعتله (لأن البيئة ممكن تتمسح والسجل يضيع).
- نسخة احتياطية مقترحة: بعد كل مفتاح، انسخ المجلد بره الريبو (مثال `/workspace/licenses-backup/`).

**هـ) شاشات التطبيق (Flutter):**
- `app/lib/screens/local_lock_screen.dart`: كود الجهاز (DC1) + **٥ كروت مدة** بالاسم والسعر والأيام + كارت **كود الطلب** بزرار نسخ ونص «ابعت الكود ده للمالك…» + خانة المفتاح (١٤٩ حرف) + تفعيل + تحديث. الكروت بتيجي من `/api/local/license/plans` وفيها قائمة افتراضية لو السيرفر مش راد.
- `app/lib/features/settings/license_status_screen.dart`: كود الجهاز DC1 + معرّف التثبيت INS + الخطة + تاريخ الانتهاء + الأيام المتبقية (عن طريق `LicenseStatus.expiryLabel`).
- `app/lib/data/models.dart`: `planLabel` بيفهم quarterly/half_yearly/perpetual/local.
- `app/lib/data/api_client.dart` (`localLicenseStatus`): بياخد الخطة والانتهاء والأيام من المفتاح، و`expired` لما المفتاح يكون موجود ومنتهي.
- كل نص جديد له ترجمة في `app/lib/app/strings_en.dart` (اختبار `translation_coverage_test` بيرفض أي نص عربي من غير `tr/trf` أو من غير ترجمة).

**و) النسخة:** `app/pubspec.yaml` = `1.1.0+9` · `src/server.mjs` `VERSION = '1.1.0'` · `package.json` 1.1.0 · `installer/pharmadesk.iss` 1.1.0.

---

## ٣) الأدلة اللي اتجربت فعلًا (أرقام، مش كلام)

- **دورة كاملة بالأداة الحقيقية:** كود الجهاز من السيرفر `DC1-MEPV-9BYB-40QM-660A` → الأداة طلّعت مفتاح شهري ١٤٩ حرف → التفعيل 200 «شهري، ينتهي 2027-01-26، فاضل ٣١ يوم» → `/api/products` 200.
- **فحوص المفتاح:** جهازه = OK · جهاز تاني = DEVICE_MISMATCH · منتهي = EXPIRED · دائم = OK/perpetual · مفتاح متلاعب فيه = BAD_SIGNATURE.
- **منع التكرار:** ٣ محاولات مرفوضة (مسلسل مكرر / nonce مكرر / مفتاح مطابق).
- **القفل عند الانتهاء:** مفتاح سليم → 200؛ بعد انتهاء المفتاح + انتهاء التجربة → `licensed=false`، `locked=true`، `/api/products` = **423**؛ وشاشة الترخيص بتعرض `plan=monthly` و`expires=2026-12-25` و«منتهي».
- **اختبارات السيرفر:** `test-license` 17/17 · `test-features` 7/7 · `test-ops` 6/6 · `test-accounting` «all good».
- **CI:** analyze + 671 اختبار وحدة (٢ فشلوا في أول تشغيل واتصلحوا: ترجمة أسماء الخطط + scroll قبل الضغط على «تفعيل» في الاختبار) + لقطات الشاشات بتترسم.

### لقطات الشاشة (من CI، مجلد `manual-screenshots`)
`19_lock_expired` (كروت الخطط الخمسة) · `20_lock_typed` · `21_lock_rejected` · `22_lock_request_code` (خطة مختارة + كود الطلب) · `15_license_trial`.

---

## ٤) اللي فاضل — بالتفصيل

### المرحلة ج — تجربة الدورة الكاملة من جوه التطبيق (على جهاز/محاكي حقيقي)
1. تثبيت APK 1.1.0 على جهاز تجربة، وتخلي التجربة تخلص (أو تحط `trial_started_at` قديم في قاعدة البيانات).
2. من شاشة القفل: تختار خطة → تنسخ كود الطلب → تشوف إن الكود اتنسخ فعلًا.
3. تشغّل الأداة على جهاز المالك: `--request <الكود> --pharmacy "…"` → تاخد المفتاح.
4. تلصق المفتاح في التطبيق → التفعيل ينجح → `/api/products` يشتغل → شاشة الترخيص بتعرض DC1 + INS + الخطة + الانتهاء + الأيام.
5. تعيد تشغيل السيرفر والتطبيق → الترخيص فاضل شغّال.
6. تنتهي المدة (تحط مفتاح منتهي أو تستخدم مفتاح بتاريخ إصدار قديم) → التطبيق يقفل زي التجربة → كود طلب جديد يتولّد.
7. تثبت إن السجل رفض تكرار أي مفتاح، وتصدّر CSV وتبعته للأب.

### المرحلة د — الإصدار والتقرير
1. بناء أندرويد (3 APK لكل ABI) + ويندوز (المثبّت + النسخة المحمولة).
2. إنشاء Release باسم `v1.1.0-trial` بـ٥ أصول: ٣ APK + `PharmaDesk-Setup-1.1.0.exe` + `pharmadesk-windows-portable.zip`.
3. التأكد إن الأصول بتتحمّل (HTTP 206) وقراءة `versionName/versionCode` من الـAPK نفسه (سكربت `/tmp/verify/axml.py` بيقرا الـmanifest؛ لو مش موجود، اقرأه بـ`aapt` أو أعد بناء السكربت).
4. تقرير للأب بالمصري: اللينكات + الأحجام + الأرقام + «اللي ما اتعملش وليه» + اللقطات كمرفقات.

---

## ٥) حاجات مفتوحة / تحتاج قرار

- **سؤال معلّق لحسن:** «الحد الأدنى للكود = null» في الإعدادات — الأب اتبعت السؤال الساعة ١١:٠٨ ومفيش رد. **متسألوش تاني**؛ لما الرد يوصل يتصلح.
- v1.0.7 في إيد حسن للاختبار — أي إصلاح فيها يتعمل في نسخة جديدة، **مش في نفس الـrelease**.
- الأسعار دلوقتي في الكود (قرار الأب)؛ لو اتغيرت تتغير في `PLANS` في `src/license_v2.mjs` بس.

---

## ٦) معلومات حساسة وأماكنها (مهم جدًا)

| إيه | فين |
|---|---|
| GitHub token (fine-grained, repo واحد) | `/home/sandbox/.vault/github-fine-grained-pat-h171hassan-ef398b/password` |
| المفتاح الخاص للتوقيع (base64 seed 32 بايت) | `/workspace/secrets/pharmadesk-license-2026/private.b64` |
| نسخة احتياطية من المفتاح الخاص | `/workspace/pharmacy-desk-keys-backup/private.b64` (md5 `ead29d8a5aca33bfc2fdbfe96301cb94`) |
| نسخة مشفّرة من المفتاح الخاص **بره الريبو** (كانت جوه الريبو لحد ٣٠ ديسمبر، واتشالت — لسه في تاريخ الجيت) | `secrets/license-key.enc` (AES-256-GCM + scrypt، ٣٦٦ بايت) — بيفتح بـ`node scripts/decrypt-license-key.mjs` ومعاها passphrase من الـvault (عنصر `pharmadesk-5abb4c`، ٨ حروف — العنصر ده اتمسح من الـvault بعد الاستخدام، فلو محتاج العبارة اطلبها من الـvault تاني أو اسأل الأب). **المفتاح الخاص مايدخلش الريبو ولا الـAPK ولا الـexe بأي شكل غير مشفّر.** |
| السجل | `<repo>/licenses/licenses.json` + `licenses.csv` (مستثني في `.gitignore`) |

**قواعد أمان ثابتة:** قبل أي push شغّل `node scripts/check-secrets.mjs` (بيفحص الريبو + بيطابق `vendor/worker.js` مع `vendor/worker.sha256`). أي تعديل في `vendor/worker.js` لازم يتسجل في `vendor/PATCHES.md` والهاش يتختم من جديد.

---

## ٧) حالة البناء — v1.1.0 صدرت خلاص

- Workflow: `.github/workflows/build-android.yml` (`build-android`) — analyze + اختبارات + goldens + لقطات + ٣ APK لكل ABI. **manual dispatch بس.**
- Workflow: `.github/workflows/release-trial.yml` (`release-trial`) — تطبيق ويندوز + `node.exe` + مثبّت Inno Setup + zip محمول. **manual dispatch بس.**
- التشغيل بيدوي:
```bash
TOKEN=$(cat /home/sandbox/.vault/github-fine-grained-pat-h171hassan-ef398b/password)
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/h171hassan/pharmacy-desk/actions/workflows/build-android.yml/dispatches -d '{"ref":"main"}'
```
### الإصدار الحالي (مرجع)

- Release: **`v1.1.0-trial`** (id 499452930) على commit `bfb8df9` من `main`، prerelease.
- الأصول: ٣ APK (`app-arm64-v8a` ٢٦.٤ ميجا · `app-armeabi-v7a` ٢٤.٩ · `app-x86_64` ٢٧.٨) + `PharmaDesk-Setup-1.1.0.exe` (٣٥.٩) + `pharmadesk-windows-portable.zip` (٥٢.٠).
- التشغيلات الناجحة: build-android `52097124626` · release-trial `52097925961`.
- اللقطات النهائية: `19_lock_expired` (كروت الخطط) · `22_lock_request_code` (خطة مختارة + كود الطلب) · `23_license_monthly` (شاشة الترخيص بمفتاح شهري).

---

## ٨) البيئة والاختبارات (تشغيل محلي)

- **مفيش Flutter محلي** — أي `flutter analyze/test/build` لازم يمشي على GitHub Actions. (Node 22 موجود محليًا لتشغيل السيرفر والأداة والاختبارات.)
- تجهيز قاعدة اختبار للسيرفر:
```bash
mkdir -p /tmp/pd/data && echo '{"dataDir":"/tmp/pd/data","port":8899}' > /tmp/pd/config.json
PHARMADESK_CONFIG=/tmp/pd/config.json node scripts/init-db.mjs
PHARMADESK_CONFIG=/tmp/pd/config.json node scripts/test-license.mjs      # 17/17
PHARMADESK_CONFIG=/tmp/pd/config.json node scripts/test-features.mjs     # 7/7
PHARMADESK_CONFIG=/tmp/pd/config.json node scripts/test-ops.mjs          # 6/6
PHARMADESK_CONFIG=/tmp/pd/config.json node scripts/test-accounting.mjs   # all good
```
- جهاز الاختبار الثابت: بصمة `TEST-DEVICE-001` = كود جهاز `DC1-MEPV-9BYB-40QM-660A`.
- السيرفر المحلي بيقرا `PHARMADESK_CONFIG` و`PHARMADESK_FINGERPRINT`.

---

## ٩) عادات لازم تلتزم بيها في الشغل مع الأب

1. تقارير **بالمصري**، بأرقام حقيقية، و«اللي ما اتعملش وليه» مذكور صريح.
2. **مفيش ادعاء من غير تجربة**: كل اختبار لازم يتشغّل والأرقام تتكتب. لقطة شاشة من بناء قديم = تقرير مرفوض.
3. **إثبات بالبكسل** لأي تعديل واجهة: افتح الصورة واتأكد إن اللي قلته ظاهر فعلًا.
4. **تقارير على مراحل** — مش في الآخر بس.
5. الأب هو اللي بيكلم حسن. الوكيل **مايبعتش لحسن** ولا يعمل release باسمه من غير موافقة.
6. أي حاجة مالية/سعرية أو تغيير في صلاحيات محتاج موافقة صريحة من حسن عبر الأب.
