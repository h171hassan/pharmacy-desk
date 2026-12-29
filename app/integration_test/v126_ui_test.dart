// (بند ٦ v1.2.6) لقطات تثبت إصلاحين في الواجهة:
//  ١) نظام أرقام واحد (لاتيني) — شاشة المخزون فيها كميات وأسعار وتواريخ.
//  ٢) العناوين العائمة في الحقول مش مقصوصة — فورم أمر الشراء.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('أرقام موحّدة وعناوين حقول كاملة', (tester) async {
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
    await shot(binding, 'Z_after_login_ui');

    await waitStable(tester, find.byKey(const ValueKey('module-5')),
        label: 'الرئيسية والمخزون', timeout: const Duration(seconds: 180));
    await tester.ensureVisible(find.byKey(const ValueKey('module-5')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('module-5')));

    // ---- شاشة المخزون: كميات وأسعار ----
    await waitStable(tester, find.text('E2E صنف مبيع'),
        label: 'قايمة المخزون', timeout: const Duration(seconds: 120));
    await tester.pump(const Duration(seconds: 1));
    await shot(binding, 'N1_inventory_numbers');

    // ---- فورم أمر الشراء: حقول بعناوين ----
    await tester.binding.handlePopRoute();
    await tester.pump(const Duration(milliseconds: 800));
    await waitStable(tester, find.byKey(const ValueKey('module-17')),
        label: 'الرئيسية وأوامر الشراء', timeout: const Duration(seconds: 120));
    await tester.ensureVisible(find.byKey(const ValueKey('module-17')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('module-17')));
    await waitStable(tester, find.text('أمر شراء جديد'),
        label: 'شاشة أوامر الشراء', timeout: const Duration(seconds: 60));
    await tester.ensureVisible(find.text('أمر شراء جديد'));
    await tester.pump(const Duration(milliseconds: 500));
    await tester.tap(find.text('أمر شراء جديد'));
    await waitStable(tester, find.byKey(const ValueKey('po-search')),
        label: 'نموذج أمر الشراء', timeout: const Duration(seconds: 90));
    await tester.pump(const Duration(seconds: 1));
    await shot(binding, 'N2_po_form_labels');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
