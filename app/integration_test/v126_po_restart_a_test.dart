// (بند ٢ v1.2.6) الجزء الأول: إنشاء أمر شراء من الواجهة وحفظه.
// الملف التاني (v126_po_restart_b) بيفتح التطبيق من جديد (عملية جديدة) ويتأكد
// إن القايمة فيها صف واحد بس — مش ٣ صفوف كاش قديم.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('إنشاء أمر شراء وحفظه', (tester) async {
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
    // لقطة تشخيصية: لو الشاشة الرئيسية ما ظهرتش، الصورة دي بتورينا فين وقفنا.
    await shot(binding, 'Z_after_login_po_a');

    await waitStable(tester, find.byKey(const ValueKey('module-17')),
        label: 'الرئيسية وأوامر الشراء', timeout: const Duration(seconds: 180));
    await tester.ensureVisible(find.byKey(const ValueKey('module-17')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('module-17')));
    await waitStable(tester, find.text('أمر شراء جديد'),
        label: 'شاشة أوامر الشراء', timeout: const Duration(seconds: 90));

    await tester.tap(find.text('أمر شراء جديد'));
    await waitStable(tester, find.byKey(const ValueKey('po-search')),
        label: 'نموذج أمر الشراء', timeout: const Duration(seconds: 45));

    const name = 'E2E صنف مبيع';
    await tester.enterText(find.byKey(const ValueKey('po-search')), name);
    await tester.pump(const Duration(milliseconds: 600));
    await tester.tap(find.text(name).last);
    await tester.pump(const Duration(milliseconds: 400));

    final qty = find.byKey(const ValueKey('po-qty-0'));
    expect(qty, findsOneWidget, reason: 'سطر الصنف اتضاف');
    await tester.enterText(qty, '4');
    await hideKeyboard(tester);
    await tester.pump(const Duration(milliseconds: 400));

    final save = find.byKey(const ValueKey('po-save'));
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pump(const Duration(milliseconds: 600));
    await tester.tap(find.widgetWithText(FilledButton, 'إرسال'));
    await tester.pump(const Duration(seconds: 3));

    await waitStable(tester, find.text('أوامر الشراء'),
        label: 'رجوع لقايمة أوامر الشراء', timeout: const Duration(seconds: 30));
    await shot(binding, 'PO1_saved_before_restart');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
