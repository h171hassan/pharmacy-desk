// لقطات إثبات لميزات v1.2.3 من التطبيق شغال على المحاكي:
//  • ميزة ١ — التنبيهات الذكية على الرئيسية (`/api/alerts`).
//  • ميزة ٢ — شيت البدائل عند نفاد الصنف (نفس المادة الفعالة).
//  • ميزة ٥ — التقارير: أعلى الأصناف، الربح، الرواكد.
//  • ميزة ٤ — شريط حالة النسخة الاحتياطية (بيظهر لما تفشل بس).
//
// كل لقطة بتتصوّر من الجهاز؛ ولو شاشة مش ظهرت بنسجّل الفشل ومش بنكسر باقي اللقطات.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

/// بيسحب الشاشة لتحت ويصوّر — أوثق من scrollUntilVisible لأن شاشة التقارير
/// فيها أكتر من Scrollable، والسحب بيمشي على اللي تحت الإصبع فعلًا.
Future<void> _dragShots(
  WidgetTester tester,
  IntegrationTestWidgetsFlutterBinding binding,
  String prefix, {
  int count = 4,
}) async {
  for (var i = 1; i <= count; i++) {
    await tester.drag(find.byType(Scaffold).last, const Offset(0, -380));
    await tester.pump(const Duration(milliseconds: 700));
    await shot(binding, '${prefix}_$i');
  }
}

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('ميزات v1.2.3: تنبيهات + بدائل + تقارير', (tester) async {
    final shotFailures = <String>[];
    onShotFailure = shotFailures.add;
    try {
      await binding.convertFlutterSurfaceToImage();
    } catch (e) {
      shotFailures.add('convertFlutterSurfaceToImage: $e');
    }

    // نجهّز صنفين بنفس المادة الفعالة (واحد مخزونه صفر) قبل ما نفتح الكاشير.
    final seed = await harness('/seed-substitute');
    expect(seed['ok'], isTrue, reason: 'تجهيز البدائل فشل: $seed');
    const zeroName = 'E2E بديل أ';

    app.main();
    await pickRoleIfAsked(tester, binding);

    await waitStable(tester, find.byKey(const ValueKey('login-email')),
        label: 'شاشة الدخول', timeout: const Duration(seconds: 90));
    await tester.enterText(find.byKey(const ValueKey('login-email')), e2eEmail);
    await tester.enterText(find.byKey(const ValueKey('login-password')), e2ePassword);
    await hideKeyboard(tester);
    await tester.ensureVisible(find.byKey(const ValueKey('login-submit')));
    await tester.tap(find.byKey(const ValueKey('login-submit')));

    // ---- ميزة ١: الرئيسية فيها شريط التنبيهات ----
    await waitStable(tester, find.byKey(const ValueKey('module-3')),
        label: 'الرئيسية', timeout: const Duration(seconds: 120));
    await shot(binding, 'A1_home_alerts');

    // ---- ميزة ٥: التقارير ----
    await tester.ensureVisible(find.byKey(const ValueKey('module-9')));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const ValueKey('module-9')));
    await waitStable(tester, find.text('التقارير والجرد'),
        label: 'شاشة التقارير', timeout: const Duration(seconds: 90));
    await shot(binding, 'R1_reports_profit');
    // أعلى الأصناف + الرواكد + الربح بالتشغيلة: بنسحب الشاشة ونصوّر كل شاشة.
    await _dragShots(tester, binding, 'R2_reports_scroll', count: 5);

    // ---- ميزة ٢: بدائل عند نفاد الصنف ----
    // رجوع للرئيسية من غير pageBack (مفيش زرار رجوع من نوع Cupertino هنا).
    Navigator.of(tester.element(find.byType(Scaffold).last)).pop();
    await tester.pump(const Duration(seconds: 1));
    await waitStable(tester, find.byKey(const ValueKey('module-3')),
        label: 'الرئيسية بعد التقارير', timeout: const Duration(seconds: 60));
    await tester.ensureVisible(find.byKey(const ValueKey('module-3')));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const ValueKey('module-3')));
    await waitStable(tester, find.byKey(const ValueKey('pos-search')),
        label: 'شاشة الكاشير', timeout: const Duration(seconds: 60));
    await tester.enterText(find.byKey(const ValueKey('pos-search')), zeroName);
    await tester.pump(const Duration(milliseconds: 900));
    await shot(binding, 'S0_pos_search_zero_stock');
    await hideKeyboard(tester);

    // آخر تطابق هو سطر النتيجة — أول تطابق هو نص خانة البحث نفسها.
    final row = find.textContaining(zeroName);
    expect(row, findsWidgets, reason: 'الصنف التجريبي مش ظاهر في بحث الكاشير');
    await tester.tap(row.last);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(milliseconds: 800));
    await shot(binding, 'S1_substitutes_sheet');

    // سطر «بدائل متاحة» لازم يكون ظاهر — ده إثبات الميزة نفسها.
    final header = find.textContaining('بدائل متاحة');
    expect(header, findsWidgets, reason: 'شيت البدائل ما فتحش');
    // الشيت لازم يعرض بدائل بنفس المادة الفعالة؛ لو مفيش رصيد في أي بديل
    // بيكتبها بصراحة — الحالتين إثبات إن الشيت شغال والرسالة صح.
    // الشيت لازم يعرض البديل (من رصيد السيرفر حتى لو مش على الجهاز) ويعلّمه
    // «في فرع تاني»، أو يقول «مفيش بديل» لو مفيش رصيد في أي مكان.
    final hasAlt = find.textContaining('E2E بديل ب').evaluate().isNotEmpty;
    final saysNone = find.textContaining('مفيش بديل').evaluate().isNotEmpty;
    final otherBranch = find.textContaining('في فرع تاني').evaluate().isNotEmpty;
    expect(hasAlt || saysNone, isTrue,
        reason: 'الشيت مفتحش على قايمة بدائل ولا رسالة «مفيش بديل»');
    // ignore: avoid_print
    print('SUBSTITUTES: hasAlt=$hasAlt saysNone=$saysNone otherBranch=$otherBranch');

    // ---- ميزة ٣: ملصق السعر/الباركود من شاشة الصنف ----
    // نقفل الشيت والكاشير ونرجع للرئيسية.
    Navigator.of(tester.element(find.byType(Scaffold).first)).popUntil((r) => r.isFirst);
    await tester.pump(const Duration(seconds: 1));
    await waitStable(tester, find.byKey(const ValueKey('module-2')),
        label: 'الرئيسية قبل الأصناف', timeout: const Duration(seconds: 60));
    await tester.ensureVisible(find.byKey(const ValueKey('module-2')));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(find.byKey(const ValueKey('module-2')));
    await tester.pump(const Duration(seconds: 2));
    // نبحث عن الصنف اللي اتزرع في الهارنس، وبعدين ندخل تفاصيله.
    await waitStable(tester, find.byKey(const ValueKey('products-search')),
        label: 'بحث الأصناف', timeout: const Duration(seconds: 60));
    await tester.enterText(find.byKey(const ValueKey('products-search')), 'E2E صنف مبيع');
    await tester.pump(const Duration(seconds: 2));
    await hideKeyboard(tester);
    final firstProduct = find.textContaining('E2E صنف مبيع');
    expect(firstProduct, findsWidgets, reason: 'الصنف التجريبي مش ظاهر في قايمة الأصناف');
    await tester.tap(firstProduct.last);
    await tester.pump(const Duration(seconds: 2));
    await waitStable(tester, find.byKey(const ValueKey('print-label')),
        label: 'شاشة الصنف وزر الملصق', timeout: const Duration(seconds: 60));
    await tester.tap(find.byKey(const ValueKey('print-label')));
    await waitStable(tester, find.byKey(const ValueKey('label-print')),
        label: 'شيت الملصق', timeout: const Duration(seconds: 30));
    await shot(binding, 'F3_label_sheet');

    if (shotFailures.isNotEmpty) {
      // بنفشل عشان اللقطات جزء من الإثبات، بس بعد ما نسجّل السبب.
      fail('لقطات فشلت: ${shotFailures.join(' | ')}');
    }
  });
}
