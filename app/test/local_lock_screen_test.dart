import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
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
  testWidgets('شاشة القفل بتعرض كود الجهاز في مربع بزرار نسخ', (tester) async {
    var unlocked = 0;
    await tester.pumpWidget(_wrap(LocalLockScreen(
      api: _api(_server()),
      onUnlocked: () => unlocked++,
    )));
    await tester.pumpAndSettle();

    expect(find.text('DC1-ZYJ6-PN07-R9Z3-N9XQ'), findsOneWidget);
    expect(find.text('نسخ'), findsOneWidget);
    expect(find.byKey(const ValueKey('local-lock-key')), findsOneWidget);
    expect(unlocked, 0);
  });

  testWidgets('المفتاح الصح بيفتح، والغلط بيطلع رسالة', (tester) async {
    var unlocked = 0;
    await tester.pumpWidget(_wrap(LocalLockScreen(
      api: _api(_server(activate: {'ok': false, 'error': 'المفتاح مش مطابق للجهاز'})),
      onUnlocked: () => unlocked++,
    )));
    await tester.pumpAndSettle();

    await tester.enterText(find.byKey(const ValueKey('local-lock-key')), 'PHL1-WRONG');
    await tester.tap(find.byKey(const ValueKey('local-lock-activate')));
    await tester.pumpAndSettle();
    expect(find.text('المفتاح مش مطابق للجهاز'), findsOneWidget);
    expect(unlocked, 0);

    await tester.pumpWidget(_wrap(LocalLockScreen(
      api: _api(_server()),
      onUnlocked: () => unlocked++,
    )));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('local-lock-key')), 'PHL1-GOOD');
    await tester.tap(find.byKey(const ValueKey('local-lock-activate')));
    await tester.pumpAndSettle();
    expect(unlocked, 1);
  });
}
