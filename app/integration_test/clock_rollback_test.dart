// التلاعب بساعة الجهاز: التطبيق بيقفل بدل ما يصدّق التاريخ.
//
// الهارنس بيقفل السيرفر (`/offline`) والسكربت بيرجّع ساعة المحاكي ١٠ أيام
// لورا قبل ما يشغّل الاختبار. التطبيق عنده «أعلى وقت اتشوف» محفوظ، فلازم
// يطلع شاشة القفل برسالة إن الساعة اتغيّرت.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('ساعة الجهاز رجعت لورا: الترخيص الأوفلاين بيقفل', (tester) async {
    final shotFailures = <String>[];
    onShotFailure = shotFailures.add;
    try {
      await binding.convertFlutterSurfaceToImage();
    } catch (e) {
      shotFailures.add('convertFlutterSurfaceToImage: $e');
    }

    app.main();
    await pickRoleIfAsked(tester, binding);

    // شاشة القفل برسالة الساعة — مش الرئيسية.
    await waitStable(tester, find.textContaining('ساعة الجهاز'),
        label: 'قفل بسبب رجوع الساعة', timeout: const Duration(seconds: 60));
    await shot(binding, 'D3_clock_rollback_lock');
    expect(find.byKey(const ValueKey('module-1')), findsNothing,
        reason: 'التطبيق فتح الرئيسية رغم رجوع الساعة لورا');

    if (shotFailures.isNotEmpty) {
      // ignore: avoid_print
      print('لقطات فشلت: ${shotFailures.join(' | ')}');
    }
  });
}
