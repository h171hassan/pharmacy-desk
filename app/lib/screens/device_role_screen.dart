import 'dart:io';

import 'package:flutter/material.dart';

import '../app/i18n.dart';
import '../app/theme.dart';
import '../widgets/common.dart';

/// أول تشغيل: «الجهاز ده إيه؟» — جهاز السيرفر (الرئيسي) ولا جهاز فرعي.
///
/// الرئيسي: هو اللي عليه قاعدة البيانات وهو اللي بيتفعّل بكود الاشتراك والمفتاح.
/// الفرعي: بيتصل بالسيرفر على نفس الشبكة وبياخد الترخيص منه، **مفيش شاشة قفل
/// ولا كود اشتراك** على الفرعي.
///
/// القرار بيتحفظ على الجهاز ([AppSettings.deviceRole]) وميتسألش كل مرة،
/// وبيتغيّر بعدين من الإعدادات.
class DeviceRoleScreen extends StatelessWidget {
  const DeviceRoleScreen({
    super.key,
    required this.onPick,
    this.current = '',
    this.isMobile,
  });

  /// بيتندّه بـ'main' أو 'sub'.
  final ValueChanged<String> onPick;

  /// الوضع الحالي لو الشاشة اتفتحت للتغيير من الإعدادات.
  final String current;

  /// للتجربة واللقطات: تثبيت «ده موبايل» بدل الاعتماد على Platform.
  final bool? isMobile;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: PharmColors.bg,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(18),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 520),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Icon(Icons.devices_other_rounded,
                      size: 38, color: PharmColors.primaryOf(context)),
                  const SizedBox(height: 10),
                  Text(
                    tr('الجهاز ده إيه؟'),
                    textAlign: TextAlign.center,
                    style: TextStyle(
                        fontSize: 19,
                        fontWeight: FontWeight.w800,
                        color: PharmColors.inkOf(context)),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    tr('السؤال ده مرة واحدة بس. تقدر تغيّره بعدين من الإعدادات.'),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, color: PharmColors.mutedOf(context)),
                  ),
                  const SizedBox(height: 16),
                  _roleCard(
                    context,
                    key: const ValueKey('role-main'),
                    icon: Icons.dns_rounded,
                    title: tr('جهاز رئيسي (السيرفر)'),
                    body: (isMobile ?? (Platform.isAndroid || Platform.isIOS))
                        // (عيب UX) التليفون مايشغّلش سيرفر — لازم الكلام يبقى صريح.
                        ? tr('السيرفر لازم يكون جهاز الويندوز اللي عليه PharmaDesk — التليفون مايشغّلش سيرفر. اختار ده بس لو انت على جهاز السيرفر.')
                        : tr('عليه بيانات الصيدلية، وهو اللي بيتفعّل بكود الاشتراك والمفتاح. الأجهزة التانية بتتصل بيه.'),
                    selected: current == 'main',
                    onTap: () => onPick('main'),
                  ),
                  const SizedBox(height: 10),
                  _roleCard(
                    context,
                    key: const ValueKey('role-sub'),
                    icon: Icons.phonelink_rounded,
                    title: tr('جهاز فرعي'),
                    body: tr('بيتصل بالسيرفر على نفس الشبكة وبياخد الترخيص منه. مفيش عليه كود اشتراك ولا مفتاح.'),
                    selected: current == 'sub',
                    onTap: () => onPick('sub'),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    tr('مش متأكد؟ الجهاز اللي عليه قاعدة البيانات والنسخ الاحتياطي هو الرئيسي.'),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 11.5, height: 1.6, color: PharmColors.mutedOf(context)),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _roleCard(
    BuildContext context, {
    required Key key,
    required IconData icon,
    required String title,
    required String body,
    required bool selected,
    required VoidCallback onTap,
  }) {
    final primary = PharmColors.primaryOf(context);
    return InkWell(
      key: key,
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: selected ? primary.withValues(alpha: 0.08) : PharmColors.surfaceOf(context),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: selected ? primary : primary.withValues(alpha: 0.22),
            width: selected ? 1.8 : 1,
          ),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, size: 26, color: primary),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title,
                      style: TextStyle(
                          fontSize: 14.5,
                          fontWeight: FontWeight.w800,
                          color: PharmColors.inkOf(context))),
                  const SizedBox(height: 4),
                  Text(body,
                      style: TextStyle(
                          fontSize: 12,
                          height: 1.6,
                          color: PharmColors.mutedOf(context))),
                ],
              ),
            ),
            Icon(selected ? Icons.check_circle_rounded : Icons.chevron_left_rounded,
                color: selected ? primary : PharmColors.mutedOf(context), size: 20),
          ],
        ),
      ),
    );
  }
}
