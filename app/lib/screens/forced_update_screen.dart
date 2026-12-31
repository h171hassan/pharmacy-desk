import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../app/bidi.dart';
import '../app/i18n.dart';
import '../app/theme.dart';
import '../data/forced_update.dart';

/// شاشة إجبارية: التطبيق مش آخر نسخة، مفيش استخدام قبل التحديث.
///
/// مفيش زرار «لاحقًا» ولا «تخطي» — الزرارين الموجودين: نزّل التحديث، وأعد
/// المحاولة (لو حد ثبّت النسخة الجديدة من مكان تاني).
class ForcedUpdateScreen extends StatelessWidget {
  const ForcedUpdateScreen({
    super.key,
    required this.info,
    required this.currentVersion,
    required this.baseUrl,
    required this.onRetry,
    this.openUrl,
  });

  final ServerVersionInfo info;
  final String currentVersion;
  final String baseUrl;
  final VoidCallback onRetry;

  /// فتح لينك التنزيل — قابل للحقن في الاختبارات.
  final Future<bool> Function(Uri url, {LaunchMode mode})? openUrl;

  Future<void> _open(BuildContext context) async {
    final link = ForcedUpdate.downloadLink(info, baseUrl);
    if (link.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(tr('مفيش لينك تنزيل للتحديث'))),
      );
      return;
    }
    var ok = false;
    try {
      ok = await (openUrl ?? launchUrl)(Uri.parse(link), mode: LaunchMode.externalApplication);
    } catch (_) {
      ok = false;
    }
    if (!context.mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(ok
          ? tr('اتفتح لينك التنزيل — كمّل التثبيت وبعدين اضغط «أعد المحاولة»')
          : tr('مش قادر أفتح لينك التنزيل')),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final link = ForcedUpdate.downloadLink(info, baseUrl);
    return Scaffold(
      backgroundColor: PharmColors.surfaceOf(context),
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 520),
          child: Card(
            margin: const EdgeInsets.all(24),
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Icon(Icons.system_update_alt,
                      size: 56, color: PharmColors.primaryOf(context)),
                  const SizedBox(height: 16),
                  Text(
                    tr('التطبيق محتاج تحديث'),
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: 20,
                      fontWeight: FontWeight.bold,
                      color: PharmColors.inkOf(context),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    ForcedUpdate.message(info, currentVersion),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 13.5, color: PharmColors.mutedOf(context)),
                  ),
                  const SizedBox(height: 18),
                  _row(context, tr('النسخة اللي عندك'), bidiLtr(currentVersion)),
                  _row(context, tr('آخر نسخة'), bidiLtr(info.latestVersion)),
                  if (info.settingsVersion > 0)
                    _row(context, tr('شكل الإعدادات'), bidiLtr('${info.settingsVersion}')),
                  if (link.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    SelectableText(
                      bidiLtr(link),
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context)),
                    ),
                  ],
                  const SizedBox(height: 18),
                  FilledButton.icon(
                    onPressed: () => _open(context),
                    icon: const Icon(Icons.download),
                    label: Text(tr('نزّل التحديث')),
                  ),
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                    onPressed: onRetry,
                    icon: const Icon(Icons.refresh),
                    label: Text(tr('أعد المحاولة')),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _row(BuildContext context, String label, String value) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(
          children: [
            Text(label, style: TextStyle(fontSize: 12.5, color: PharmColors.mutedOf(context))),
            const Spacer(),
            Text(value,
                style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: PharmColors.inkOf(context))),
          ],
        ),
      );
}
