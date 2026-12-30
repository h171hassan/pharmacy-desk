import 'dart:async';

import 'package:flutter/material.dart';

import '../app/i18n.dart';
import '../app/theme.dart';
import '../data/maintenance_api.dart';
import '../widgets/common.dart';

/// شاشة أول تركيب: إنشاء حساب الصيانة.
///
/// **مفيش اسم مستخدم ثابت ولا كلمة سر جاهزة في البرنامج.** المالك بيختار
/// الاتنين، واللي بيتخزن على السيرفر بصمة كلمة السر بس.
class MaintenanceSetupScreen extends StatefulWidget {
  const MaintenanceSetupScreen({super.key, required this.api, required this.onDone});

  final MaintenanceApi api;
  final VoidCallback onDone;

  @override
  State<MaintenanceSetupScreen> createState() => _MaintenanceSetupScreenState();
}

class _MaintenanceSetupScreenState extends State<MaintenanceSetupScreen> {
  final _user = TextEditingController();
  final _pass = TextEditingController();
  final _confirm = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _user.dispose();
    _pass.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _create() async {
    final username = _user.text.trim();
    final password = _pass.text;
    if (username.length < 3) {
      setState(() => _error = tr('اسم المستخدم لازم 3 حروف على الأقل'));
      return;
    }
    if (password.length < 12) {
      setState(() => _error = tr('كلمة السر لازم 12 حرف على الأقل'));
      return;
    }
    if (password != _confirm.text) {
      setState(() => _error = tr('كلمة السر والتأكيد مش زي بعض'));
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.setup(username, password);
      if (!mounted) return;
      widget.onDone();
    } on MaintenanceException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('maintenance-setup'),
      backgroundColor: PharmColors.bg,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 480),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Icon(Icons.engineering_outlined, size: 42, color: PharmColors.primaryOf(context)),
                  const SizedBox(height: 10),
                  Text(
                    tr('إنشاء حساب الصيانة'),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: PharmColors.inkOf(context)),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    tr('الحساب ده للصيانة والدعم الفني على السيرفر. بيتعمل مرة واحدة، واسم المستخدم وكلمة السر من اختيارك — مفيش اسم أو كلمة سر جاهزة في البرنامج.'),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, height: 1.6, color: PharmColors.mutedOf(context)),
                  ),
                  const SizedBox(height: 18),
                  TextField(
                    key: const ValueKey('maintenance-username'),
                    controller: _user,
                    enabled: !_busy,
                    decoration: InputDecoration(labelText: tr('اسم المستخدم'), prefixIcon: const Icon(Icons.person_outline)),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    key: const ValueKey('maintenance-password'),
                    controller: _pass,
                    enabled: !_busy,
                    obscureText: true,
                    decoration: InputDecoration(
                      labelText: tr('كلمة السر'),
                      helperText: tr('12 حرف على الأقل'),
                      prefixIcon: const Icon(Icons.lock_outline),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    key: const ValueKey('maintenance-confirm'),
                    controller: _confirm,
                    enabled: !_busy,
                    obscureText: true,
                    decoration: InputDecoration(labelText: tr('تأكيد كلمة السر'), prefixIcon: const Icon(Icons.lock_outline)),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 10),
                    Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error, fontSize: 12.5)),
                  ],
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    key: const ValueKey('maintenance-create'),
                    onPressed: _busy ? null : _create,
                    icon: _busy
                        ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.check_rounded, size: 18),
                    label: Text(_busy ? tr('بيتحفظ…') : tr('إنشاء الحساب')),
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    tr('نسيت كلمة السر بعد كده؟ مفيش استرجاع من التطبيق: الاسترجاع يدوي على جهاز السيرفر — استرجاع نسخة احتياطية، أو مسح الحساب وإعادة إنشائه من نفس الشاشة دي.'),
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
}

/// دخول الصيانة — من شاشة الدخول أو شاشة القفل.
class MaintenanceLoginScreen extends StatefulWidget {
  const MaintenanceLoginScreen({super.key, required this.api, this.onClose});

  final MaintenanceApi api;
  final VoidCallback? onClose;

  @override
  State<MaintenanceLoginScreen> createState() => _MaintenanceLoginScreenState();
}

class _MaintenanceLoginScreenState extends State<MaintenanceLoginScreen> {
  final _user = TextEditingController();
  final _pass = TextEditingController();
  bool _busy = false;
  String? _error;
  int _wait = 0;
  Timer? _timer;

  @override
  void dispose() {
    _timer?.cancel();
    _user.dispose();
    _pass.dispose();
    super.dispose();
  }

  void _startWait(int seconds) {
    _timer?.cancel();
    setState(() => _wait = seconds);
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) return;
      setState(() => _wait = _wait > 1 ? _wait - 1 : 0);
      if (_wait <= 0) t.cancel();
    });
  }

  Future<void> _login() async {
    if (_wait > 0) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.api.login(_user.text.trim(), _pass.text);
      if (!mounted) return;
      setState(() => _busy = false);
      final nav = Navigator.of(context);
      await nav.push(MaterialPageRoute<void>(
        builder: (_) => MaintenanceDashboardScreen(api: widget.api),
      ));
    } on MaintenanceException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.message;
      });
      if (e.retryAfter > 0) _startWait(e.retryAfter);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('maintenance-login'),
      appBar: AppBar(
        title: Text(tr('دخول الصيانة')),
        leading: widget.onClose == null ? null : IconButton(icon: const Icon(Icons.close), onPressed: widget.onClose),
      ),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    key: const ValueKey('maintenance-login-username'),
                    controller: _user,
                    enabled: !_busy,
                    decoration: InputDecoration(labelText: tr('اسم المستخدم'), prefixIcon: const Icon(Icons.person_outline)),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    key: const ValueKey('maintenance-login-password'),
                    controller: _pass,
                    enabled: !_busy,
                    obscureText: true,
                    onSubmitted: (_) => _login(),
                    decoration: InputDecoration(labelText: tr('كلمة السر'), prefixIcon: const Icon(Icons.lock_outline)),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 10),
                    Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error, fontSize: 12.5)),
                  ],
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    key: const ValueKey('maintenance-login-submit'),
                    onPressed: _busy || _wait > 0 ? null : _login,
                    icon: _busy
                        ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.login_rounded, size: 18),
                    label: Text(_wait > 0 ? trf('استنى {s} ثانية', {'s': _wait}) : tr('دخول')),
                    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                  ),
                  const SizedBox(height: 12),
                  Text(
                    tr('مفيش «نسيت كلمة السر» هنا. الاسترجاع يدوي على جهاز السيرفر: استرجاع نسخة احتياطية أو مسح الحساب وإعادة إنشائه.'),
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
}

/// لوحة الصيانة: حالة النظام، النسخ الاحتياطي، فحص القاعدة، والسجل.
class MaintenanceDashboardScreen extends StatefulWidget {
  const MaintenanceDashboardScreen({super.key, required this.api});

  final MaintenanceApi api;

  @override
  State<MaintenanceDashboardScreen> createState() => _MaintenanceDashboardScreenState();
}

class _MaintenanceDashboardScreenState extends State<MaintenanceDashboardScreen> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _busy = false;
  String _note = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final data = await widget.api.overview();
      if (!mounted) return;
      setState(() {
        _data = data;
        _busy = false;
      });
    } on MaintenanceException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.message;
      });
    }
  }

  Future<void> _run(String label, Future<Map<String, dynamic>> Function() action) async {
    setState(() {
      _busy = true;
      _note = '';
    });
    try {
      final out = await action();
      if (!mounted) return;
      setState(() {
        _busy = false;
        _note = '$label: ${out['healthy'] == true ? tr('سليمة') : tr('تمت')}';
      });
      await _load();
    } on MaintenanceException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _note = '$label: ${e.message}';
      });
    }
  }

  Future<void> _showLog() async {
    try {
      final out = await widget.api.log();
      if (!mounted) return;
      final actions = (out['actions'] as List<dynamic>? ?? []);
      await showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        builder: (ctx) => DraggableScrollableSheet(
          expand: false,
          initialChildSize: 0.7,
          builder: (ctx2, controller) => ListView.builder(
            controller: controller,
            padding: const EdgeInsets.all(14),
            itemCount: actions.length + 1,
            itemBuilder: (ctx3, i) {
              if (i == 0) {
                return Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text(tr('سجل عمليات الصيانة'), style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15)),
                );
              }
              final a = actions[i - 1] as Map<String, dynamic>;
              final ok = Number(a['ok']) == 1;
              return ListTile(
                dense: true,
                leading: Icon(ok ? Icons.check_circle_outline : Icons.error_outline,
                    color: ok ? Colors.green : Colors.red, size: 18),
                title: Text('${a['action']} — ${a['note'] ?? ''}', style: const TextStyle(fontSize: 12.5)),
                subtitle: Text('${a['at']} • ${a['ip'] ?? ''}', style: const TextStyle(fontSize: 11)),
              );
            },
          ),
        ),
      );
    } on MaintenanceException catch (e) {
      if (!mounted) return;
      setState(() => _note = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = _data;
    return Scaffold(
      key: const ValueKey('maintenance-dashboard'),
      appBar: AppBar(
        title: Text(tr('لوحة الصيانة')),
        actions: [
          IconButton(
            tooltip: tr('تحديث'),
            onPressed: _busy ? null : _load,
            icon: const Icon(Icons.refresh_rounded),
          ),
          IconButton(
            tooltip: tr('خروج'),
            onPressed: () async {
              await widget.api.logout();
              if (!mounted) return;
              Navigator.of(context).pop();
            },
            icon: const Icon(Icons.logout_rounded),
          ),
        ],
      ),
      body: _busy && d == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(14),
              children: [
                if (_error != null)
                  Card(
                    color: Theme.of(context).colorScheme.errorContainer,
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Text(_error!, style: const TextStyle(fontSize: 12.5)),
                    ),
                  ),
                if (_note.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text(_note, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                  ),
                if (d != null) ...[
                  _section(tr('النظام'), [
                    _kv(tr('الإصدار'), '${d['version'] ?? ''}'),
                    _kv(tr('الصيدلية'), '${d['pharmacy'] ?? ''}'),
                    _kv(tr('حالة الترخيص'), _licenseState(d)),
                    _kv(tr('المدة'), '${(d['license'] as Map?)?['plan'] ?? ''}'),
                    _kv(tr('الأجهزة'), '${(d['devices'] as Map?)?['active'] ?? 0} / ${(d['devices'] as Map?)?['limit'] ?? 0}'),
                  ]),
                  _section(tr('البيانات'), [
                    _kv(tr('أصناف'), '${(d['counts'] as Map?)?['products'] ?? 0}'),
                    _kv(tr('عملاء'), '${(d['counts'] as Map?)?['customers'] ?? 0}'),
                    _kv(tr('مستخدمين'), '${(d['counts'] as Map?)?['users'] ?? 0}'),
                    _kv(tr('فواتير اليوم'), '${(d['counts'] as Map?)?['sales_today'] ?? 0}'),
                    _kv(
                        tr('إجمالي الفواتير'),
                        // (بند ٧ v1.3.3) الرقم كان بيتطبع زي ما هو (float خام).
                        ((d['counts'] as Map?)?['sales_total'] is num
                            ? ((d['counts'] as Map)['sales_total'] as num).toStringAsFixed(2)
                            : '0.00')),
                    _kv(tr('حجم القاعدة'), _mb((d['db'] as Map?)?['bytes'])),
                  ]),
                  _section(tr('النسخ الاحتياطي'), [
                    _kv(tr('عدد النسخ'), '${(d['backups'] as Map?)?['count'] ?? 0}'),
                    _kv(tr('آخر نسخة'), '${(d['backups'] as Map?)?['latest'] ?? tr('مفيش')}'),
                  ]),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      FilledButton.icon(
                        key: const ValueKey('maintenance-backup'),
                        onPressed: _busy ? null : () => _run(tr('نسخة احتياطية'), widget.api.backup),
                        icon: const Icon(Icons.backup_outlined, size: 18),
                        label: Text(tr('نسخة احتياطية الآن')),
                      ),
                      OutlinedButton.icon(
                        key: const ValueKey('maintenance-check'),
                        onPressed: _busy ? null : () => _run(tr('فحص القاعدة'), widget.api.check),
                        icon: const Icon(Icons.health_and_safety_outlined, size: 18),
                        label: Text(tr('فحص القاعدة')),
                      ),
                      OutlinedButton.icon(
                        key: const ValueKey('maintenance-log'),
                        onPressed: _busy ? null : _showLog,
                        icon: const Icon(Icons.receipt_long_outlined, size: 18),
                        label: Text(tr('السجل')),
                      ),
                    ],
                  ),
                ],
              ],
            ),
    );
  }

  static int Number(Object? v) => v is num ? v.toInt() : int.tryParse('$v') ?? 0;

  static String _mb(Object? bytes) {
    final b = bytes is num ? bytes.toDouble() : 0;
    if (b <= 0) return '—';
    return '${(b / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  /// (بند ١١) «مقفول» كانت بتظهر أثناء التجربة العادية. الحالة بقت تفرّق بين
  /// التجربة والمفتاح السليم والقفل الحقيقي (تجربة منتهية أو ساعة مرجوعة).
  String _licenseState(Map<String, dynamic> d) {
    final lic = (d['license'] as Map?) ?? const {};
    if (lic['locked'] == true) {
      final trialLeft = lic['trial_days_left'];
      if (trialLeft != null && (trialLeft as num) > 0) {
        return trf('الجهاز على التجربة — باقي {days} يوم', {'days': trialLeft});
      }
      return tr('مقفول — التجربة انتهت ومفيش مفتاح');
    }
    if (lic['licensed'] == true) return tr('الترخيص مفعّل');
    final trialLeft = lic['trial_days_left'];
    if (trialLeft != null) {
      return trf('الجهاز على التجربة — باقي {days} يوم', {'days': trialLeft});
    }
    return tr('مفتوح بدون مفتاح');
  }

  Widget _section(String title, List<Widget> rows) => Card(
        margin: const EdgeInsets.only(bottom: 10),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
              const SizedBox(height: 6),
              ...rows,
            ],
          ),
        ),
      );

  Widget _kv(String label, String value) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(
          children: [
            SizedBox(
              width: 110,
              child: Text(label, style: TextStyle(fontSize: 12.5, color: PharmColors.mutedOf(context))),
            ),
            Expanded(
              child: Text(value, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
            ),
          ],
        ),
      );
}
