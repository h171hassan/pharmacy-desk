// (بند ٨ v1.2.4) إيصال الكاشير لازم يطبع **اسم الصيدلية** من الإعدادات/الترخيص،
// مش الاسم العام «نظام الصيدلية».
//
// الاختبار بيدخل كمالك، بيفتح الكاشير، بيبحث عن الصنف اللي الهارنس زرعه،
// بيضيفه، بيدفع، وبيصوّر الإيصال اللي ظهر بعد البيع.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('إيصال الكاشير فيه اسم الصيدلية', (tester) async {
    final shotFailures = <String>[];
    onShotFailure = shotFailures.add;
    try {
      await binding.convertFlutterSurfaceToImage();
    } catch (e) {
      shotFailures.add('convertFlutterSurfaceToImage: $e');
    }

    app.main();
    await pickRoleIfAsked(tester, binding);

    await waitStable(tester, find.byKey(const ValueKey('login-email')),
        label: 'شاشة الدخول', timeout: const Duration(seconds: 90));
    await tester.enterText(find.byKey(const ValueKey('login-email')), e2eEmail);
    await tester.enterText(find.byKey(const ValueKey('login-password')), e2ePassword);
    await hideKeyboard(tester);
    await tester.ensureVisible(find.byKey(const ValueKey('login-submit')));
    await tester.tap(find.byKey(const ValueKey('login-submit')));

    // ---- الرئيسية → الكاشير (module-3) ----
    await waitStable(tester, find.byKey(const ValueKey('module-3')),
        label: 'الرئيسية والكاشير', timeout: const Duration(seconds: 120));
    await tester.ensureVisible(find.byKey(const ValueKey('module-3')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('module-3')));

    await waitStable(tester, find.byKey(const ValueKey('pos-search')),
        label: 'شاشة الكاشير', timeout: const Duration(seconds: 90));

    // الصنف اللي زرعه الهارنس (نفس اللي في /seed-sales).
    const name = 'E2E صنف مبيع';
    await tester.enterText(find.byKey(const ValueKey('pos-search')), name);
    await tester.pump(const Duration(milliseconds: 1200));
    await waitFor(tester, find.text(name), label: 'نتيجة البحث في الكاشير');
    await shot(binding, 'S1_pos_search');

    await tester.tap(find.text(name).last);
    await tester.pump(const Duration(milliseconds: 900));
    await hideKeyboard(tester);

    // ---- الدفع ----
    final payButton = find.widgetWithText(FilledButton, 'الدفع');
    await waitStable(tester, payButton, label: 'زرار الدفع');
    await tester.ensureVisible(payButton);
    await tester.tap(payButton);
    await waitStable(tester, find.byKey(const ValueKey('pay-confirm')),
        label: 'شيت الدفع', timeout: const Duration(seconds: 45));
    await shot(binding, 'S2_pay_sheet');
    // المدفوع بيتساوى مع الإجمالي تلقائيًا — بنأكد على طول.
    await tester.tap(find.byKey(const ValueKey('pay-confirm')));

    // ---- الإيصال ----
    await waitFor(tester, find.textContaining('فاتورة'),
        label: 'الإيصال بعد البيع', timeout: const Duration(seconds: 90));
    await tester.pump(const Duration(milliseconds: 1200));
    await shot(binding, 'S3_pos_receipt');

    final texts = await visibleTexts(tester);
    expect(texts.any((t) => t.contains('صيدلية الاختبار')), isTrue,
        reason: 'اسم الصيدلية مش في الإيصال: $texts');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
