import 'package:flutter/material.dart';

import '../app/i18n.dart';
import '../app/theme.dart';
import '../data/api_client.dart';
import '../data/local_license.dart';
import '../widgets/common.dart';
import '../widgets/device_code_card.dart';

/// شاشة القفل/التفعيل في النسخة المحلية.
///
/// بتظهر لما التجربة تخلص أو لما الجهاز يعدّي ٧ أيام من غير ما يشوف السيرفر.
/// فيها كود الجهاز في مربع واضح بزرار نسخ، ومكان للمفتاح الدائم.
class LocalLockScreen extends StatefulWidget {
  const LocalLockScreen({
    super.key,
    required this.api,
    required this.onUnlocked,
    this.reason,
  });

  final ApiClient api;

  /// بيتندّه لما المفتاح يتقبل — البوابة بتعيد فحص الترخيص.
  final VoidCallback onUnlocked;
  final String? reason;

  @override
  State<LocalLockScreen> createState() => _LocalLockScreenState();
}

class _LocalLockScreenState extends State<LocalLockScreen> {
  final _key = TextEditingController();
  String _code = '';
  int _trialLeft = 0;
  bool _locked = true;
  bool _offline = false;
  bool _loading = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  @override
  void dispose() {
    _key.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final body = await widget.api.raw('GET', '/api/local/license');
      if (!mounted) return;
      if (body['licensed'] == true) {
        widget.onUnlocked();
        return;
      }
      final trial = (body['trial'] as Map?)?.cast<String, dynamic>();
      setState(() {
        _code = (body['device_code'] ?? '').toString();
        _trialLeft = (trial?['days_left'] as num?)?.toInt() ?? 0;
        _locked = body['locked'] == true;
        _offline = false;
        _loading = false;
      });
    } catch (_) {
      // السيرفر مش راد: بنعرض آخر كود محفوظ على الجهاز عشان المالك يقدر
      // يبعت المفتاح من مكانه من غير ما يستنى الشبكة.
      final cached = await LocalLicenseCache.read();
      if (!mounted) return;
      setState(() {
        _code = cached?.deviceCode ?? '';
        _trialLeft = cached?.trialDaysLeft ?? 0;
        _locked = true;
        _offline = true;
        _loading = false;
      });
    }
  }

  Future<void> _submit() async {
    final key = _key.text.trim();
    if (key.isEmpty) {
      setState(() => _error = tr('الصق مفتاح التفعيل الأول'));
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await widget.api.raw('POST', '/api/local/license/activate',
          body: {'key': key});
      if (!mounted) return;
      if (res['licensed'] == true) {
        widget.onUnlocked();
        return;
      }
      setState(() => _error = (res['error'] ?? tr('المفتاح مش صح')).toString());
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.status == 0 ? tr('مفيش اتصال بالسيرفر') : e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final ink = PharmColors.inkOf(context);
    final muted = PharmColors.mutedOf(context);
    return Scaffold(
      backgroundColor: PharmColors.bg,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(18),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Icon(Icons.lock_outline_rounded,
                      size: 34, color: PharmColors.primaryOf(context)),
                  const SizedBox(height: 8),
                  Text(
                    _locked ? tr('النسخة محتاجة مفتاح تفعيل') : tr('تفعيل النسخة'),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: ink),
                  ),
                  if ((widget.reason ?? '').trim().isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text(
                      widget.reason!.trim(),
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12.5, height: 1.5, color: muted),
                    ),
                  ],
                  const SizedBox(height: 14),
                  if (_loading)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 24),
                      child: Center(child: CircularProgressIndicator()),
                    )
                  else
                    DeviceCodeCard(
                      key: const ValueKey('local-lock-device-code'),
                      code: _code.isEmpty ? '—' : _code,
                      hint: tr('ابعت الكود ده للمالك عشان يطلعلك مفتاح التفعيل.'),
                    ),
                  const SizedBox(height: 10),
                  if (!_locked && _trialLeft > 0)
                    Text(
                      trf('فاضل {days} يوم في التجربة', {'days': '$_trialLeft'}),
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12.5, color: muted),
                    ),
                  if (_offline) ...[
                    const SizedBox(height: 8),
                    Text(
                      tr('مفيش اتصال بالسيرفر دلوقتي. المفتاح بيتفعّل أول ما الشبكة ترجع.'),
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12, color: muted),
                    ),
                  ],
                  const SizedBox(height: 16),
                  FieldLabel(tr('مفتاح التفعيل')),
                  TextField(
                    key: const ValueKey('local-lock-key'),
                    controller: _key,
                    enabled: !_busy,
                    maxLines: 3,
                    minLines: 1,
                    textDirection: TextDirection.ltr,
                    decoration: InputDecoration(
                      hintText: 'PHL1-…',
                      border: const OutlineInputBorder(),
                      isDense: true,
                    ),
                    onSubmitted: (_) => _submit(),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      _error!,
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.error),
                    ),
                  ],
                  const SizedBox(height: 12),
                  FilledButton(
                    key: const ValueKey('local-lock-activate'),
                    onPressed: _busy ? null : _submit,
                    child: _busy
                        ? const SizedBox(
                            width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                        : Text(tr('تفعيل')),
                  ),
                  const SizedBox(height: 4),
                  TextButton(
                    onPressed: _busy ? null : _refresh,
                    child: Text(tr('تحديث حالة الترخيص')),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
