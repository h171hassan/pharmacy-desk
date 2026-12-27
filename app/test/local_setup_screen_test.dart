import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pharmacy_native/app/app_prefs.dart';
import 'package:pharmacy_native/app/theme.dart';
import 'package:pharmacy_native/data/api_client.dart';
import 'package:pharmacy_native/screens/local_setup_screen.dart';

ApiClient _api(MockClient mock) => ApiClient(
      baseUrl: 'http://127.0.0.1:8787',
      deviceId: 'desk-1',
      tenantSlug: 'main',
      httpClient: mock,
    )..sessionCookie = 'x';

MockClient _server({bool needed = true, bool acceptSetup = true}) => MockClient((req) async {
      Map<String, dynamic> body;
      if (req.url.path == '/api/local/setup' && req.method == 'GET') {
        body = {'ok': true, 'needed': needed, 'pharmacy_name': '', 'users': needed ? 0 : 1};
      } else if (req.url.path == '/api/local/setup') {
        body = acceptSetup
            ? {'ok': true, 'pharmacy_name': 'صيدلية النور', 'branch_id': 1, 'user_id': 1, 'email': 'a@b.co'}
            : {'ok': false, 'error': 'اسم الصيدلية مطلوب'};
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
  testWidgets('السيرفر محتاج إعداد: الشاشة بتظهر وبتعمل الإعداد', (tester) async {
    var done = 0;
    await tester.pumpWidget(_wrap(LocalSetupScreen(api: _api(_server()), onDone: () => done++)));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('setup-pharmacy')), findsOneWidget);
    expect(find.byKey(const ValueKey('setup-email')), findsOneWidget);

    await tester.enterText(find.byKey(const ValueKey('setup-pharmacy')), 'صيدلية النور');
    await tester.enterText(find.byKey(const ValueKey('setup-email')), 'owner@nour.co');
    await tester.enterText(find.byKey(const ValueKey('setup-password')), 'secret1234');
    // الشاشة طويلة (٦ حقول بعناوين فوقها) — لازم ننزّل للزرار قبل الدوس عليه.
    await tester.ensureVisible(find.byKey(const ValueKey('setup-submit')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('setup-submit')));
    await tester.pumpAndSettle();
    expect(done, 1);
  });

  testWidgets('السيرفر مش محتاج إعداد: الشاشة بتعدّي على طول', (tester) async {
    var done = 0;
    await tester.pumpWidget(_wrap(LocalSetupScreen(
      api: _api(_server(needed: false)),
      onDone: () => done++,
    )));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(done, 1);
  });

  testWidgets('بيانات ناقصة: رسالة واضحة من غير ما يتبعت', (tester) async {
    var done = 0;
    await tester.pumpWidget(_wrap(LocalSetupScreen(api: _api(_server()), onDone: () => done++)));
    await tester.pumpAndSettle();
    // الشاشة طويلة (٦ حقول بعناوين فوقها) — لازم ننزّل للزرار قبل الدوس عليه.
    await tester.ensureVisible(find.byKey(const ValueKey('setup-submit')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('setup-submit')));
    await tester.pumpAndSettle();
    expect(find.text('اسم الصيدلية مطلوب'), findsOneWidget);
    expect(done, 0);
  });
}
