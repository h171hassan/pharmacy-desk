import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:pharmacy_native/app/app_prefs.dart';
import 'package:pharmacy_native/app/theme.dart';
import 'package:pharmacy_native/data/api_client.dart';
import 'package:pharmacy_native/screens/local_lock_screen.dart';

ApiClient _api(MockClient mock) => ApiClient(
      baseUrl: 'http://127.0.0.1:8787',
      deviceId: 'desk-1',
      tenantSlug: 'main',
      httpClient: mock,
    )..sessionCookie = 'x';

MockClient _server({Map<String, dynamic>? activate}) => MockClient((req) async {
      Map<String, dynamic> body;
      if (req.url.path == '/api/local/license/activate') {
        body = activate ?? {'ok': true, 'licensed': true};
      } else if (req.url.path == '/api/local/license') {
        body = {
          'ok': true,
          'licensed': false,
          'locked': true,
          'device_code': 'DC1-ZYJ6-PN07-R9Z3-N9XQ',
          'trial': {'days_left': 0, 'days_total': 14, 'expired': true},
        };
      } else {
        body = {'ok': true};
      }
      return http.Response(jsonEncode(body), 200,
          headers: {'content-type': 'application/json; charset=utf-8'});
    });

Widget _wrap(Widget child) => MaterialApp(
      theme: buildPharmacyTheme(palette: PharmPalette.all.first),
      builder: (context, widget) => Directionality(
        textDirection: TextDirection.rtl,
        child: widget ?? const SizedBox.shrink(),
      ),
      home: child,
    );

void main() {
  setUp(() {
    // شاشة القفل بتحفظ أكواد الاشتراك محليًا (SharedPreferences).
    SharedPreferences.setMockInitialValues({});
  });

  testWidgets('شاشة القفل فيها كود واحد بس — مفيش كود جهاز', (tester) async {
    var unlocked = 0;
    await tester.pumpWidget(_wrap(LocalLockScreen(
      api: _api(_server()),
      onUnlocked: () => unlocked++,
    )));
    await tester.pumpAndSettle();

    // كود الجهاز القديم (DC1) اختفى من الشاشة (قرار حسن، ٢٧ ديسمبر).
    expect(find.textContaining('DC1'), findsNothing);
    // كارت الكود الوحيد موجود، وبيدي التلميح قبل ما تختار مدة.
    expect(find.byKey(const ValueKey('lock-request-card')), findsOneWidget);
    expect(find.byKey(const ValueKey('lock-request-code')), findsOneWidget);
    expect(find.byKey(const ValueKey('local-lock-key')), findsOneWidget);
    expect(unlocked, 0);
  });

  testWidgets('خطط المدة وكود الاشتراك بيظهروا ويتنسخوا', (tester) async {
    final api = _api(MockClient((req) async {
      Map<String, dynamic> body;
      if (req.url.path == '/api/local/license') {
        body = {
          'ok': true,
          'licensed': false,
          'locked': true,
          'device_code': 'DC1-ZYJ6-PN07-R9Z3-N9XQ',
          'trial': {'days_left': 0, 'days_total': 14, 'expired': true},
        };
      } else if (req.url.path == '/api/local/license/plans') {
        body = {
          'ok': true,
          'plans': [
            {'code': 'M', 'label': 'شهري', 'price': 500, 'days': 30},
            {'code': 'Q', 'label': 'ربع سنوي', 'price': 1500, 'days': 90},
            {'code': 'H', 'label': 'نصف سنوي', 'price': 3000, 'days': 180},
            {'code': 'Y', 'label': 'سنوي', 'price': 6000, 'days': 365},
            {'code': 'P', 'label': 'دائم', 'price': 15000, 'days': 0},
          ],
        };
      } else if (req.url.path == '/api/local/license/request') {
        // الكود ثابت لنفس (الجهاز + المدة) — نفس الكود كل مرة.
        final plan = req.url.queryParameters['plan'] ?? 'M';
        body = {'ok': true, 'request_code': 'REQ2-ZYJ6-PN07-R9Z3-N9XQ-$plan$plan$plan$plan'};
      } else {
        body = {'ok': true};
      }
      return http.Response(jsonEncode(body), 200,
          headers: {'content-type': 'application/json; charset=utf-8'});
    }));

    await tester.pumpWidget(_wrap(LocalLockScreen(api: api, onUnlocked: () {})));
    await tester.pumpAndSettle();

    // ٥ كروت مدة بأسعارها
    for (final code in ['M', 'Q', 'H', 'Y', 'P']) {
      expect(find.byKey(ValueKey('lock-plan-$code')), findsOneWidget);
    }
    expect(find.text('6000 جنيه'), findsOneWidget);

    // اختيار خطة بيجيب كود الاشتراك من السيرفر
    await tester.tap(find.byKey(const ValueKey('lock-plan-Y')));
    await tester.pumpAndSettle();
    expect(find.text('REQ2-ZYJ6-PN07-R9Z3-N9XQ-YYYY'), findsOneWidget);
    expect(find.byKey(const ValueKey('lock-copy-request')), findsOneWidget);

    // نفس المدة تاني = نفس الكود (مش كود جديد كل مرة)
    await tester.tap(find.byKey(const ValueKey('lock-plan-M')));
    await tester.pumpAndSettle();
    expect(find.text('REQ2-ZYJ6-PN07-R9Z3-N9XQ-MMMM'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('lock-plan-Y')));
    await tester.pumpAndSettle();
    expect(find.text('REQ2-ZYJ6-PN07-R9Z3-N9XQ-YYYY'), findsOneWidget);
  });

  testWidgets('المفتاح الصح بيفتح، والغلط بيطلع رسالة', (tester) async {
    var unlocked = 0;
    await tester.pumpWidget(_wrap(LocalLockScreen(
      api: _api(_server(activate: {'ok': false, 'error': 'المفتاح مش مطابق للجهاز'})),
      onUnlocked: () => unlocked++,
    )));
    await tester.pumpAndSettle();

    await tester.ensureVisible(find.byKey(const ValueKey('local-lock-key')));
    await tester.enterText(find.byKey(const ValueKey('local-lock-key')), 'PHL1-WRONG');
    await tester.ensureVisible(find.byKey(const ValueKey('local-lock-activate')));
    await tester.tap(find.byKey(const ValueKey('local-lock-activate')));
    await tester.pumpAndSettle();
    expect(find.text('المفتاح مش مطابق للجهاز'), findsOneWidget);
    expect(unlocked, 0);

    await tester.pumpWidget(_wrap(LocalLockScreen(
      api: _api(_server()),
      onUnlocked: () => unlocked++,
    )));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const ValueKey('local-lock-key')));
    await tester.enterText(find.byKey(const ValueKey('local-lock-key')), 'PHL1-GOOD');
    await tester.ensureVisible(find.byKey(const ValueKey('local-lock-activate')));
    await tester.tap(find.byKey(const ValueKey('local-lock-activate')));
    await tester.pumpAndSettle();
    expect(unlocked, 1);
  });
}
