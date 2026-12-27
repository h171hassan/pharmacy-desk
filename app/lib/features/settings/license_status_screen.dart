import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../app/bidi.dart';
import '../../app/i18n.dart';

import '../../app/theme.dart';
import '../../data/models.dart';
import '../../widgets/common.dart';

/// حالة التفعيل والدخول: الترخيص، الجهاز، والمستخدم الحالي.
class LicenseStatusScreen extends StatelessWidget {
  const LicenseStatusScreen({
    super.key,
    required this.user,
    required this.license,
    required this.version,
    this.installId = '',
    this.deviceCode = '',
  });

  final SessionUser user;
  final LicenseStatus? license;
  final String version;

  /// معرّف التثبيت على الجهاز ده — بيتقال للمالك لو احتاج يدعمه.
  final String installId;

  /// كود الجهاز (DC1-…) اللي أداة توليد المفاتيح بتاخده — ده اللي يتبعت للمالك.
  final String deviceCode;

  @override
  Widget build(BuildContext context) {
    final rows = <(String, String)>[
      (tr('الصيدلية'), user.pharmacyName.isEmpty ? '—' : user.pharmacyName),
      (tr('الخطة'), license?.planLabel ?? '—'),
      (tr('حالة الترخيص'), license?.statusLabel ?? '—'),
      (tr('ينتهي في'), license?.expiryLabel ?? '—'),
      (tr('الجهاز'),
          license?.activations == null
              ? '—'
              : trf('{count} تفعيل', {'count': license!.activations})),
      (tr('المستخدم'), '${user.name} (${user.email})'),
      (tr('الدور'), user.roleLabel),
      (tr('الفرع'), user.branchList.where((b) => b.id == user.branchId).map((b) => b.name).join().isEmpty
          ? '—'
          : user.branchList.where((b) => b.id == user.branchId).map((b) => b.name).join()),
      (tr('إصدار التطبيق'), version),
    ];
    return Scaffold(
      appBar: AppBar(title: Text(tr('التفعيل والدخول'))),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          PharmCard(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(license?.valid == true ? Icons.verified_rounded : Icons.error_outline_rounded,
                        color: license?.valid == true ? PharmColors.primaryOf(context) : PharmColors.dangerOf(context)),
                    const SizedBox(width: 8),
                    Text(license?.valid == true ? tr('الجهاز مفعّل والترخيص سليم') : tr('الترخيص محتاج مراجعة'),
                        style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                  ],
                ),
                const SizedBox(height: 12),
                for (final row in rows)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(
                          width: 120,
                          child: Text(row.$1,
                              style: TextStyle(fontSize: 12.5, color: PharmColors.mutedOf(context))),
                        ),
                        Expanded(
                          child: Text(row.$2,
                              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
          if (deviceCode.isNotEmpty) ...[
            const SizedBox(height: 10),
            PharmCard(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(tr('كود الجهاز (ده اللي يتبعت للمالك)'),
                            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                      ),
                      IconButton(
                        tooltip: tr('نسخ كود الجهاز'),
                        onPressed: () async {
                          await Clipboard.setData(ClipboardData(text: deviceCode));
                          if (context.mounted) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(content: Text(tr('اتنسخ كود الجهاز'))),
                            );
                          }
                        },
                        icon: const Icon(Icons.copy_rounded, size: 18),
                      ),
                    ],
                  ),
                  SelectableText(bidiLtr(deviceCode),
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w800, letterSpacing: 1)),
                  const SizedBox(height: 4),
                  Text(tr('ابعت الكود ده للمالك عشان يولّد مفتاح التفعيل — معرّف التثبيت تحت للسجل بس.'),
                      style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context))),
                ],
              ),
            ),
          ],
          if (installId.isNotEmpty) ...[
            const SizedBox(height: 12),
            PharmCard(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(tr('معرّف التثبيت على الجهاز'),
                            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                      ),
                      IconButton(
                        tooltip: tr('نسخ'),
                        onPressed: () {
                          Clipboard.setData(ClipboardData(text: installId));
                          ScaffoldMessenger.of(context)
                              .showSnackBar(SnackBar(content: Text(tr('اتنسخ معرّف التثبيت'))));
                        },
                        icon: const Icon(Icons.copy_rounded, size: 18),
                      ),
                    ],
                  ),
                  // معرّف كامل، مش مقصوص، وباتجاه LTR عشان الأرقام والحروف تبان صح.
                  SelectableText(
                    installId,
                    textDirection: TextDirection.ltr,
                    style: const TextStyle(fontSize: 12.5, letterSpacing: 0.3),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 12),
          Text(
            tr('الجهاز مربوط بالصيدلية بمفتاح التفعيل. لتغيير الجهاز أو الصيدلية، سجّل خروج وابدأ التفعيل من جديد.'),
            style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context).withValues(alpha: 0.9), height: 1.6),
          ),
        ],
      ),
    );
  }
}
