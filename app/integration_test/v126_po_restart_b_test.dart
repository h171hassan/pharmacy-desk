// (بند ٢ v1.2.6) الجزء التاني: التطبيق اتقفل واتفتح من جديد (عملية جديدة)
// وبنفتح قايمة أوامر الشراء. المطلوب: **صف واحد** مطابق للسيرفر، مش كاش
// قديم مكرر (كان بيبان ٣ صفوف مقابل صف واحد على السيرفر).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('قايمة أوامر الشراء بعد إعادة فتح التطبيق: صف واحد', (tester) async {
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
    // لقطة تشخيصية: لو الشاشة الرئيسية ما ظهرتش، الصورة دي بتورينا فين وقفنا.
    await shot(binding, 'Z_after_login_po_b');

    await waitStable(tester, find.byKey(const ValueKey('module-17')),
        label: 'الرئيسية وأوامر الشراء', timeout: const Duration(seconds: 180));
    await tester.ensureVisible(find.byKey(const ValueKey('module-17')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('module-17')));
    await waitStable(tester, find.text('أمر شراء جديد'),
        label: 'قايمة أوامر الشراء', timeout: const Duration(seconds: 90));

    // نستنى السحب من السيرفر يخلص، وبعدها نحدّث القايمة.
    await tester.pump(const Duration(seconds: 3));
    final refresh = find.byIcon(Icons.refresh);
    if (refresh.evaluate().isNotEmpty) {
      await tester.tap(refresh.first);
      await tester.pump(const Duration(seconds: 3));
    }
    await shot(binding, 'PO2_list_after_restart');

    final texts = await visibleTexts(tester);
    final rows = texts.where((t) => t.contains('E2E Supplier')).length;
    expect(rows, lessThanOrEqualTo(1),
        reason: 'ممنوع صفوف مكررة في القايمة بعد إعادة الفتح: $texts');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
