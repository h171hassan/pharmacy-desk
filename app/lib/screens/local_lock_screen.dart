import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../app/i18n.dart';
import '../app/theme.dart';
import '../data/api_client.dart';
import '../data/local_license.dart';
import '../widgets/common.dart';
import '../widgets/device_code_card.dart';

/// خطة ترخيص واحدة زي ما بتتعرض على شاشة القفل.
class LockPlan {
  const LockPlan({
    required this.code,
    required this.label,
    required this.price,
    required this.days,
  });

  final String code;
  final String label;
  final int price;
  final int days;

  bool get perpetual => days <= 0;

  /// الخطط الافتراضية — بتتحدّث من السيرفر لو متاح، وبتفضل شغالة لو النت قطع.
  /// بتتبني كل مرة عشان لو اللغة اتغيّرت الأسماء تتترجم من جديد.
  static List<LockPlan> get defaults => [
    LockPlan(code: 'M', label: tr('شهري'), price: 500, days: 30),
    LockPlan(code: 'Q', label: tr('ربع سنوي'), price: 1500, days: 90),
    LockPlan(code: 'H', label: tr('نصف سنوي'), price: 3000, days: 180),
    LockPlan(code: 'Y', label: tr('سنوي'), price: 6000, days: 365),
    LockPlan(code: 'P', label: tr('دائم'), price: 15000, days: 0),
  ];
}

/// شاشة القفل/التفعيل في النسخة المحلية.
///
/// بتظهر لما التجربة تخلص أو لما الجهاز يعدّي ٧ أيام من غير ما يشوف السيرفر.
/// فيها كود الجهاز، وخطط المدة بأسعارها، وكود الطلب اللي بيتنسخ ويتقال للمالك،
/// ومكان للمفتاح.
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

  List<LockPlan> _plans = LockPlan.defaults;
  String? _selectedPlan;
  String _requestCode = '';
  bool _requestBusy = false;
  String? _requestError;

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
      _loadPlans();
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

  /// أسعار الخطط من السيرفر (مصدر واحد). لو فشل، الافتراضي في [LockPlan].
  Future<void> _loadPlans() async {
    try {
      final body = await widget.api.raw('GET', '/api/local/license/plans');
      final list = (body['plans'] as List?) ?? const [];
      final parsed = <LockPlan>[];
      for (final item in list) {
        final m = (item as Map).cast<String, dynamic>();
        final code = (m['code'] ?? '').toString();
        final label = (m['label'] ?? '').toString();
        if (code.isEmpty || label.isEmpty) continue;
        parsed.add(LockPlan(
          code: code,
          label: label,
          price: (m['price'] as num?)?.toInt() ?? 0,
          days: (m['days'] as num?)?.toInt() ?? 0,
        ));
      }
      if (!mounted || parsed.isEmpty) return;
      setState(() => _plans = parsed);
    } catch (_) {
      // الافتراضي شغال.
    }
  }

  /// بيطلب من السيرفر كود طلب للخطة المختارة (هاش الجهاز + الخطة جواه).
  Future<void> _pickPlan(LockPlan plan) async {
    setState(() {
      _selectedPlan = plan.code;
      _requestCode = '';
      _requestError = null;
      _requestBusy = true;
    });
    try {
      final body = await widget.api.raw('GET', '/api/local/license/request?plan=${plan.code}');
      if (!mounted) return;
      final code = (body['request_code'] ?? '').toString();
      setState(() {
        _requestCode = code;
        _requestError = code.isEmpty ? tr('مش قادر أجهّز كود الطلب — جرّب تحديث حالة الترخيص.') : null;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _requestError = tr('مش قادر أجهّز كود الطلب — جرّب تحديث حالة الترخيص.'));
    } finally {
      if (mounted) setState(() => _requestBusy = false);
    }
  }

  Future<void> _copyRequest() async {
    if (_requestCode.isEmpty) return;
    await Clipboard.setData(ClipboardData(text: _requestCode));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(tr('اتنسخ كود الطلب')), duration: const Duration(seconds: 2)),
    );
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

  Widget _planTile(LockPlan plan) {
    final selected = _selectedPlan == plan.code;
    final primary = PharmColors.primaryOf(context);
    final muted = PharmColors.mutedOf(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: InkWell(
        key: ValueKey('lock-plan-${plan.code}'),
        onTap: _busy ? null : () => _pickPlan(plan),
        borderRadius: BorderRadius.circular(12),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            color: selected ? primary.withValues(alpha: 0.08) : PharmColors.surfaceOf(context),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: selected ? primary : primary.withValues(alpha: 0.22),
              width: selected ? 1.6 : 1,
            ),
          ),
          child: Row(
            children: [
              Icon(selected ? Icons.check_circle_rounded : Icons.circle_outlined,
                  size: 18, color: selected ? primary : muted),
              const SizedBox(width: 8),
              Expanded(
                child: Text(tr(plan.label),
                    style: TextStyle(
                        fontSize: 13.5,
                        fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                        color: PharmColors.inkOf(context))),
              ),
              Text(
                plan.perpetual ? tr('دائم') : trf('{days} يوم', {'days': '${plan.days}'}),
                style: TextStyle(fontSize: 11.5, color: muted),
              ),
              const SizedBox(width: 10),
              Text(
                trf('{price} جنيه', {'price': '${plan.price}'}),
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: primary),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _requestCard() {
    final muted = PharmColors.mutedOf(context);
    final primary = PharmColors.primaryOf(context);
    return Container(
      key: const ValueKey('lock-request-card'),
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
      decoration: BoxDecoration(
        color: PharmColors.surfaceOf(context),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: primary.withValues(alpha: 0.35)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(tr('كود الطلب'),
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: PharmColors.inkOf(context))),
              ),
              IconButton(
                key: const ValueKey('lock-copy-request'),
                tooltip: tr('نسخ كود الطلب'),
                onPressed: _requestCode.isEmpty ? null : _copyRequest,
                icon: const Icon(Icons.copy_rounded, size: 18),
              ),
            ],
          ),
          if (_requestBusy)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 6),
              child: Center(child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))),
            )
          else
            SelectableText(
              _requestCode.isEmpty ? '—' : _requestCode,
              key: const ValueKey('lock-request-code'),
              textDirection: TextDirection.ltr,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w800, letterSpacing: 0.5),
            ),
          if (_requestError != null) ...[
            const SizedBox(height: 4),
            Text(_requestError!, style: TextStyle(fontSize: 11.5, color: Theme.of(context).colorScheme.error)),
          ],
          const SizedBox(height: 6),
          Text(
            tr('ابعت الكود ده للمالك، وهو يبعتلك مفتاح التفعيل بنفس المدة اللي اخترتها.'),
            style: TextStyle(fontSize: 11.5, height: 1.5, color: muted),
          ),
        ],
      ),
    );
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
                  else ...[
                    DeviceCodeCard(
                      key: const ValueKey('local-lock-device-code'),
                      code: _code.isEmpty ? '—' : _code,
                      hint: tr('ابعت الكود ده للمالك عشان يطلعلك مفتاح التفعيل.'),
                    ),
                    const SizedBox(height: 12),
                    FieldLabel(tr('اختار مدة الترخيص')),
                    const SizedBox(height: 6),
                    for (final plan in _plans) _planTile(plan),
                    if (_selectedPlan != null && !_offline) ...[
                      const SizedBox(height: 4),
                      _requestCard(),
                    ],
                  ],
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
                      hintText: 'PHL2-…',
                      helperText: tr('المفتاح ١٤٩ حرف — انسخه كامل زي ما وصل'),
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
