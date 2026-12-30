// المرحلة ج — الدورة الكاملة من جوه التطبيق، بدوس على الشاشة على محاكي/جهاز.
//
// ١) شاشة القفل بعد انتهاء التجربة (كود واحد بس، مفيش DC1).
// ٢) اختيار مدة → كود الاشتراك يظهر → ثابت لو رجعت لنفس المدة → زرار النسخ.
// ٣) الأداة (على الرانر) بتطلّع مفتاح من الكود ده.
// ٤) لصق المفتاح → تفعيل → شاشة الدخول.
// ٥) دخول المالك → الرئيسية → شاشة الترخيص فيها نفس كود المدة اللي اتفعلت.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('دورة الترخيص الكاملة من جوه التطبيق', (tester) async {
    final shotFailures = <String>[];
    onShotFailure = shotFailures.add;
    try {
      await binding.convertFlutterSurfaceToImage();
    } catch (e) {
      shotFailures.add('convertFlutterSurfaceToImage: $e');
    }

    app.main();

    // أول تشغيل: وضع الجهاز (رئيسي) قبل أي شاشة.
    await pickRoleIfAsked(tester, binding);

    // ---- ١) شاشة القفل ----
    await waitFor(tester, find.byKey(const ValueKey('lock-plan-Y')), label: 'كروت المدة في شاشة القفل');
    await tester.pump(const Duration(milliseconds: 500));
    // كود واحد بس: كود الجهاز القديم ممنوع يظهر.
    expect(find.textContaining('DC1'), findsNothing, reason: 'لسه فيه كود جهاز (DC1) على الشاشة');
    expect(find.textContaining('INS-'), findsNothing, reason: 'لسه فيه معرّف تثبيت (INS) على الشاشة');
    await shot(binding, 'C1_lock_screen');

    // ---- ٢) اختيار المدة → كود الاشتراك ----
    await tester.tap(find.byKey(const ValueKey('lock-plan-Y')));
    final codeY = await waitForCode(tester, const ValueKey('lock-request-code'));
    expectSubscriptionCode(codeY);
    await shot(binding, 'C2_plan_selected');

    // نفس المدة تاني = نفس الكود (الكود ثابت، مش جديد كل مرة).
    await tester.tap(find.byKey(const ValueKey('lock-plan-M')));
    final codeM = await waitForCode(tester, const ValueKey('lock-request-code'), differentFrom: codeY);
    expectSubscriptionCode(codeM);
    expect(codeM, isNot(codeY), reason: 'المدة المختلفة لازم يطلع كود مختلف');
    await tester.tap(find.byKey(const ValueKey('lock-plan-Y')));
    final codeY2 = await waitForCode(tester, const ValueKey('lock-request-code'));
    expect(codeY2, codeY, reason: 'نفس المدة لازم ترجّع نفس الكود');

    // ---- زرار النسخ ----
    await tester.tap(find.byKey(const ValueKey('lock-copy-request')));
    await tester.pump(const Duration(milliseconds: 600));
    final clip = await Clipboard.getData('text/plain');
    expect(clip?.text, codeY, reason: 'اللي اتنسخ مش هو الكود المعروض');
    await shot(binding, 'C3_code_copied');

    // ---- ٣) الأداة بتطلّع مفتاح من الكود ----
    final issued = await harness('/issue?request=${Uri.encodeComponent(codeY)}');
    expect(issued['ok'], isTrue, reason: 'الأداة ما طلّعتش مفتاح: $issued');
    final key = (issued['key'] ?? '').toString();
    expect(key.length, greaterThan(140), reason: 'طول المفتاح غلط: ${key.length}');
    expect(key.startsWith('A144'), isTrue, reason: 'المفتاح مش بالشكل PHL2: ${key.substring(0, 8)}');

    // ---- ٤) لصق المفتاح وتفعيل ----
    await tester.ensureVisible(find.byKey(const ValueKey('local-lock-key')));
    await tester.enterText(find.byKey(const ValueKey('local-lock-key')), key);
    await tester.pump(const Duration(milliseconds: 400));
    await hideKeyboard(tester);
    await tester.ensureVisible(find.byKey(const ValueKey('local-lock-activate')));
    await tester.tap(find.byKey(const ValueKey('local-lock-activate')));
    // السيرفر قبل التطبيق: هل المفتاح اتفعّل عليه فعلًا؟
    var serverState = <String, dynamic>{};
    final stateEnd = DateTime.now().add(const Duration(seconds: 30));
    while (DateTime.now().isBefore(stateEnd)) {
      await tester.pump(const Duration(milliseconds: 400));
      serverState = await harness('/status');
      final body = (serverState['body'] as Map?)?.cast<String, dynamic>() ?? const {};
      if (body['licensed'] == true) break;
    }
    // ignore: avoid_print
    print('SERVER_STATE_AFTER_ACTIVATE: $serverState');

    // بعد التفعيل البوابة بتعيد فحص الترخيص (شاشة تحميل) وبعدها شاشة الدخول،
    // فبنستنى حقل كلمة المرور يثبت قبل ما نكتب فيه.
    try {
      await waitStable(tester, find.byKey(const ValueKey('login-password')),
          label: 'شاشة الدخول بعد التفعيل');
    } catch (_) {
      await shot(binding, 'C4_fail_state');
      // ignore: avoid_print
      print('TEXTS_AT_FAILURE: ${await visibleTexts(tester)}');
      rethrow;
    }
    await shot(binding, 'C4_activated_login');

    // ---- ٥) دخول المالك ----
    await tester.enterText(find.byKey(const ValueKey('login-email')), e2eEmail);
    await tester.enterText(find.byKey(const ValueKey('login-password')), e2ePassword);
    await tester.pump(const Duration(milliseconds: 400));
    // الكيبورد بيغطي زرار الدخول — لازم يتقفل الأول.
    await hideKeyboard(tester);
    await tester.ensureVisible(find.byKey(const ValueKey('login-submit')));
    await tester.pump(const Duration(milliseconds: 200));
    await tester.tap(find.byKey(const ValueKey('login-submit')));
    await waitStable(tester, find.byTooltip('تسجيل الخروج'), label: 'الرئيسية بعد الدخول');
    await shot(binding, 'C5_home');

    // ---- شاشة الترخيص: نفس كود المدة اللي شغال عليها ----
    // (v1.3.2) على الشاشات الصغيرة (360×640dp) بلاطة module-1 مش بتتبني قبل
    // ما الصفحة تتزحزح، فـensureVisible لوحدها بترمي «No element». بنحاول
    // الأول، ولو مش موجودة بنزحزح الرئيسية لحد ما تظهر.
    if (find.byKey(const ValueKey('module-1')).evaluate().isEmpty) {
      final scrollable = find.byType(Scrollable);
      if (scrollable.evaluate().isNotEmpty) {
        await tester.scrollUntilVisible(
          find.byKey(const ValueKey('module-1')),
          300,
          scrollable: scrollable.first,
        );
        await tester.pump(const Duration(milliseconds: 200));
      }
    }
    await tester.ensureVisible(find.byKey(const ValueKey('module-1')));
    await tester.pump(const Duration(milliseconds: 200));
    await tester.tap(find.byKey(const ValueKey('module-1')));
    final licenseCode = await waitForCode(tester, const ValueKey('license-code'));
    expectSubscriptionCode(licenseCode);
    expect(licenseCode, codeY, reason: 'شاشة الترخيص لازم تعرض كود المدة اللي شغال عليها');
    await shot(binding, 'C6_license_screen');

    // ---- السيرفر فتح البيانات ----
    final products = await harness('/api?login=1&path=${Uri.encodeComponent('/api/products')}');
    expect(products['status'], 200, reason: 'بعد التفعيل /api/products لازم يرد 200 لمالك داخل: $products');

    // ---- السجل بيرفض مسلسل مستخدم ----
    final dup = await harness(
        '/duplicate?request=${Uri.encodeComponent(codeM)}&serial=1');
    expect(dup['rejected'], isTrue, reason: 'الأداة قبلت مسلسل مكرر: $dup');

    if (shotFailures.isNotEmpty) {
      // ignore: avoid_print
      print('لقطات فشلت: ${shotFailures.join(' | ')}');
    }
  });
}
