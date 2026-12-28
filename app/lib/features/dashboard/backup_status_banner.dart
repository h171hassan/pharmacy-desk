import 'package:flutter/material.dart';

import '../../app/i18n.dart';
import '../../app/theme.dart';
import '../../data/api_client.dart';

/// (ميزة ٤) تنبيه لو النسخة الاحتياطية التلقائية اليومية فشلت.
///
/// السيرفر بيعمل نسخة كل ٢٤ ساعة (وكمان أول ما يشتغل)، والمسار
/// `/api/local/backup-status` بيرجّع آخر نتيجة. لو فشلت بنعرض شريط أحمر
/// فيه السبب — بدل ما العميل يكتشف إنه بلا نسخة يوم الحاجة.
class BackupStatusBanner extends StatefulWidget {
  const BackupStatusBanner({super.key, this.role = ''});

  final String role;

  @override
  State<BackupStatusBanner> createState() => _BackupStatusBannerState();
}

class _BackupStatusBannerState extends State<BackupStatusBanner> {
  Map<String, dynamic>? _status;
  bool _loaded = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final api = await ApiClient.fromSettings();
      final body = await api.raw('GET', '/api/local/backup-status');
      if (!mounted) return;
      setState(() {
        _status = body;
        _loaded = true;
      });
    } catch (_) {
      if (mounted) setState(() => _loaded = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_loaded) return const SizedBox.shrink();
    final s = _status;
    if (s == null) return const SizedBox.shrink();
    final failed = s['failed'] == true;
    final last = (s['last_run'] as Map?)?.cast<String, dynamic>();
    if (!failed) return const SizedBox.shrink();
    final error = (last?['error'] ?? '').toString();
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Container(
        key: const ValueKey('backup-failed-banner'),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: PharmColors.dangerOf(context).withValues(alpha: 0.10),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: PharmColors.dangerOf(context).withValues(alpha: 0.35)),
        ),
        child: Row(
          children: [
            Icon(Icons.backup_outlined, color: PharmColors.dangerOf(context), size: 20),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(tr('النسخة الاحتياطية التلقائية فشلت'),
                      style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: PharmColors.dangerOf(context))),
                  Text(
                    error.isEmpty
                        ? tr('اتأكد إن مجلد البيانات عليه مساحة، وجرّب نسخة يدوية من لوحة الصيانة.')
                        : trf('السبب: {error}', {'error': error}),
                    style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context)),
                  ),
                ],
              ),
            ),
            TextButton(
              onPressed: _load,
              child: Text(tr('تحديث')),
            ),
          ],
        ),
      ),
    );
  }
}
