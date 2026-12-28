// (بند ٧ v1.2.4) الكاشير لما بيحاول يعمل مرتجع: لازم تظهرله رسالة عربي واضحة
// بتقول إن المرتجع محتاج دور أعلى — بدل ما الزرار يختفي أو الرسالة تضيع.
//
// الاختبار بيدخل بحساب كاشير حقيقي (الهارنس عمله في /seed-cashier)، بيفتح
// الفواتير، بيفتح فاتورة، بيدوس «مرتجع»، وبيصوّر الرسالة.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

const String cashierEmail = 'cashier@e2e.local';
const String cashierPassword =
    String.fromEnvironment('E2E_CASHIER_PASSWORD', defaultValue: 'CashierE2E1234');

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('الكاشير بيشوف رسالة رفض المرتجع', (tester) async {
    final shotFailures = <String>[];
    onShotFailure = shotFailures.add;
    try {
      await binding.convertFlutterSurfaceToImage();
    } catch (e) {
      shotFailures.add('convertFlutterSurfaceToImage: $e');
    }

    final last = await harness('/last-sale');
    final code = (last['code'] ?? '').toString().trim();
    expect(code, isNotEmpty, reason: 'الهارنس مرجّعش رقم فاتورة: $last');

    app.main();
    await pickRoleIfAsked(tester, binding);

    await waitStable(tester, find.byKey(const ValueKey('login-email')),
        label: 'شاشة الدخول', timeout: const Duration(seconds: 90));
    await tester.enterText(find.byKey(const ValueKey('login-email')), cashierEmail);
    await tester.enterText(find.byKey(const ValueKey('login-password')), cashierPassword);
    await hideKeyboard(tester);
    await tester.ensureVisible(find.byKey(const ValueKey('login-submit')));
    await tester.tap(find.byKey(const ValueKey('login-submit')));

    await waitStable(tester, find.byKey(const ValueKey('module-4')),
        label: 'الرئيسية والفواتير (كاشير)', timeout: const Duration(seconds: 120));
    await tester.ensureVisible(find.byKey(const ValueKey('module-4')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('module-4')));

    await waitFor(tester, find.text(code),
        label: 'الفاتورة $code في القايمة', timeout: const Duration(seconds: 90));
    await tester.tap(find.text(code));

    // زرار المرتجع ظاهر للكاشير (مش مخفي) — دي كانت نص المشكلة.
    await waitStable(tester, find.byKey(const ValueKey('invoice-return')),
        label: 'زرار المرتجع للكاشير', timeout: const Duration(seconds: 60));
    await shot(binding, 'C1_cashier_return_button');

    await tester.tap(find.byKey(const ValueKey('invoice-return')));
    await tester.pump(const Duration(milliseconds: 900));

    final texts = await visibleTexts(tester);
    final rejected = texts.any((t) => t.contains('محتاج دور') || t.contains('صلاحية'));
    await shot(binding, 'C2_cashier_rejected');
    expect(rejected, isTrue, reason: 'مفيش رسالة رفض واضحة للكاشير: $texts');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
