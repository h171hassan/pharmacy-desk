import 'package:flutter/material.dart';

import 'theme.dart';
import 'i18n.dart';

import '../data/account_repository.dart';
import '../data/api_client.dart';
import '../data/models.dart';
import '../data/platform_owner_repository.dart';
import '../data/storage.dart';
import '../app/app_prefs.dart';
import '../screens/home_screen.dart';
import '../features/platform/platform_owner_home_screen.dart'; // ignore: unused_import

/// اختيار شاشة ما بعد الدخول مبني على flag الخادم `user.is_super`، وليس دور `owner`.
/// RootGate يستخدم نفس الشاشة بعد الدخول الجديد وبعد استعادة الجلسة المحفوظة.
class AuthenticatedLanding extends StatelessWidget {
  const AuthenticatedLanding({
    super.key,
    required this.user,
    required this.license,
    required this.settings,
    required this.onLogout,
    required this.bootstrapKeys,
    required this.versionLabel,
    required this.onSync,
    required this.api,
    required this.pullNote,
    required this.prefs,
    required this.onProfileUpdated,
    this.ownerRepository,
    this.accountRepository,
  });

  final SessionUser user;
  final LicenseStatus? license;
  final AppSettings settings;
  final Future<void> Function() onLogout;
  final List<String> bootstrapKeys;
  final String versionLabel;
  final Future<String> Function()? onSync;
  final ApiClient api;
  final String? pullNote;
  final AppPrefs prefs;
  final ValueChanged<AccountProfile> onProfileUpdated;
  final PlatformOwnerRepository? ownerRepository;
  final AccountRepository? accountRepository;

  @override
  Widget build(BuildContext context) {
    // النسخة المحلية: مفيش «مالك عام» ولا واجهة منصة (مستخدمين، أجهزة،
    // تراخيص، دعم) — كلها بترجع 404 من السيرفر المحلي. أي جلسة قديمة كانت
    // لمالك عام بتتقفل برسالة واضحة بدل ما تفتح شاشات فاضية.
    if (user.isSuper) {
      return Scaffold(
        body: SafeArea(
          child: Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.storefront_outlined, size: 44, color: PharmColors.primaryOf(context)),
                  const SizedBox(height: 14),
                  Text(tr('النسخة المحلية بتشتغل بحساب الصيدلية'),
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  Text(
                    tr('مفيش واجهة منصة هنا. سجّل الخروج وادخل بحساب الصيدلية اللي اتعمل وقت الإعداد.'),
                    textAlign: TextAlign.center,
                    style: TextStyle(color: PharmColors.mutedOf(context), fontSize: 12.5),
                  ),
                  const SizedBox(height: 18),
                  FilledButton(onPressed: () => onLogout(), child: Text(tr('تسجيل الخروج'))),
                ],
              ),
            ),
          ),
        ),
      );
    }
    return HomeScreen(
      user: user,
      license: license,
      settings: settings,
      onLogout: onLogout,
      bootstrapKeys: bootstrapKeys,
      versionLabel: versionLabel,
      onSync: onSync,
      api: api,
      pullNote: pullNote,
      prefs: prefs,
      onProfileUpdated: onProfileUpdated,
      ownerRepository: ownerRepository,
      accountRepository: accountRepository,
    );
  }
}
