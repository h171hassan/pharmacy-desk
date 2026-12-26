# تثبيت النسخة المحلية (ويندوز)

## اللي محتاجه
- جهاز ويندوز واحد (جهاز الكاشير) يشتغل كسيرفر، والأجهزة التانية على نفس الشبكة.
- مفيش إنترنت، ومفيش تثبيت Node على جهاز الصيدلية: الحزمة فيها `node\node.exe`.

## بناء الحزمة (على جهاز المطوّر)
```powershell
node installer\build-package.mjs --node-exe "C:\Program Files\nodejs\node.exe"
```
الناتج: `dist\pharmadesk-<version>\` — انسخه على فلاشة.

## المثبّت (الطريقة العادية)
دوس دبل كليك على `PharmaDesk-Setup-<version>.exe` → Next → Install → Finish. مفيش أوامر.

**تحذير SmartScreen:** المثبّت مش موقّع بشهادة تجارية، فويندوز ممكن يقول
«Windows protected your PC». اضغط **More info** ثم **Run anyway** — ده متوقع،
والملف من عندنا. (التوقيع بشهادة مدفوعة بيشيل التحذير، ومش ضروري للتجربة.)

اللي بيعمله: نسخ الملفات + node.exe جوه `C:\Program Files\PharmaDesk`، مجلد
البيانات `C:\PharmaDeskData`، فتح 8787/TCP و47801/UDP (Private + Domain)، مهمة
مجدولة «PharmaDesk Server» تشتغل مع بدء التشغيل، واختصارات في قائمة ابدأ وسطح
المكتب، ومدخل في «إضافة وإزالة البرامج».

**إلغاء التثبيت بيسأل** إذا كنت عايز تمسح البيانات كمان — لو اخترت «لا» (الافتراضي
في السؤال)، `C:\PharmaDeskData` بيفضل زي ما هو.

## التثبيت بالسكربت (لو المثبّت ما اشتغلش، PowerShell كمسؤول)
```powershell
powershell -ExecutionPolicy Bypass -File install.ps1
```
بيعمل: نسخ إلى `C:\PharmaDesk`، قاعدة البيانات في `C:\PharmaDeskData`،
فتح 8787/TCP و47801/UDP على الشبكة الخاصة، وتسجيل السيرفر يشتغل مع بدء التشغيل
(مهمة مجدولة باسم `PharmaDesk Server`، بترجع تشتغل لو وقعت).

## أول تشغيل
1. افتح `http://localhost:8787/health` — لازم يرجّع `ok: true`.
2. من تطبيق PharmaDesk على أي جهاز: شاشة التفعيل → «ابحث على الشبكة» → اختار السيرفر.
3. التجربة ١٤ يوم. بعدها شاشة القفل بتعرض كود الجهاز وزرار «نسخ» — ابعته للمالك
   وهو يرجّعلك مفتاح التفعيل الدائم.

## الصيانة
- نسخة احتياطية يومية تلقائية جوه `C:\PharmaDeskData\backups` (بتحتفظ بآخر ١٤،
  وفيها **قاعدتين**: `pharmacy.db` و`files.db` بتاع المرفقات).
- استرجاع نسخة (والسيرفر واقف):
  ```powershell
  Stop-ScheduledTask -TaskName "PharmaDesk Server"
  & "C:\PharmaDesk\node\node.exe" "C:\PharmaDesk\scripts\restore.mjs" --list
  & "C:\PharmaDesk\node\node.exe" "C:\PharmaDesk\scripts\restore.mjs" --backup "C:\PharmaDeskData\backups\pharmadesk_backup_YYYYMMDD_HHMMSS.db"
  Start-ScheduledTask -TaskName "PharmaDesk Server"
  ```
  الاسترجاع بياخد نسخة أمان من الحالة القديمة قبل ما يكتب (`pharmadesk_prerestore_*.db`).
- اللوج: `C:\PharmaDeskData\logs\server-YYYYMMDD.log` (بيدور كل ٥ ميجا، بيحتفظ بآخر ٥ ملفات).
- إلغاء التثبيت بالسكربت: `powershell -ExecutionPolicy Bypass -File uninstall.ps1`
  (بيشيل المهمة والبورتات، وبيسيب البيانات زي ما هي؛ `-RemoveData` بيمسحها).
- التشخيص: `http://localhost:8787/api/local/diagnostics`
