// (بند ٦ v1.2.6) حالة النسخة الاحتياطية: لازم يبان وقت آخر نسخة (latest_at)
// مش فراغ. المسار: الرئيسية → الإعدادات → عام → اللون واللغة والوضع →
// قسم النسخة الاحتياطية.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('حالة النسخة الاحتياطية فيها وقت آخر نسخة', (tester) async {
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
    await shot(binding, 'Z_after_login_backup');

    await waitStable(tester, find.byKey(const ValueKey('module-10')),
        label: 'الرئيسية والإعدادات', timeout: const Duration(seconds: 180));
    await tester.ensureVisible(find.byKey(const ValueKey('module-10')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(find.byKey(const ValueKey('module-10')));

    // شاشة الإعدادات: ندور على «اللون واللغة والوضع» جوه قسم «عام».
    final themeTile = find.textContaining('اللون واللغة');
    for (var i = 0; i < 6 && themeTile.evaluate().isEmpty; i++) {
      await tester.drag(find.byType(Scaffold).first, const Offset(0, -260));
      await tester.pump(const Duration(milliseconds: 500));
    }
    if (themeTile.evaluate().isEmpty) {
      await shot(binding, 'B0_settings_screen');
      expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
      return;
    }
    await tester.ensureVisible(themeTile.first);
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(themeTile.first);
    await tester.pump(const Duration(seconds: 2));

    // قسم النسخة الاحتياطية: ننزل لحد ما يبان.
    final backupText = find.textContaining('آخر نسخة');
    for (var i = 0; i < 10 && backupText.evaluate().isEmpty; i++) {
      await tester.drag(find.byType(Scaffold).first, const Offset(0, -300));
      await tester.pump(const Duration(milliseconds: 400));
    }
    await tester.pump(const Duration(seconds: 1));
    await shot(binding, 'B1_backup_latest');

    final texts = await visibleTexts(tester);
    final hasTime = texts.any((t) => t.contains('آخر نسخة')) &&
        texts.any((t) => RegExp(r'\d{1,2}[:/]\d').hasMatch(t));
    expect(hasTime, isTrue,
        reason: 'لازم وقت آخر نسخة يبان مش فراغ: $texts');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
