import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../app/i18n.dart';
import '../app/theme.dart';
import '../data/api_client.dart';
import '../data/license_plans.dart';
import '../data/local_license.dart';
import '../widgets/common.dart';

/// شاشة القفل/التفعيل في النسخة المحلية.
///
/// بتظهر لما التجربة تخلص أو لما الجهاز يعدّي ٧ أيام من غير ما يشوف السيرفر.
///
/// **كود واحد بس** (قرار حسن، ٢٧ ديسمبر): العميل بيختار المدة من الكروت الخمسة،
/// والكود اللي بيتعرض بيبقى شايل الجهاز + المدة المختارة، وهو اللي بيبعته للمالك.
/// مفيش كود جهاز منفصل ولا معرّف تثبيت على الشاشة — الاتنين داخليين للسجل بس.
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
  int _trialLeft = 0;
  bool _locked = true;
  bool _offline = false;
  bool _loading = true;
  bool _busy = false;
  String? _error;

  List<LockPlan> _plans = LockPlan.defaults;
  String? _selectedPlan;

  /// كود الاشتراك لكل مدة: بيتجاب من السيرفر، وبيتحفظ على الجهاز كمان عشان
  /// لو الشبكة قطعت في لحظة العرض الكود يفضل ظاهر (الكود ثابت لكل جهاز+مدة).
  Map<String, String> _codes = const {};
  bool _requestBusy = false;
  String? _requestError;

  String get _code => _codes[_selectedPlan ?? ''] ?? '';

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
    // الأكواد المحفوظة على الجهاز بتظهر على طول، والسيرفر بيحدّثها بعد كده.
    // قراءة التخزين المحلي مش حرجة: لو فشلت الشاشة تكمل بالسيرفر.
    try {
      final cached = await LocalLicenseCache.read();
      if (cached != null && mounted && cached.requestCodes.isNotEmpty) {
        setState(() => _codes = cached.requestCodes);
      }
    } catch (_) {}
    try {
      final body = await widget.api.raw('GET', '/api/local/license');
      if (!mounted) return;
      if (body['licensed'] == true) {
        widget.onUnlocked();
        return;
      }
      final trial = (body['trial'] as Map?)?.cast<String, dynamic>();
      setState(() {
        _trialLeft = (trial?['days_left'] as num?)?.toInt() ?? 0;
        _locked = body['locked'] == true;
        _offline = false;
        _loading = false;
      });
      _loadPlans();
      // لو العميل كان مختار مدة قبل كده، بنجيب كودها فورًا.
      final selected = _selectedPlan;
      if (selected != null) _pickPlan(_plans.firstWhere((p) => p.code == selected, orElse: () => _plans.first));
    } catch (_) {
      if (!mounted) return;
      setState(() {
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
      final parsed = LockPlan.parsePlans(body);
      if (!mounted || parsed == null) return;
      setState(() => _plans = parsed);
    } catch (_) {
      // الافتراضي شغال.
    }
  }

  /// بيطلب من السيرفر كود الاشتراك للمدة المختارة (هاش الجهاز + الخطة جواه).
  Future<void> _pickPlan(LockPlan plan) async {
    setState(() {
      _selectedPlan = plan.code;
      _requestError = null;
      _requestBusy = true;
    });
    try {
      final body = await widget.api.raw('GET', '/api/local/license/request?plan=${plan.code}');
      if (!mounted) return;
      final code = (body['request_code'] ?? '').toString();
      setState(() {
        if (code.isNotEmpty) _codes = {..._codes, plan.code: code};
        _requestError = code.isEmpty ? tr('مش قادر أجهّز كود الاشتراك — جرّب تحديث حالة الترخيص.') : null;
      });
      if (code.isNotEmpty) {
        try {
          await LocalLicenseCache.rememberRequestCode(plan.code, code);
        } catch (_) {
          // التخزين المحلي مش حرج — الكود معروض على الشاشة.
        }
      }
    } catch (_) {
      if (!mounted) return;
      setState(() => _requestError = tr('مش قادر أجهّز كود الاشتراك — جرّب تحديث حالة الترخيص.'));
    } finally {
      if (mounted) setState(() => _requestBusy = false);
    }
  }

  Future<void> _copyCode() async {
    if (_code.isEmpty) return;
    await Clipboard.setData(ClipboardData(text: _code));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(tr('اتنسخ كود الاشتراك')), duration: const Duration(seconds: 2)),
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

  /// كارت الكود الوحيد: بيظهر دايمًا، وجواه كود الاشتراك للمدة المختارة.
  Widget _codeCard() {
    final muted = PharmColors.mutedOf(context);
    final primary = PharmColors.primaryOf(context);
    final code = _code;
    final hint = _selectedPlan == null
        ? tr('اختار مدة الاشتراك من الكروت اللي فوق، والكود هيظهر هنا.')
        : tr('ابعت الكود ده للمالك، وهو يبعتلك مفتاح التفعيل بنفس المدة اللي اخترتها.');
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
                child: Text(tr('كود الاشتراك'),
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: PharmColors.inkOf(context))),
              ),
              IconButton(
                key: const ValueKey('lock-copy-request'),
                tooltip: tr('نسخ كود الاشتراك'),
                onPressed: code.isEmpty ? null : _copyCode,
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
              code.isEmpty ? '—' : code,
              key: const ValueKey('lock-request-code'),
              textDirection: TextDirection.ltr,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, letterSpacing: 0.5),
            ),
          if (_requestError != null) ...[
            const SizedBox(height: 4),
            Text(_requestError!, style: TextStyle(fontSize: 11.5, color: Theme.of(context).colorScheme.error)),
          ],
          const SizedBox(height: 6),
          Text(
            hint,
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
                    FieldLabel(tr('اختار مدة الاشتراك')),
                    const SizedBox(height: 6),
                    for (final plan in _plans) _planTile(plan),
                    const SizedBox(height: 4),
                    _codeCard(),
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
                      hintText: 'PHL2',
                      helperText: tr('المفتاح 149 حرف — انسخه كامل زي ما وصل'),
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
