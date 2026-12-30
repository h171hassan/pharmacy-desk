// (بند ٦ v1.2.6) تواريخ الكوبون: كوبون منتهي لازم يترفض، وصالح لازم يخصم.
// الهارنس بيزرع كوبونين: EXPIRED26 بتاريخ `01/01/2026` (صيغة كانت بتخلي
// المقارنة النصية تتجاهل الانتهاء) وVALID26 بتاريخ 2099-12-31.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('كوبون منتهي يترفض وصالح يخصم', (tester) async {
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
    await shot(binding, 'Z_after_login_coupon');

    await openModule(tester, 3, label: 'الرئيسية والكاشير');
    await waitStable(tester, find.byKey(const ValueKey('pos-search')),
        label: 'شاشة الكاشير', timeout: const Duration(seconds: 90));

    const name = 'E2E صنف مبيع';
    await tester.enterText(find.byKey(const ValueKey('pos-search')), name);
    await tester.pump(const Duration(milliseconds: 1200));
    await waitFor(tester, find.text(name), label: 'نتيجة البحث');
    await tester.tap(find.text(name).last);
    await tester.pump(const Duration(milliseconds: 900));
    await hideKeyboard(tester);

    final payButton = find.widgetWithText(FilledButton, 'الدفع');
    await waitStable(tester, payButton, label: 'زرار الدفع');
    await tester.ensureVisible(payButton);
    await tester.tap(payButton);
    await waitStable(tester, find.byKey(const ValueKey('pay-confirm')),
        label: 'شيت الدفع', timeout: const Duration(seconds: 45));

    // ---- كوبون منتهي ----
    final coupon = find.byKey(const ValueKey('coupon-code'));
    await tester.ensureVisible(coupon);
    await tester.enterText(coupon, 'EXPIRED26');
    // (v1.2.7) بنسيب الكيبورد مفتوح عن قصد: ده الوضع اللي كان بيعمل
    // RenderFlex overflow في شيت الدفع وبيقص زرار «تأكيد الدفع».
    await tester.tap(find.byKey(const ValueKey('coupon-apply')));
    await tester.pump(const Duration(seconds: 3));
    await shot(binding, 'CP1_coupon_expired');
    // الزرار لازم يفضل موجود ويوصل له بالتمرير والكيبورد مفتوح وسطر الخطأ ظاهر.
    final confirmBtn = find.byKey(const ValueKey('pay-confirm'));
    expect(confirmBtn, findsOneWidget, reason: 'زرار تأكيد الدفع اختفى مع الكيبورد');
    await tester.ensureVisible(confirmBtn);
    await tester.pump(const Duration(milliseconds: 400));
    await shot(binding, 'CP1b_confirm_visible');
    await hideKeyboard(tester);
    await tester.pump(const Duration(milliseconds: 600));
    final expiredTexts = await visibleTexts(tester);
    expect(expiredTexts.any((t) => t.contains('انتهت صلاحية')), isTrue,
        reason: 'الكوبون المنتهي لازم يترفض برسالة: $expiredTexts');

    // ---- كوبون صالح ----
    // (v1.2.7) الخانة كانت بتفضل بنفس الكود القديم، فالدوسة التانية كانت
    // بتعيد التحقق من EXPIRED26 وتطلع نفس الرسالة ونفس اللقطة. بنركّز على
    // الخانة الأول ونتأكد إن النص اتغيّر فعلًا قبل الدوس.
    await tester.tap(coupon);
    await tester.pump(const Duration(milliseconds: 400));
    await tester.enterText(coupon, 'VALID26');
    await tester.pump(const Duration(milliseconds: 800));
    // نص الخانة جوه EditableText مش Text، فبنقراه من الـcontroller نفسه.
    final fieldText = tester.widget<TextField>(coupon).controller?.text ?? '';
    expect(fieldText, 'VALID26',
        reason: 'الكود الصالح ما اتكتبش في الخانة (اللي فيها: $fieldText)');
    await hideKeyboard(tester);
    await tester.tap(find.byKey(const ValueKey('coupon-apply')));
    await tester.pump(const Duration(seconds: 3));
    await shot(binding, 'CP2_coupon_valid');
    final validTexts = await visibleTexts(tester);
    expect(validTexts.any((t) => t.contains('انتهت صلاحية')), isFalse,
        reason: 'الكوبون الصالح ممنوع يطلع منتهي: $validTexts');
    // الكوبون الصالح قيمته 5.00 — الإجمالي لازم ينزل من 120 لـ115.
    expect(validTexts.any((t) => t.contains('115')), isTrue,
        reason: 'الخصم ما اتطبقش على الإجمالي: $validTexts');

    // ---- (بند ١ v1.2.8) البيع نفسه بكوبون: لازم يتنفذ مش 500 ----
    final payConfirm = find.byKey(const ValueKey('pay-confirm'));
    expect(payConfirm, findsOneWidget, reason: 'زرار تأكيد الدفع مش موجود');
    await tester.ensureVisible(payConfirm);
    await tester.pump(const Duration(milliseconds: 300));
    await tester.tap(payConfirm);
    await tester.pump(const Duration(seconds: 4));
    await shot(binding, 'CP3_sale_done');
    // الشيت بيتقفل بعد نجاح البيع. لو السيرفر رد 500 الشيت بيفضل مفتوح
    // ومكتوب فيه سبب الرفض.
    expect(find.byKey(const ValueKey('pay-confirm')), findsNothing,
        reason: 'شيت الدفع لسه مفتوح — البيع ما تمّش');
    final afterPay = await visibleTexts(tester);
    expect(afterPay.any((t) => t.contains('500') || t.contains('خطأ غير متوقع')), isFalse,
        reason: 'في رسالة خطأ بعد الدفع: $afterPay');

    expect(shotFailures, isEmpty, reason: 'لقطات فشلت: $shotFailures');
  });
}
