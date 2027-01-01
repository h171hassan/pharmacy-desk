import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/features/settings/server_address_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// (بند ٤ v1.4.0) تغيير عنوان السيرفر من جوه التطبيق وهو مسجّل دخول:
/// مسار واضح + تأكيد مسح الهوية + الرجوع للسيرفر الأول بزرار واحد.
void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  Future<void> open(WidgetTester tester,
      {required Future<bool> Function(String) check,
      required Future<void> Function(String) apply}) async {
    await tester.pumpWidget(MaterialApp(
      home: ServerAddressScreen(check: check, apply: apply),
    ));
    await tester.pumpAndSettle();
  }

  testWidgets('العنوان بيتطبّع وapply بيتنادى بعد تأكيد مسح الهوية', (tester) async {
    final applied = <String>[];
    await open(tester, check: (_) async => true, apply: (u) async => applied.add(u));

    await tester.enterText(
        find.byKey(const ValueKey('server-address-field')), '192.168.1.20:8787');
    await tester.tap(find.byKey(const ValueKey('server-address-save')));
    await tester.pumpAndSettle();

    // حوار التأكيد لازم يقول إن الهوية والكاش هيتشالوا.
    expect(find.textContaining('هوية الجهاز'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'تبديل'));
    await tester.pumpAndSettle();

    expect(applied, ['http://192.168.1.20:8787']);
  });

  testWidgets('عنوان مش بيرد: مفيش تبديل ورسالة واضحة', (tester) async {
    final applied = <String>[];
    await open(tester, check: (_) async => false, apply: (u) async => applied.add(u));

    await tester.enterText(
        find.byKey(const ValueKey('server-address-field')), '10.0.0.9:8787');
    await tester.tap(find.byKey(const ValueKey('server-address-save')));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'تبديل'));
    await tester.pumpAndSettle();

    expect(applied, isEmpty);
    expect(find.textContaining('مفيش رد من العنوان ده'), findsOneWidget);
  });

  testWidgets('عنوان غلط (مش IP) بيترفض قبل أي طلب', (tester) async {
    final applied = <String>[];
    await open(tester, check: (_) async => true, apply: (u) async => applied.add(u));

    await tester.enterText(find.byKey(const ValueKey('server-address-field')), 'abc');
    await tester.tap(find.byKey(const ValueKey('server-address-save')));
    await tester.pumpAndSettle();

    expect(applied, isEmpty);
    expect(find.textContaining('عنوان السيرفر غير صحيح'), findsOneWidget);
  });

  testWidgets('الرجوع للسيرفر الأول ظاهر لما يكون فيه عنوان سابق', (tester) async {
    SharedPreferences.setMockInitialValues({
      'pharm_server_url': 'http://192.168.1.30:8787',
      'pharm_prev_server_url': 'http://192.168.1.10:8787',
    });
    final applied = <String>[];
    await open(tester, check: (_) async => true, apply: (u) async => applied.add(u));

    expect(find.byKey(const ValueKey('server-address-back')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('server-address-back')));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'تبديل'));
    await tester.pumpAndSettle();

    expect(applied, ['http://192.168.1.10:8787']);
  });
}
