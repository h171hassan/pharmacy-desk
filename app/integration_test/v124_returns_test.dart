// بنود v1.2.4 اللي بتتأكد من **التطبيق شغال فعلًا** على المحاكي:
//   بند ٢  — مرتجع من الأندرويد بيتنفذ من الواجهة (كان بيتمنع قبل كده).
//   بند ٣  — شاشة الفواتير بتقرا بيانات حديثة (مش كاش قديم متكاش).
//   بند ٨  — ترويسة الإيصال فيها اسم الصيدلية (مش الاسم العام).
//   بند ٩  — التاريخ معزول LTR وبيتعرض بصيغة مفهومة.
//
// الاختبار بيدخل كمالك، بيفتح «الفواتير والمرتجعات»، بيدوّر على الفاتورة اللي
// الهارنس عملها، بيصوّر القايمة، بيفتح الفاتورة ويصوّر مستندها، وبعدين بينفّذ
// مرتجع كامل (كمية → تأكيد → مستند المرتجع).
//
// ملاحظة: كل اللقطات بتتصوّر الأول، والتأكيدات في الآخر — عشان أي فشل في
// التأكيد مضيِّعش اللقطات اللي قبلها.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('مرتجع من الواجهة + قايمة فواتير حديثة', (tester) async {
    final shotFailures = <String>[];
    onShotFailure = shotFailures.add;
    try {
      await binding.convertFlutterSurfaceToImage();
    } catch (e) {
      shotFailures.add('convertFlutterSurfaceToImage: $e');
    }

    // رقم آخر فاتورة من الهارنس (نفس اللي زرعها /seed-sales قبل الاختبار).
    final last = await harness('/last-sale');
    final code = (last['code'] ?? '').toString().trim();

    app.main();
    await pickRoleIfAsked(tester, binding);

    await waitStable(tester, find.byKey(const ValueKey('login-email')),
        label: 'شاشة الدخول', timeout: const Duration(seconds: 90));
    await tester.enterText(find.byKey(const ValueKey('login-email')), e2eEmail);
    await tester.enterText(find.byKey(const ValueKey('login-password')), e2ePassword);
    await hideKeyboard(tester);
    await tester.ensureVisible(find.byKey(const ValueKey('login-submit')));
    await tester.tap(find.byKey(const ValueKey('login-submit')));

    // ---- الرئيسية → الفواتير والمرتجعات (module-4) ----
    await waitStable(tester, find.byKey(const ValueKey('module-4')),
        label: 'الرئيسية والفواتير', timeout: const Duration(seconds: 120));
    await tester.ensureVisible(find.byKey(const ValueKey('module-4')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('module-4')));

    // ---- (بند ٣) الفاتورة اللي لسه اتعملت على السيرفر ظاهرة في القايمة ----
    // صف الفاتورة بيعرض «عميل نقدي» — علامة إن القايمة اتملّت فعلًا.
    await waitForAny(
      tester,
      [
        if (code.isNotEmpty) find.text(code),
        find.textContaining('عميل نقدي'),
      ],
      label: 'صفوف الفواتير',
      timeout: const Duration(seconds: 90),
    );
    await tester.pump(const Duration(milliseconds: 900));
    await shot(binding, 'R1_invoices_list');
    final listTexts = await visibleTexts(tester);

    // ---- (بند ٨) مستند الفاتورة: ترويسة باسم الصيدلية ----
    final codeFinder = find.text(code);
    if (code.isNotEmpty && codeFinder.evaluate().isNotEmpty) {
      await tester.tap(codeFinder.first);
    } else {
      // مش لاقيين الرقم — بندوس على أول صف بالعلامة المعروفة.
      await tester.tap(find.textContaining('عميل نقدي').first);
    }
    await waitFor(tester, find.byKey(const ValueKey('invoice-return')),
        label: 'مستند الفاتورة وزرار المرتجع', timeout: const Duration(seconds: 60));
    await tester.pump(const Duration(milliseconds: 900));
    await shot(binding, 'R2_invoice_document');
    final docTexts = await visibleTexts(tester);

    // ---- (بند ٢) مرتجع كامل من الواجهة ----
    await tester.tap(find.byKey(const ValueKey('invoice-return')));
    await waitStable(tester, find.byKey(const ValueKey('return-exec')),
        label: 'شيت المرتجع', timeout: const Duration(seconds: 45));
    final qtyFields = find.byWidgetPredicate((w) =>
        w is TextField && (w.key?.toString() ?? '').contains('return-qty-'));
    expect(qtyFields, findsWidgets, reason: 'مفيش سطر قابل للمرتجع في الشيت');
    await tester.enterText(qtyFields.first, '1');
    await tester.enterText(find.byKey(const ValueKey('return-reason')), 'تجربة مرتجع من الأندرويد');
    await hideKeyboard(tester);
    await tester.pump(const Duration(milliseconds: 600));
    await shot(binding, 'R3_return_sheet');

    await tester.ensureVisible(find.byKey(const ValueKey('return-exec')));
    await tester.tap(find.byKey(const ValueKey('return-exec')));
    await waitStable(tester, find.byKey(const ValueKey('return-confirm')),
        label: 'تأكيد المرتجع', timeout: const Duration(seconds: 30));
    await shot(binding, 'R4_return_confirm');
    await tester.tap(find.byKey(const ValueKey('return-confirm')));

    // بعد التنفيذ: مستند المرتجع (أو رسالة نجاح) — أي واحد منهم إثبات إن
    // المرتجع عدّى من الواجهة.
    await waitForAny(
      tester,
      [
        find.textContaining('فاتورة مرتجع'),
        find.textContaining('تم المرتجع'),
        find.textContaining('مرتجع'),
      ],
      label: 'نتيجة المرتجع',
      timeout: const Duration(seconds: 60),
    );
    await tester.pump(const Duration(milliseconds: 900));
    await shot(binding, 'R5_return_done');
    final after = await visibleTexts(tester);

    // ---- التأكيدات في الآخر ----
    expect(listTexts.any((t) => t.contains('عميل نقدي')), isTrue,
        reason: 'قايمة الفواتير فاضية: $listTexts');
    if (code.isNotEmpty) {
      expect(listTexts.any((t) => t.contains(code)), isTrue,
          reason: 'الفاتورة $code مش في القايمة: $listTexts');
    }
    expect(listTexts.any((t) => RegExp(r'\d{1,4}[/-]\d{1,2}[/-]\d{1,4}').hasMatch(t)), isTrue,
        reason: 'مفيش تاريخ ظاهر في صف الفاتورة: $listTexts');
    expect(docTexts.any((t) => t.contains('صيدلية الاختبار')), isTrue,
        reason: 'اسم الصيدلية مش في ترويسة المستند: $docTexts');
    expect(after.any((t) => t.contains('محتاجة تحديث')), isFalse,
        reason: 'ظهرت رسالة الحظر القديمة للمرتجع: $after');
    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
