import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import 'app/app_prefs.dart';
import 'app/i18n.dart';
import 'app/root_gate.dart';
import 'app/theme.dart';
import 'data/update_service.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // (بند ٨ v1.3.7) كود بناء التطبيق لازم يكون معروف قبل أي طلب — السيرفر
  // بقى يرفض أي طلب من غير هيدر x-app-code صحيح.
  await UpdateService.ensureCurrentCode();
  final prefs = await AppPrefs.load();
  runApp(PharmacyApp(prefs: prefs));
}

/// نظام الصيدلية — تطبيق أصلي (Flutter) للأندرويد وويندوز.
///
/// إعدادات التطبيق (الوضع الليلي، اللغة، الثيم اللوني) بتتحفظ على الجهاز
/// وبتتطبق فورًا من غير إعادة تشغيل.
class PharmacyApp extends StatelessWidget {
  const PharmacyApp({super.key, required this.prefs});

  final AppPrefs prefs;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: prefs,
      builder: (context, _) {
        final palette = prefs.palette;
        return MaterialApp(
          title: 'PharmaDesk',
          // مفتاح عام: الضغط على إشعار بيفتح شاشته من أي مكان في التطبيق.
          navigatorKey: appNavigatorKey,
          debugShowCheckedModeBanner: false,
          theme: buildPharmacyTheme(palette: palette),
          darkTheme: buildPharmacyTheme(palette: palette, brightness: Brightness.dark),
          themeMode: prefs.themeMode,
          locale: prefs.locale,
          supportedLocales: const [Locale('ar'), Locale('en')],
          localizationsDelegates: const [
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          builder: (context, child) {
            // اللغة الحالية للترجمة — بتتغير مع الإعدادات فورًا.
            I18n.setFromCode(prefs.languageId);
            return Directionality(
              textDirection: prefs.direction,
              child: child ?? const SizedBox.shrink(),
            );
          },
          home: RootGate(prefs: prefs),
        );
      },
    );
  }
}/// مفتاح التنقّل العام — بيفتح شاشة من أي مكان (تحديث، تنبيه).
final GlobalKey<NavigatorState> appNavigatorKey = GlobalKey<NavigatorState>();


