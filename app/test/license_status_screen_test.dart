import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pharmacy_native/app/app_prefs.dart';
import 'package:pharmacy_native/app/theme.dart';
import 'package:pharmacy_native/data/api_client.dart';
import 'package:pharmacy_native/data/models.dart';
import 'package:pharmacy_native/features/settings/license_status_screen.dart';

/// شاشة «التفعيل والدخول» وهي مفعّلة (v1.1.0): كود اشتراك واحد للمدة الحالية،
/// خمس كروت مدة، ومفيش كود جهاز (DC1) ولا معرّف تثبيت (INS) معروضين.
ApiClient _api(MockClient mock) => ApiClient(
      baseUrl: 'http://127.0.0.1:8787',
      deviceId: 'desk-1',
      tenantSlug: 'main',
      httpClient: mock,
    )..sessionCookie = 'x';

MockClient _server() => MockClient((req) async {
      Map<String, dynamic> body;
      if (req.url.path == '/api/local/license/plans') {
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
        final plan = req.url.queryParameters['plan'] ?? 'Y';
        body = {'ok': true, 'request_code': 'REQ2-ZYJ6-PN07-R9Z3-N9XQ-$plan$plan$plan$plan'};
      } else if (req.url.path == '/api/local/license') {
        body = {
          'ok': true,
          'licensed': true,
          'locked': false,
          'device_code': 'DC1-ZYJ6-PN07-R9Z3-N9XQ',
          'license': {'planCode': 'Y', 'plan': 'yearly'},
          'trial': {'days_left': 0, 'days_total': 14, 'expired': true},
        };
      } else {
        body = {'ok': true};
      }
      return http.Response(jsonEncode(body), 200,
          headers: {'content-type': 'application/json; charset=utf-8'});
    });

SessionUser _user({String role = 'owner'}) => SessionUser(
      id: 1,
      name: 'حسن',
      email: 'owner@example.com',
      role: role,
      pharmacyName: 'صيدلية النور',
    );

LicenseStatus _license() => const LicenseStatus(
      raw: <String, dynamic>{},
      valid: true,
      plan: 'yearly',
      expiresAt: '2027-06-01',
      daysLeft: 153,
    );

Widget _wrap(Widget child) => MaterialApp(
      theme: buildPharmacyTheme(palette: PharmPalette.all.first),
      builder: (context, widget) => Directionality(
        textDirection: TextDirection.rtl,
        child: widget ?? const SizedBox.shrink(),
      ),
      home: child,
    );

void main() {
  testWidgets('المالك على الرئيسي: كود واحد وخمس كروت ومفيش DC1/INS', (tester) async {
    await tester.pumpWidget(_wrap(LicenseStatusScreen(
      user: _user(),
      license: _license(),
      version: '1.3.2+25',
      api: _api(_server()),
      role: 'owner',
      deviceRole: 'main',
    )));
    await tester.pumpAndSettle();

    // كود الجهاز ومعرّف التثبيت داخليين — ممنوع يظهروا للعميل.
    expect(find.textContaining('DC1'), findsNothing);
    expect(find.textContaining('INS-'), findsNothing);

    // كارت كود واحد، وبيفتح على مدة البرنامج الحالية (سنوي).
    expect(find.byKey(const ValueKey('license-code-card')), findsOneWidget);
    expect(find.byKey(const ValueKey('license-code')), findsOneWidget);
    expect(find.text('REQ2-ZYJ6-PN07-R9Z3-N9XQ-YYYY'), findsOneWidget);

    // الخمس كروت بأسعارها.
    for (final code in ['M', 'Q', 'H', 'Y', 'P']) {
      expect(find.byKey(ValueKey('license-plan-$code')), findsOneWidget);
    }
    expect(find.text('15000 جنيه'), findsOneWidget);

    // باقي الأيام ظاهرة للمالك (عشان يجدّد بدري قبل القفل).
    expect(find.textContaining('باقي 153 يوم'), findsOneWidget);

    // تغيير المدة بيغيّر الكود — نفس (الجهاز + المدة) = نفس الكود.
    await tester.tap(find.byKey(const ValueKey('license-plan-M')));
    await tester.pumpAndSettle();
    expect(find.text('REQ2-ZYJ6-PN07-R9Z3-N9XQ-MMMM'), findsOneWidget);
  });

  testWidgets('الكاشير مبيشوفش خطط ولا أكواد', (tester) async {
    await tester.pumpWidget(_wrap(LicenseStatusScreen(
      user: _user(role: 'cashier'),
      license: _license(),
      version: '1.3.2+25',
      api: _api(_server()),
      role: 'cashier',
      deviceRole: 'main',
    )));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('license-code-card')), findsNothing);
    for (final code in ['M', 'Q', 'H', 'Y', 'P']) {
      expect(find.byKey(ValueKey('license-plan-$code')), findsNothing);
    }
    // بس بيانات الترخيص نفسها بتظهر.
    expect(find.textContaining('صيدلية النور'), findsOneWidget);
  });

  testWidgets('الجهاز الفرعي مبيشوفش خطط ولا أكواد حتى لو المستخدم مالك', (tester) async {
    await tester.pumpWidget(_wrap(LicenseStatusScreen(
      user: _user(),
      license: _license(),
      version: '1.3.2+25',
      api: _api(_server()),
      role: 'owner',
      deviceRole: 'sub',
    )));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('license-code-card')), findsNothing);
    expect(find.byKey(const ValueKey('license-plan-Y')), findsNothing);
  });
}
