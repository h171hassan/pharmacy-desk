# تغييرات التطبيق (Flutter) للنسخة المحلية

دي القائمة الدقيقة اللي التطبيق محتاجها عشان يشتغل محلي. مفيش Dart SDK على جهاز التنفيذ، فالملف ده هو التسليم للمرحلة الجاية، والمكان الطبيعي `app/`.

## ١. عنوان السيرفر والاكتشاف
- `lib/app/app_config.dart`: الافتراضي يبقى عنوان محلي (مثال `http://192.168.1.10:8787`)، ومفيش `legacyBaseUrls` بتاعت السحابة.
- شاشة التفعيل: خانة عنوان السيرفر تبقى أول حاجة، مع زرار «ابحث على الشبكة» يستخدم بث UDP على البورت 47801 بالنص `PHARMADESK_DISCOVER_V1`، ويقرا الرد `{app, port, name, version}` ويحط العنوان `http://<ip>:<port>`.
- مسار يدوي دايماً موجود لو البث اتمنع من الراوتر.

## ٢. أندرويد: السماح بـHTTP على الشبكة المحلية
- `android/app/src/main/res/xml/network_security_config.xml` جديد:
  ```xml
  <network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <domain-config cleartextTrafficPermitted="true">
      <domain includeSubdomains="false">192.168.0.0</domain>
    </domain-config>
  </network-security-config>
  ```
  (الأفضل: `cleartextTrafficPermitted="true"` على `base-config` مع `android:usesCleartextTraffic="true"`، لأن عناوين الشبكة المحلية مش نطاقات ثابتة.)
- `AndroidManifest.xml`: `android:networkSecurityConfig="@xml/network_security_config"`.
- بدون كده أي طلب لسيرفر محلي بيتمنع من أندرويد ٩ وطالع.

## ٣. إزالة السحابة
- شيل `firebase_core`, `firebase_messaging`, `flutter_local_notifications`, `local_notifier` من `pubspec.yaml`، و`google-services.json`، و`PushService`، و`push_router`.
- شيل شاشات: تليجرام، الطلبات الأونلاين، الروشتات، المالك العام، المستأجرين.
- `UpdateService`: بدل `/api/app/version` يقرا `/health` ويقارن `version`، أو يتشال في أول إصدار.

## ٤. الترخيص
- `lib/data/license_key.dart` (PHARM2) يتشال، ويتحط `license_verifier.dart` من حزمة فريق الترخيص زي ما هو.
- شاشة القفل: كود الجهاز من `deviceCodeFromFingerprint`، خانة المفتاح، رسائل `RESULT_MESSAGE`، رقم الدعم.

### كود الجهاز في شاشة التفعيل/القفل (طلب حسن، ٢٦ ديسمبر)
- الكود في **مربع واضح** لوحده، بخلفية مميزة وحدود، مش نص سايب في وسط الشاشة.
- جنبه **زرار «نسخ»** ينسخ الكود بضغطة، ويأكد النسخ (SnackBar «اتنسخ») من غير ما يغيّر الشاشة.
- **خط كبير ومقروء** (٢٠–٢٤ على الأقل، monospace لو متاح) و`FittedBox` أو `AutoSizeText` عشان الكود يفضل سطر واحد على أضيق عرض (٣٢٠).
- **ممنوع يتقطع سطرين**: `maxLines: 1` مع تصغير تلقائي، وممنوع `…` في النص.
- الكود نفسه يتعرض بالشكل اللي في المواصفة: `DC1-XXXX-XXXX-XXXX-XXXX`.
- نفس المربع والزرار يفضلوا ظاهرين في شاشة القفل بعد انتهاء التجربة، ومعاهم رقم الدعم 01206705729.
- البصمة: ويندوز `reg query HKLM\SOFTWARE\Microsoft\Cryptography /v MachineGuid`، أندرويد `Settings.Secure.ANDROID_ID` + `Build.MANUFACTURER`/`MODEL` عبر MethodChannel.
- حالة الترخيص من `/api/local/license`، والتخزين المحلي لـ«آخر تحقق» مع مهلة ٧ أيام (قرار حسن).

## ٥. أول تشغيل
- بدل شاشة اختيار الصيدلية من دليل: شاشة إعداد بتنده `POST /api/local/setup` (اسم الصيدلية، الفرع، اسم المالك، البريد، كلمة السر)، وبعدها دخول عادي.

## ٦. المزامنة
- مفيش تغيير في `SyncEngine`: نفس outbox ونفس since. المطلوب بس إن `NetStatus` تتعامل مع «السيرفر مش موجود» كحالة عادية، والطابور يفضل مستني.

## سحب الفواتير والمرتجعات بين الأجهزة (٢٦ ديسمبر)

قبل كده كل جهاز كان بيرفع فواتيره للسيرفر وخلاص: الفاتورة تفضل على الجهاز اللي
عملها، ومحدش يقدر يعمل عليها مرتجع من جهاز تاني. دلوقتي فيه سحب تفاضلي:

- **السيرفر**: `db/sync_changes_invoices.sql` بيضيف تريجرز على `sales`,
  `sale_items`, `returns`, `return_items` بتكتب في `sync_changes`. وعند أول
  تشغيل (`ensureInvoiceSync`) التريجرز بتتركّب والفواتير القديمة بتتسجّل مرة
  واحدة، فجهاز جديد بيشوف كل حاجة.
- **المسار**: `GET /api/local/pull/invoices?since=<cursor>&limit=200` بيرجّع
  الفواتير كاملة بسطورها + المرتجعات بسطورها + `deleted_ids` + `next_since`.
  المؤشر `at|tbl|row_id` على سجل التغيير.
- **التطبيق**: `lib/data/invoice_sync.dart` بيسحب وبيعمل upsert بمفتاح
  `server_id` (وبيربط الفاتورة المحلية اللي اترفعت عن طريق `client_uuid` بدل
  ما يعمل نسخة تانية)، وبيحوّل معرّفات الأصناف/التشغيلات/العملاء لمعرّفات
  محلية. شغال جوه `AutoSync.pullNow` بعد سحب الكتالوج، وبيتندّه أول ما شاشة
  الفواتير تفتح.
- **المخزون**: السحب مابيلمسش `products` ولا `batches`. الخصم بيحصل على
  السيرفر وقت البيع، والجهاز بياخد الرصيد الجديد من سحب الأصناف/التشغيلات.
  (اختبار `test-invoice-pull.mjs` بيثبت إن رصيد التشغيلة على الجهاز التاني
  مابيتغيّرش بالسحب.)
- **الإجماليات**: قائمة الفواتير وإجماليها بتتقرا من القاعدة المحلية، فبعد
  السحب بتبقى شاملة كل الأجهزة.

## v1.1.0 — شاشات الترخيص بمدة (PHL2)
- **شاشة القفل** (`lib/screens/local_lock_screen.dart`): بعد كارت كود الجهاز بقى فيه قسم «اختار مدة الترخيص» — ٥ كروت (`ValueKey('lock-plan-M')` … `lock-plan-P`) بالاسم والسعر والأيام. اختيار كارت بينادي `GET /api/local/license/request?plan=<code>` وبيعرض كارت «كود الطلب» (`ValueKey('lock-request-code')`) بزرار نسخ (`lock-copy-request`) ونص «ابعت الكود ده للمالك…». الخطط بتيجي من `GET /api/local/license/plans` وفيها قائمة افتراضية لو السيرفر مش راد.
- **شاشة الترخيص** (`lib/features/settings/license_status_screen.dart`): بتعرض الخطة وتاريخ الانتهاء مع الأيام المتبقية عن طريق `LicenseStatus.expiryLabel`، جنب DC1 وINS.
- **الموديل** (`lib/data/models.dart`): `planLabel` بيفهم `quarterly` / `half_yearly` / `perpetual` / `local`.
- **عميل الـAPI** (`lib/data/api_client.dart` → `localLicenseStatus`): الخطة والانتهاء والأيام بتتاخد من المفتاح، و`expired` بيتحدد لما المفتاح موجود ومنتهي.
- **الترجمة**: كل نص جديد له مدخل في `lib/app/strings_en.dart` (اختبار التغطية بيرفض غير كده).
- **النسخة**: `1.1.0+9`.
