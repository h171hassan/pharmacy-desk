// المرحلة ج — القفل بعد انتهاء المدة، من جوه التطبيق.
//
// بيتشغّل بعد ما الهارنس يحط مفتاح منتهي على السيرفر (`/expire`). التطبيق
// بيفتح على شاشة القفل تاني، وكود الاشتراك بيتولّد من جديد لنفس المدة.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('المدة خلصت: التطبيق بيقفل وكود الاشتراك بيظهر', (tester) async {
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

    await waitFor(tester, find.byKey(const ValueKey('lock-plan-M')), label: 'شاشة القفل بعد انتهاء المدة');
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.textContaining('DC1'), findsNothing);
    await shot(binding, 'C7_expired_lock');

    // كود الاشتراك بيتولّد من جديد لنفس الجهاز + المدة.
    await tester.tap(find.byKey(const ValueKey('lock-plan-M')));
    final end = DateTime.now().add(const Duration(seconds: 45));
    var code = '';
    while (DateTime.now().isBefore(end)) {
      await tester.pump(const Duration(milliseconds: 250));
      code = selectableText(tester, const ValueKey('lock-request-code'));
      if (code.startsWith('REQ2')) break;
    }
    expectSubscriptionCode(code);
    await shot(binding, 'C8_expired_request_code');

    // السيرفر مقفول: المسارات بترد 423 (زي التجربة المنتهية بالظبط).
    final products = await harness('/api?path=${Uri.encodeComponent('/api/products')}');
    expect(products['status'], 423, reason: 'المفروض السيرفر يرد 423 بعد انتهاء المدة: $products');

    if (shotFailures.isNotEmpty) {
      // ignore: avoid_print
      print('لقطات فشلت: ${shotFailures.join(' | ')}');
    }
  });
}
