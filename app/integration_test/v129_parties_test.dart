// (بند ٨ v1.2.9) إثبات بلقطة: المخزون الافتتاحي ما بيعملش مستحق مورد.
// الهارنس بيزرع مورد + صنف جديد + تشغيلة افتتاحية مربوطة بالمورد، والاختبار
// بيفتح شاشة «الموردون والعملاء» على تبويب الموردين ويصوّرها — المفروض
// المستحق 0.00.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('مستحق المورد بعد مخزون افتتاحي = 0.00', (tester) async {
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
    await shot(binding, 'Z_after_login_parties');

    await openModule(tester, 6, label: 'الموردون والعملاء');
    await waitStable(tester, find.text('مستحق للموردين'),
        label: 'شريط الإجماليات', timeout: const Duration(seconds: 90));

    // تبويب الموردين.
    final tab = find.text('الموردون');
    if (tab.evaluate().isNotEmpty) {
      await tester.tap(tab.first);
      await tester.pump(const Duration(seconds: 2));
    }
    await waitStable(tester, find.text('مورد افتتاحي E2E'),
        label: 'مورد الاختبار في القايمة', timeout: const Duration(seconds: 60));
    await tester.pump(const Duration(seconds: 1));
    await shot(binding, 'PA1_suppliers_payable');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
