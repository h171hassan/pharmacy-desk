// (بند ٤ v1.2.6) رقم إيصال المرتجع:
//  قبل المزامنة لازم يبان «مؤقت #n» — مش رقم يبان رسمي (RT-000004) ويختلف
//  عن رقم السيرفر الحقيقي. بعد المزامنة لازم يبقى رقم السيرفر.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('رقم المرتجع: مؤقت قبل المزامنة ورقم السيرفر بعدها', (tester) async {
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
    await shot(binding, 'Z_after_login_return');

    // ---- الفواتير ----
    await openModule(tester, 4, label: 'الرئيسية والفواتير');
    // قايمة الفواتير: بنفتح أول فاتورة، وزرار «مرتجع» جوه المستند مش في الصف.
    await waitStable(tester, find.textContaining('PH'),
        label: 'قايمة الفواتير', timeout: const Duration(seconds: 120));
    await shot(binding, 'Z_return_screen');
    await tester.tap(find.textContaining('PH').first);
    await waitStable(tester, find.byKey(const ValueKey('invoice-return')),
        label: 'مستند الفاتورة', timeout: const Duration(seconds: 90));

    // ---- مرتجع ----
    await tester.tap(find.byKey(const ValueKey('invoice-return')).first);
    await waitStable(tester, find.byKey(const ValueKey('return-exec')),
        label: 'شيت المرتجع', timeout: const Duration(seconds: 45));
    // لازم كمية: الشيت بيرفض «تنفيذ المرتجع» من غير كمية.
    final qtyFields = find.byWidgetPredicate((w) =>
        w is TextField && (w.key?.toString() ?? '').contains('return-qty-'));
    expect(qtyFields, findsWidgets, reason: 'مفيش سطر قابل للمرتجع في الشيت');
    await tester.enterText(qtyFields.first, '1');
    await tester.enterText(
        find.byKey(const ValueKey('return-reason')), 'مرتجع تجربة رقم');
    await hideKeyboard(tester);
    // (بند ٨ v1.2.9) لقطة شيت المرتجع قبل التنفيذ: إثبات «إجمالي المرتجع»
    // و«الفاتورة قبل المرتجع» جنب بعض.
    await tester.ensureVisible(find.byKey(const ValueKey('return-exec')));
    await tester.pump(const Duration(milliseconds: 400));
    await shot(binding, 'RT0_return_sheet');
    await tester.tap(find.byKey(const ValueKey('return-exec')));
    await waitStable(tester, find.byKey(const ValueKey('return-confirm')),
        label: 'تأكيد المرتجع', timeout: const Duration(seconds: 30));
    await tester.tap(find.byKey(const ValueKey('return-confirm')));

    await waitForAny(
      tester,
      [
        find.textContaining('فاتورة مرتجع'),
        find.textContaining('تم المرتجع'),
        find.textContaining('مرتجع'),
      ],
      label: 'مستند المرتجع',
      timeout: const Duration(seconds: 60),
    );
    await tester.pump(const Duration(milliseconds: 900));

    // ---- قبل المزامنة: رقم مؤقت ----
    final before = await visibleTexts(tester);
    await shot(binding, 'RT1_return_before_sync');
    // (بند ٣ v1.2.8) الإيصال الفوري بقى بيرفع المرتجع على السيرفر قبل ما
    // يظهر، فلازم يطلع برقم السيرفر RT-0000xx مش «مؤقت #n».
    final hasServerNo = before.any((t) => RegExp(r'RT-\d{4,}').hasMatch(t));
    expect(hasServerNo, isTrue,
        reason: 'الإيصال الفوري لازم يحمل رقم السيرفر RT-0000xx: $before');
    final hasTemp = before.any((t) => t.contains('مؤقت #'));
    expect(hasTemp, isFalse,
        reason: 'ممنوع رقم مؤقت والإيصال الفوري متاح: $before');

    // ---- رجوع للقايمة، ونستنى المزامنة (AutoSync كل ٣٠ ثانية) ----
    // مستند المرتجع ← مستند الفاتورة ← القايمة. قسم «المرتجعات على الفاتورة»
    // بيقرا الأرقام وقت فتح المستند، فلازم نفتح الفاتورة من جديد بعد المزامنة
    // عشان الرقم الرسمي يبان (المستند القديم بيفضل زي ما اتفتح).
    // (v1.2.7) المستندات بتقفل مع بعضها أحيانًا، فبنرجع لحد ما القايمة تبان
    // — الدوسة العمياء مرتين كانت بترجّعنا للرئيسية.
    for (var k = 0; k < 5; k++) {
      if (find.textContaining('PH').evaluate().isNotEmpty) break;
      await tester.binding.handlePopRoute();
      await tester.pump(const Duration(seconds: 2));
    }
    if (find.textContaining('PH').evaluate().isEmpty) {
      // لسه مش على القايمة — بنفتح موديول الفواتير من الرئيسية.
      await openModule(tester, 4, label: 'الرئيسية والفواتير');
      await tester.pump(const Duration(seconds: 3));
    }

    var synced = false;
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(seconds: 10));
      // تحديث القايمة من السيرفر.
      final refresh = find.byIcon(Icons.refresh);
      if (refresh.evaluate().isNotEmpty) {
        await tester.tap(refresh.first);
        await tester.pump(const Duration(seconds: 3));
      }
      final row = find.textContaining('PH');
      if (row.evaluate().isEmpty) continue;
      await tester.tap(row.first);
      await tester.pump(const Duration(seconds: 5));
      final texts = await visibleTexts(tester);
      if (texts.any((t) => RegExp(r'RT-\d{4,}').hasMatch(t))) {
        synced = true;
        break;
      }
      await tester.binding.handlePopRoute();
      await tester.pump(const Duration(seconds: 2));
    }
    await shot(binding, 'RT2_return_after_sync');
    expect(synced, isTrue,
        reason: 'بعد المزامنة لازم رقم السيرفر RT-0000xx يبان في مستند الفاتورة');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
