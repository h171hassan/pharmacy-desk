// شاشة إنشاء حساب الصيانة: التحقق المحلي قبل أي نداء للسيرفر.
//
// مفيش اسم مستخدم ولا كلمة سر ثابتة في البرنامج — الشاشة بتاخد الاتنين من
// المالك، والتحقق هنا قبل الشبكة.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/maintenance_api.dart';
import 'package:pharmacy_native/screens/maintenance_screens.dart';

void main() {
  // عنوان مش حقيقي: الاختبارات دي بتفشل قبل أي نداء شبكة، ولو حصل نداء
  // بيفشل بسرعة ومش بيغيّر النتيجة.
  MaintenanceApi api() => MaintenanceApi('http://127.0.0.1:9');

  Future<void> pump(WidgetTester tester) async {
    await tester.pumpWidget(MaterialApp(
      home: MaintenanceSetupScreen(api: api(), onDone: () {}),
    ));
    await tester.pump();
  }

  testWidgets('كلمة سر أقل من ١٢ حرف بتترفض قبل أي حفظ', (tester) async {
    await pump(tester);
    await tester.enterText(find.byKey(const ValueKey('maintenance-username')), 'support1');
    await tester.enterText(find.byKey(const ValueKey('maintenance-password')), 'short');
    await tester.enterText(find.byKey(const ValueKey('maintenance-confirm')), 'short');
    await tester.tap(find.byKey(const ValueKey('maintenance-create')));
    await tester.pump();
    expect(find.textContaining('١٢ حرف'), findsWidgets);
  });

  testWidgets('التأكيد المش مطابق بيتوقف قبل أي حفظ', (tester) async {
    await pump(tester);
    await tester.enterText(find.byKey(const ValueKey('maintenance-username')), 'support1');
    await tester.enterText(find.byKey(const ValueKey('maintenance-password')), 'longpassword12');
    await tester.enterText(find.byKey(const ValueKey('maintenance-confirm')), 'longpassword13');
    await tester.tap(find.byKey(const ValueKey('maintenance-create')));
    await tester.pump();
    expect(find.textContaining('مش زي بعض'), findsOneWidget);
  });

  testWidgets('اسم مستخدم قصير بيتوقف قبل أي حفظ', (tester) async {
    await pump(tester);
    await tester.enterText(find.byKey(const ValueKey('maintenance-username')), 'ab');
    await tester.enterText(find.byKey(const ValueKey('maintenance-password')), 'longpassword12');
    await tester.enterText(find.byKey(const ValueKey('maintenance-confirm')), 'longpassword12');
    await tester.tap(find.byKey(const ValueKey('maintenance-create')));
    await tester.pump();
    expect(find.textContaining('٣ حروف'), findsOneWidget);
  });

  testWidgets('الشاشة بتوضّح إن مفيش استرجاع من التطبيق', (tester) async {
    await pump(tester);
    expect(find.textContaining('مفيش استرجاع'), findsOneWidget);
  });
}
