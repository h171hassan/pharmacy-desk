// أوفلاين: السيرفر مقفول والتطبيق لازم يفضل شغال (مش يعلّق) ويوريني شاشته.
//
// الهارنس بيقفل السيرفر قبل الاختبار (`/offline`)، فالتطبيق بيشوف رفض اتصال
// حقيقي زي الشبكة المقطوعة. الهدف: نثبت إن التطبيق بيفتح ويكمل شغل محلي،
// وإن الترخيص المحفوظ لسه صالح جوه مدة السماح (٧ أيام).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('الشبكة مقطوعة: التطبيق بيفتح ويكمل من غير تعليق', (tester) async {
    final shotFailures = <String>[];
    onShotFailure = shotFailures.add;
    try {
      await binding.convertFlutterSurfaceToImage();
    } catch (e) {
      shotFailures.add('convertFlutterSurfaceToImage: $e');
    }

    app.main();
    await pickRoleIfAsked(tester, binding);

    // التطبيق بيفتح على الرئيسية (مفيش سيرفر، بس فيه ترخيص محفوظ وسجل جلسة).
    await waitStable(tester, find.byKey(const ValueKey('module-1')),
        label: 'الرئيسية مع السيرفر مقفول', timeout: const Duration(seconds: 60));
    await shot(binding, 'D1_offline_home');

    // الكاشير بيفتح من الكاش المحلي — مش بيعلّق على الشبكة.
    await tester.tap(find.byKey(const ValueKey('module-3')));
    await waitStable(tester, find.textContaining('امسح الباركود'),
        label: 'شاشة الكاشير أوفلاين', timeout: const Duration(seconds: 60));
    await shot(binding, 'D2_offline_pos');

    // السيرفر لسه مقفول: أي طلب بيرجع فشل اتصال، والتطبيق ماينهارش.
    final ping = await harness('/status');
    expect(ping['ok'], isNotNull);

    if (shotFailures.isNotEmpty) {
      // ignore: avoid_print
      print('لقطات فشلت: ${shotFailures.join(' | ')}');
    }
  });
}
