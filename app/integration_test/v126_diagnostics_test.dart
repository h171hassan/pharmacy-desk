// (بند ١/٢ v1.2.6) **إثبات بلقطة من التطبيق شغال على المحاكي**:
// شاشة «تشخيص المزامنة» بتفتح من الأدوات، بتقرا أرقام الجهاز والسيرفر،
// وبتعمل سحب كامل جديد — وبنصوّرها وهي فيها الأرقام.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('شاشة تشخيص المزامنة بتعرض أرقام الجهاز والسيرفر', (tester) async {
    final shotFailures = <String>[];
    onShotFailure = shotFailures.add;
    try {
      await binding.convertFlutterSurfaceToImage();
    } catch (e) {
      shotFailures.add('convertFlutterSurfaceToImage: $e');
    }

    app.main();
    await pickRoleIfAsked(tester, binding);
    await ensureLoggedIn(tester, email: e2eEmail, password: e2ePassword);

    // ---- الرئيسية → الأدوات (module-16) ----
    await waitStable(tester, find.byKey(const ValueKey('module-16')),
        label: 'الرئيسية والأدوات', timeout: const Duration(seconds: 180));
    await tester.ensureVisible(find.byKey(const ValueKey('module-16')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('module-16')));

    await waitStable(tester, find.text('افتح التشخيص'),
        label: 'شاشة الأدوات', timeout: const Duration(seconds: 90));
    await tester.ensureVisible(find.text('افتح التشخيص'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.text('افتح التشخيص'));

    // ---- شاشة التشخيص: أول قراءة بتتم لوحدها ----
    await waitStable(tester, find.text('إجمالي الشرائط'),
        label: 'شاشة التشخيص', timeout: const Duration(seconds: 60));
    // بنستنى القراءة تخلص (مؤشر التحميل بيختفي) وبعدين نضغط «تشغيل تاني»
    // عشان اللقطة تبقى بعد سحب كامل جديد مش على أرقام قديمة.
    await tester.pump(const Duration(seconds: 3));
    final again = find.text('تشغيل تاني');
    await tester.ensureVisible(again);
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(again);
    await tester.pump(const Duration(seconds: 1));
    await waitStable(tester, find.text('إجمالي الشرائط'),
        label: 'التشخيص بعد إعادة التشغيل', timeout: const Duration(seconds: 90));
    await tester.pump(const Duration(seconds: 2));
    await shot(binding, 'D1_diagnostics');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
