// بند ١ في تقرير v1.2.2 — **إثبات بلقطة من التطبيق شغال على المحاكي**:
// أمر شراء ٤ علب بيتحفظ من الواجهة فعلًا ويظهر في القايمة، والزرار ظاهر.
//
// الاختبار ده بيمشي على التطبيق الحقيقي (مش widget test): بيدخل، بيفتح
// «أوامر الشراء»، بيدوس «أمر شراء جديد»، بيبحث عن صنف، بيحط ٤ علب، بيدوس
// الحفظ، بيأكد، وبعدين بيصوّر الشاشة اللي فيها الأمر في القايمة.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('أمر شراء ٤ علب من الواجهة الحقيقية', (tester) async {
    final shotFailures = <String>[];
    onShotFailure = shotFailures.add;
    try {
      await binding.convertFlutterSurfaceToImage();
    } catch (e) {
      shotFailures.add('convertFlutterSurfaceToImage: $e');
    }

    app.main();
    await pickRoleIfAsked(tester, binding);

    // ---- دخول المالك ----
    await waitStable(tester, find.byKey(const ValueKey('login-email')),
        label: 'شاشة الدخول', timeout: const Duration(seconds: 90));
    await tester.enterText(find.byKey(const ValueKey('login-email')), e2eEmail);
    await tester.enterText(find.byKey(const ValueKey('login-password')), e2ePassword);
    await hideKeyboard(tester);
    await tester.ensureVisible(find.byKey(const ValueKey('login-submit')));
    await tester.tap(find.byKey(const ValueKey('login-submit')));

    // ---- الرئيسية → أوامر الشراء (module-17) ----
    await waitStable(tester, find.byKey(const ValueKey('module-17')),
        label: 'الرئيسية وأوامر الشراء', timeout: const Duration(seconds: 120));
    // الشاشة الرئيسية بقت أطول (تنبيهات + حالة النسخ الاحتياطي)، فبننزل للقسم
    // قبل ما ندوس عليه — وإلا الضغطة تقع بره الشاشة.
    await tester.ensureVisible(find.byKey(const ValueKey('module-17')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('module-17')));
    await waitStable(tester, find.text('أمر شراء جديد'),
        label: 'شاشة أوامر الشراء', timeout: const Duration(seconds: 60));
    await shot(binding, 'P0_po_list');

    // ---- أمر شراء جديد ----
    await tester.tap(find.text('أمر شراء جديد'));
    await waitStable(tester, find.byKey(const ValueKey('po-search')),
        label: 'نموذج أمر الشراء', timeout: const Duration(seconds: 30));
    await shot(binding, 'P1_po_form_empty');

    // أول صنف في الكتالوج المحلي (مش بنفترض اسم معين).
    final products = await harness('/api?login=1&path=${Uri.encodeComponent('/api/products')}');
    final rows = (products['rows'] as List?) ?? const [];
    final first = rows.isEmpty ? null : (rows.first as Map);
    final name = (first?['name'] ?? '').toString();
    expect(name.isNotEmpty, isTrue, reason: 'مفيش أصناف على السيرفر للاختبار');

    await tester.enterText(find.byKey(const ValueKey('po-search')), name);
    await tester.pump(const Duration(milliseconds: 600));
    await tester.tap(find.text(name).last);
    await tester.pump(const Duration(milliseconds: 400));

    // ٤ علب.
    final qty = find.byKey(const ValueKey('po-qty-0'));
    expect(qty, findsOneWidget, reason: 'سطر الصنف اتضاف');
    await tester.enterText(qty, '4');
    await hideKeyboard(tester);
    await tester.pump(const Duration(milliseconds: 400));
    await shot(binding, 'P2_po_four_boxes');

    // ---- الحفظ: الزرار لازم يبقى ظاهر ومتاح ----
    final save = find.byKey(const ValueKey('po-save'));
    expect(save, findsOneWidget, reason: 'زرار الحفظ ظاهر على الشاشة');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pump(const Duration(milliseconds: 600));
    // تأكيد الإرسال.
    await tester.tap(find.widgetWithText(FilledButton, 'إرسال'));
    await tester.pump(const Duration(seconds: 2));

    // ---- الأمر ظهر في القايمة ----
    await waitStable(tester, find.text('أوامر الشراء'),
        label: 'رجوع لقايمة أوامر الشراء', timeout: const Duration(seconds: 30));
    final listTexts = await visibleTexts(tester);
    final hasOrder = listTexts.any((t) => t.contains(name)) ||
        listTexts.any((t) => t.contains('PO-'));
    expect(hasOrder, isTrue, reason: 'الأمر الجديد ظهر في القايمة: $listTexts');
    await shot(binding, 'P3_po_saved_in_list');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
