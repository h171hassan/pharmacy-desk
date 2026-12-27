import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/app/app_prefs.dart';
import 'package:pharmacy_native/data/models.dart';
import 'package:pharmacy_native/data/storage.dart';
import 'package:pharmacy_native/features/settings/general_settings_screen.dart';
import 'package:pharmacy_native/widgets/app_sidebar.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('الإعدادات العامة فيها: التطبيق + الطباعة + الباركود', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await AppPrefs.load();
    await tester.pumpWidget(MaterialApp(
      home: GeneralSettingsScreen(
        prefs: prefs,
        settings: AppSettings(
            installId: 'x', serverUrl: 'https://example.test', tenantSlug: 't', deviceName: 'جهاز'),
      ),
    ));
    await tester.pumpAndSettle();

    expect(find.text('الإعدادات العامة'), findsOneWidget);
    expect(find.text('اللون واللغة والوضع'), findsOneWidget);
    expect(find.text('إعدادات الطباعة'), findsOneWidget);
    expect(find.text('إعدادات الباركود'), findsOneWidget);
  });

  testWidgets('السايدبار فيه «الإعدادات العامة» للمدير، ومش للكاشير (بند ٩)', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await AppPrefs.load();
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        drawer: AppSidebar(
          user: const SessionUser(id: 2, name: 'هدى', email: 'h@example.com', role: 'manager'),
          settings: AppSettings(
              installId: 'x', serverUrl: 'https://example.test', tenantSlug: 't', deviceName: 'جهاز'),
          isSuper: false,
          onLogout: () async {},
          prefs: prefs,
        ),
      ),
    ));
    tester.state<ScaffoldState>(find.byType(Scaffold).first).openDrawer();
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('الإعدادات العامة'), 200,
        scrollable: find.byType(Scrollable).last);
    expect(find.text('الإعدادات العامة'), findsOneWidget);
  });

  testWidgets('الكاشير مابيشوفش «الإعدادات العامة» ولا «لوحة المؤشرات»', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await AppPrefs.load();
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        drawer: AppSidebar(
          user: const SessionUser(id: 3, name: 'منى', email: 'm@example.com', role: 'cashier'),
          settings: AppSettings(
              installId: 'x', serverUrl: 'https://example.test', tenantSlug: 't', deviceName: 'جهاز'),
          isSuper: false,
          onLogout: () async {},
          prefs: prefs,
        ),
      ),
    ));
    tester.state<ScaffoldState>(find.byType(Scaffold).first).openDrawer();
    await tester.pumpAndSettle();
    expect(find.text('الإعدادات العامة'), findsNothing);
    expect(find.text('لوحة المؤشرات'), findsNothing);
  });
}
