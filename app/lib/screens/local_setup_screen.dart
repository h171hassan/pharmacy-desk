import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../app/i18n.dart';
import '../app/theme.dart';
import '../data/api_client.dart';
import '../widgets/common.dart';

/// أول تشغيل للنسخة المحلية: مفيش صيدلية ولا مستخدم على السيرفر.
///
/// الشاشة دي بتعمل اللي كان بيتعمل بأمر PowerShell: بتسأل السيرفر
/// (`GET /api/local/setup`) هل محتاج إعداد، ولو محتاج بتبعت
/// (`POST /api/local/setup`) اسم الصيدلية والفرع وحساب المالك.
class LocalSetupScreen extends StatefulWidget {
  const LocalSetupScreen({super.key, required this.api, required this.onDone});

  final ApiClient api;

  /// بيتندّه بعد ما الإعداد ينجح — البوابة بتكمل لفحص الترخيص.
  final VoidCallback onDone;

  @override
  State<LocalSetupScreen> createState() => _LocalSetupScreenState();
}

class _LocalSetupScreenState extends State<LocalSetupScreen> {
  final _pharmacy = TextEditingController();
  final _branch = TextEditingController(text: tr('الفرع الرئيسي'));
  final _owner = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _phone = TextEditingController();

  bool _loading = true;
  bool _busy = false;
  bool _offline = false;
  String? _error;
  // رسالة كل خانة تحت خانتها — مش بانر واحد تحت آخر خانة.
  String? _nameError;
  String? _emailError;
  String? _passwordError;

  @override
  void initState() {
    super.initState();
    _check();
  }

  @override
  void dispose() {
    _pharmacy.dispose();
    _branch.dispose();
    _owner.dispose();
    _email.dispose();
    _password.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _check() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final state = await widget.api.raw('GET', '/api/local/setup');
      if (!mounted) return;
      if (state['needed'] != true) {
        setState(() => _loading = false);
        widget.onDone();
        return;
      }
      setState(() {
        _pharmacy.text = (state['pharmacy_name'] ?? '').toString();
        _loading = false;
        _offline = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _offline = true;
        _error = e is ApiException
            ? (e.status == 0 ? tr('مفيش اتصال بالسيرفر') : e.message)
            : tr('مفيش اتصال بالسيرفر');
      });
    }
  }

  Future<void> _submit() async {
    final name = _pharmacy.text.trim();
    final email = _email.text.trim();
    final password = _password.text;
    setState(() {
      _nameError = name.length < 2 ? tr('اسم الصيدلية مطلوب') : null;
      _emailError = email.contains('@') ? null : tr('بريد المالك غير صحيح');
      _passwordError = password.length >= 10 ? null : tr('كلمة المرور لازم ١٠ حروف أو أكثر');
      _error = null;
    });
    if (_nameError != null || _emailError != null || _passwordError != null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await widget.api.raw('POST', '/api/local/setup', body: {
        'pharmacy_name': name,
        'branch_name': _branch.text.trim(),
        'owner_name': _owner.text.trim(),
        'email': email,
        'password': password,
        'phone': _phone.text.trim(),
      });
      if (!mounted) return;
      if (res['ok'] == true) {
        widget.onDone();
        return;
      }
      setState(() => _error = (res['error'] ?? tr('الإعداد ماقبلش')).toString());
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
    return PopScope(
      // زرار الرجوع في إعداد أول مرة: مفيش حفظ تلقائي، فبنأكد قبل ما نقفل
      // البرنامج ونمسح اللي المستخدم كتبه.
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final typed = _pharmacy.text.trim().isNotEmpty ||
            _branch.text.trim().isNotEmpty ||
            _owner.text.trim().isNotEmpty ||
            _email.text.trim().isNotEmpty ||
            _password.text.isNotEmpty ||
            _phone.text.trim().isNotEmpty;
        if (!typed) {
          await SystemNavigator.pop();
          return;
        }
        final leave = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text(tr('تقفل الإعداد؟')),
            content: Text(tr('البيانات اللي كتبتها هتضيع وترجع تبدأ من الأول.')),
            actions: [
              TextButton(
                  onPressed: () => Navigator.of(ctx).pop(false),
                  child: Text(tr('كمّل الإعداد'))),
              TextButton(
                  onPressed: () => Navigator.of(ctx).pop(true),
                  child: Text(tr('اقفل'))),
            ],
          ),
        );
        if (leave == true) await SystemNavigator.pop();
      },
      child: Scaffold(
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
                  Icon(Icons.storefront_rounded,
                      size: 32, color: PharmColors.primaryOf(context)),
                  const SizedBox(height: 8),
                  Text(
                    tr('إعداد الصيدلية أول مرة'),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: ink),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    tr('البيانات دي بتتحفظ على السيرفر المحلي وبس — مفيش إنترنت.'),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, height: 1.5, color: muted),
                  ),
                  const SizedBox(height: 16),
                  if (_loading)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 24),
                      child: Center(child: CircularProgressIndicator()),
                    )
                  else ...[
                    FieldLabel(tr('اسم الصيدلية')),
                    TextField(
                      key: const ValueKey('setup-pharmacy'),
                      controller: _pharmacy,
                      enabled: !_busy,
                      // الخطأ يختفي أول ما المستخدم يصلّح الحقل.
                      onChanged: (_) {
                        if (_nameError != null) setState(() => _nameError = null);
                      },
                      decoration: InputDecoration(errorText: _nameError),
                    ),
                    const SizedBox(height: 6),
                    FieldLabel(tr('اسم الفرع')),
                    TextField(
                      key: const ValueKey('setup-branch'),
                      controller: _branch,
                      enabled: !_busy,
                      decoration: const InputDecoration(),
                    ),
                    const SizedBox(height: 6),
                    FieldLabel(tr('اسم المالك')),
                    TextField(
                      key: const ValueKey('setup-owner'),
                      controller: _owner,
                      enabled: !_busy,
                      decoration: const InputDecoration(),
                    ),
                    const SizedBox(height: 6),
                    FieldLabel(tr('بريد المالك')),
                    TextField(
                      key: const ValueKey('setup-email'),
                      controller: _email,
                      enabled: !_busy,
                      keyboardType: TextInputType.emailAddress,
                      textDirection: TextDirection.ltr,
                      onChanged: (_) {
                        if (_emailError != null) setState(() => _emailError = null);
                      },
                      decoration: InputDecoration(
                        hintText: 'name@pharmacy.com',
                        errorText: _emailError,
                      ),
                    ),
                    const SizedBox(height: 6),
                    FieldLabel(tr('كلمة المرور')),
                    TextField(
                      key: const ValueKey('setup-password'),
                      controller: _password,
                      enabled: !_busy,
                      obscureText: true,
                      textDirection: TextDirection.ltr,
                      onChanged: (_) {
                        if (_passwordError != null) setState(() => _passwordError = null);
                      },
                      decoration: InputDecoration(errorText: _passwordError),
                    ),
                    const SizedBox(height: 6),
                    FieldLabel(tr('تليفون الصيدلية (اختياري)')),
                    TextField(
                      key: const ValueKey('setup-phone'),
                      controller: _phone,
                      enabled: !_busy,
                      keyboardType: TextInputType.phone,
                      textDirection: TextDirection.ltr,
                      decoration: const InputDecoration(),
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
                      key: const ValueKey('setup-submit'),
                      onPressed: _busy ? null : _submit,
                      child: _busy
                          ? const SizedBox(
                              width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                          : Text(tr('تجهيز الصيدلية')),
                    ),
                    if (_offline)
                      TextButton(
                        onPressed: _busy ? null : _check,
                        child: Text(tr('حاول تاني')),
                      ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
      ),
    );
  }
}
