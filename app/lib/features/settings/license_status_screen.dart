import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/i18n.dart';

import '../../app/theme.dart';
import '../../data/api_client.dart';
import '../../data/license_plans.dart';
import '../../data/models.dart';
import '../../widgets/common.dart';

/// حالة التفعيل والدخول: الترخيص، والجهاز، والمستخدم الحالي، وكود الاشتراك.
///
/// **كود واحد بس** (قرار حسن، ٢٧ ديسمبر): الشاشة بتعرض كود الاشتراك للمدة اللي
/// البرنامج شغال عليها، عشان العميل يجدّد بنفس المدة من غير ما يختار من الأول.
/// ولو عايز يغيّر المدة، بيختار من الكروت الخمسة والكود بيتحدّث مع اختياره.
/// مفيش كود جهاز (DC1) ولا معرّف تثبيت (INS) معروضين — الاتنين داخليين للسجل.
class LicenseStatusScreen extends StatefulWidget {
  const LicenseStatusScreen({
    super.key,
    required this.user,
    required this.license,
    required this.version,
    this.api,
    this.role = 'owner',
    this.deviceRole = '',
  });

  final SessionUser user;
  final LicenseStatus? license;
  final String version;

  /// عميل السيرفر — منه بنجيب الخطط وكود الاشتراك. لو مش موجود (شاشة قديمة أو
  /// عرض بدون شبكة) الشاشة بتعرض باقي البيانات بس.
  final ApiClient? api;

  /// دور المستخدم الحالي — الخطط وكود الاشتراك للمالك بس.
  final String role;

  /// وضع الجهاز ('main' / 'sub') — الفرعي ممنوع يشوف خطط أو أكواد.
  final String deviceRole;

  @override
  State<LicenseStatusScreen> createState() => _LicenseStatusScreenState();
}

class _LicenseStatusScreenState extends State<LicenseStatusScreen> {
  List<LockPlan> _plans = LockPlan.defaults;
  String _planCode = '';
  String? _selected;
  Map<String, String> _codes = const {};
  bool _codeBusy = false;
  String? _codeError;

  String get _code => _codes[_selected ?? ''] ?? '';

  /// (بند ٥) الخطط وكود الاشتراك للمالك على الجهاز الرئيسي بس.
  /// الفرعي بياخد الترخيص من السيرفر، والكاشير مالهوش دعوة بالخطط ولا بالأكواد.
  bool get _canManagePlans => widget.role == 'owner' && widget.deviceRole != 'sub';

  @override
  void initState() {
    super.initState();
    _planCode = LockPlan.codeForKey(widget.license?.plan ?? '');
    _selected = _planCode.isEmpty ? null : _planCode;
    _load();
  }

  Future<void> _load() async {
    final api = widget.api;
    if (api == null) return;
    // الخطة الحقيقية من السيرفر (المفتاح مصدرها) + كروت الأسعار.
    try {
      final body = await api.raw('GET', '/api/local/license');
      final lic = (body['license'] as Map?)?.cast<String, dynamic>();
      final fromServer = (lic?['planCode'] ?? '').toString();
      if (fromServer.isNotEmpty && mounted) {
        setState(() {
          _planCode = fromServer;
          _selected ??= fromServer;
        });
      }
    } catch (_) {
      // بنكمل بالخطة اللي جاية من حالة الترخيص المحفوظة.
    }
    // الخطط وكود الاشتراك للمالك على الرئيسي بس (بند ٥).
    if (!_canManagePlans) return;
    try {
      final body = await api.raw('GET', '/api/local/license/plans');
      final parsed = LockPlan.parsePlans(body);
      if (parsed != null && mounted) setState(() => _plans = parsed);
    } catch (_) {
      // الافتراضي شغال.
    }
    final selected = _selected;
    if (selected != null) await _loadCode(selected);
  }

  Future<void> _loadCode(String planCode) async {
    final api = widget.api;
    if (api == null || !_canManagePlans) return;
    setState(() {
      _codeError = null;
      _codeBusy = true;
    });
    try {
      final body = await api.raw('GET', '/api/local/license/request?plan=$planCode');
      final code = (body['request_code'] ?? '').toString();
      if (!mounted) return;
      setState(() {
        if (code.isNotEmpty) _codes = {..._codes, planCode: code};
        _codeError = code.isEmpty ? tr('مش قادر أجهّز كود الاشتراك — جرّب تحديث حالة الترخيص.') : null;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _codeError = tr('مش قادر أجهّز كود الاشتراك — جرّب تحديث حالة الترخيص.'));
    } finally {
      if (mounted) setState(() => _codeBusy = false);
    }
  }

  Future<void> _copyCode() async {
    if (_code.isEmpty) return;
    await Clipboard.setData(ClipboardData(text: _code));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(tr('اتنسخ كود الاشتراك'))),
    );
  }

  Widget _planTile(LockPlan plan) {
    final selected = _selected == plan.code;
    final current = _planCode == plan.code;
    final primary = PharmColors.primaryOf(context);
    final muted = PharmColors.mutedOf(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: InkWell(
        key: ValueKey('license-plan-${plan.code}'),
        onTap: _codeBusy
            ? null
            : () {
                setState(() => _selected = plan.code);
                _loadCode(plan.code);
              },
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
                child: Row(
                  children: [
                    Flexible(
                      child: Text(tr(plan.label),
                          style: TextStyle(
                              fontSize: 13.5,
                              fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
                              color: PharmColors.inkOf(context))),
                    ),
                    if (current) ...[
                      const SizedBox(width: 6),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                        decoration: BoxDecoration(
                          color: primary.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(6),
                        ),
                        child: Text(tr('الحالية'),
                            style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: primary)),
                      ),
                    ],
                  ],
                ),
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

  Widget _codeCard() {
    final primary = PharmColors.primaryOf(context);
    final muted = PharmColors.mutedOf(context);
    final hint = _selected == null
        ? tr('اختار مدة الاشتراك من الكروت اللي فوق، والكود هيظهر هنا.')
        : _selected == _planCode
            ? tr('ده كود الاشتراك للمدة اللي شغال عليها. ابعت الكود ده للمالك للتجديد بنفس المدة.')
            : tr('الكود ده للمدة اللي اخترتها. ابعت الكود ده للمالك وهو يبعتلك مفتاح بنفس المدة.');
    return Container(
      key: const ValueKey('license-code-card'),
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
                key: const ValueKey('license-copy-code'),
                tooltip: tr('نسخ كود الاشتراك'),
                onPressed: _code.isEmpty ? null : _copyCode,
                icon: const Icon(Icons.copy_rounded, size: 18),
              ),
            ],
          ),
          if (_codeBusy)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 6),
              child: Center(child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))),
            )
          else
            SelectableText(
              _code.isEmpty ? '—' : _code,
              key: const ValueKey('license-code'),
              textDirection: TextDirection.ltr,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w800, letterSpacing: 0.5),
            ),
          if (_codeError != null) ...[
            const SizedBox(height: 4),
            Text(_codeError!, style: TextStyle(fontSize: 11.5, color: Theme.of(context).colorScheme.error)),
          ],
          const SizedBox(height: 6),
          Text(hint, style: TextStyle(fontSize: 11.5, height: 1.5, color: muted)),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final license = widget.license;
    final user = widget.user;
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
      (tr('إصدار التطبيق'), widget.version),
    ]
        // (عيب من اللقطات) الصفوف الفاضية كانت بتتعرض بشرطة «—» —
        // الأفضل تتشال خالص لحد ما يبقى ليها قيمة.
        .where((r) => r.$2.trim().isNotEmpty && r.$2.trim() != '—')
        .toList();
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
                    // (توحيد المصطلح) العنوان بيستخدم نفس شارة الحالة في كل
                    // الشاشات: تجربة / مفعّل / التجربة انتهت — مفيش «مقفول».
                    // (بند ٨ v1.2.9) الشارة الطويلة («التجربة انتهت») كانت
                    // بتزقّ الكارت وتتقص على الشاشات الضيقة — Expanded بتحلّها.
                    Expanded(
                      child: Text(license?.stateBadge ?? tr('الترخيص غير مفعّل'),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                    ),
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
          const SizedBox(height: 10),
          if (_canManagePlans)
            PharmCard(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(tr('مدة الاشتراك'),
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                  const SizedBox(height: 8),
                  for (final plan in _plans) _planTile(plan),
                  const SizedBox(height: 4),
                  _codeCard(),
                ],
              ),
            )
          else
            // (بند ٥) الفرعي/غير المالك: مفيش خطط ولا أكواد — رسالة واضحة بس.
            PharmCard(
              padding: const EdgeInsets.all(14),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.lock_outline_rounded, size: 18, color: PharmColors.mutedOf(context)),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      tr('الاشتراك بيتفعّل من جهاز السيرفر (الرئيسي) — الخطط وكود الاشتراك عند المالك. الجهاز ده بياخد الترخيص من السيرفر.'),
                      style: TextStyle(fontSize: 12, height: 1.6, color: PharmColors.mutedOf(context)),
                    ),
                  ),
                ],
              ),
            ),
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
