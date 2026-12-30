import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import 'keys.dart';
import 'license.dart';
import 'renewal.dart';
import 'store.dart';

const Color _brand = Color(0xFF0F6E5C);
const Color _bg = Color(0xFFF5F7F6);
const String supportPhone = '01206705729';

void main() {
  runApp(const ToolsApp());
}

class ToolsApp extends StatelessWidget {
  const ToolsApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'أداة تراخيص PharmaDesk',
      debugShowCheckedModeBanner: false,
      locale: const Locale('ar', 'EG'),
      supportedLocales: const <Locale>[Locale('ar', 'EG')],
      localizationsDelegates: const <LocalizationsDelegate<dynamic>>[
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      theme: ThemeData(
        useMaterial3: true,
        fontFamily: 'Tajawal',
        scaffoldBackgroundColor: _bg,
        colorScheme: ColorScheme.fromSeed(seedColor: _brand),
        inputDecorationTheme: InputDecorationTheme(
          filled: true,
          fillColor: Colors.white,
          border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(12),
            borderSide: BorderSide(color: Colors.black.withValues(alpha: 0.12)),
          ),
          enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(12),
            borderSide: BorderSide(color: Colors.black.withValues(alpha: 0.12)),
          ),
        ),
      ),
      builder: (BuildContext context, Widget? child) =>
          Directionality(textDirection: TextDirection.rtl, child: child!),
      home: const UnlockGate(),
    );
  }
}

// --------------------------------------------------------------- فتح المفتاح

class UnlockGate extends StatefulWidget {
  const UnlockGate({super.key});

  @override
  State<UnlockGate> createState() => _UnlockGateState();
}

class _UnlockGateState extends State<UnlockGate> {
  Uint8List? _seed;

  @override
  Widget build(BuildContext context) {
    final seed = _seed;
    if (seed == null) {
      return UnlockScreen(
        onUnlocked: (Uint8List value) => setState(() => _seed = value),
      );
    }
    return HomeShell(
      signer: LicenseSigner(seed: seed, publicKeyB64: productionPublicKeyB64),
      onLock: () => setState(() => _seed = null),
    );
  }
}

class UnlockScreen extends StatefulWidget {
  const UnlockScreen({super.key, required this.onUnlocked});

  final ValueChanged<Uint8List> onUnlocked;

  @override
  State<UnlockScreen> createState() => _UnlockScreenState();
}

class _UnlockScreenState extends State<UnlockScreen> {
  final TextEditingController _passCtrl = TextEditingController();
  String? _boxText;
  String _boxSource = 'المفتاح المدموج في التطبيق';
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _passCtrl.dispose();
    super.dispose();
  }

  Future<String> _loadBox() async {
    final cached = _boxText;
    if (cached != null) return cached;
    final text = await rootBundle.loadString('assets/license-key.enc');
    _boxText = text;
    return text;
  }

  Future<void> _pickBoxFile() async {
    try {
      final picked = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: const <String>['enc', 'json'],
      );
      if (picked.isEmpty) return;
      final file = picked.first.xFile;
      final text = await file.readAsString();
      if (!mounted) return;
      setState(() {
        _boxText = text;
        _boxSource = file.name;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = 'مقدرتش أقرا الملف: $e');
    }
  }

  Future<void> _open() async {
    final pass = _passCtrl.text;
    if (pass.isEmpty) {
      setState(() => _error = 'اكتب العبارة السرية');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final box = await _loadBox();
      final seed = KeyBox.decrypt(box, pass);
      final signer =
          LicenseSigner(seed: seed, publicKeyB64: productionPublicKeyB64);
      final ok = await signer.matchesPublicKey();
      if (!mounted) return;
      if (!ok) {
        // العبارة كانت صح (فك التشفير نجح) بس الملف بتاع زوج مفاتيح تاني.
        // بنعرض بصمة المفتاح اللي جوه + بصمة اللي التطبيق بيثق فيه، عشان
        // نعرف نطابقهم من غير ما حد يبعت العبارة السرية.
        final got = await signer.publicKeyFingerprint();
        final want = LicenseSigner.fingerprintOfB64(productionPublicKeyB64);
        if (!mounted) return;
        setState(() {
          _busy = false;
          _error = 'الملف ده مش بتاع نسخة الإنتاج.\n'
              'بصمة المفتاح اللي جوه الملف: $got\n'
              'بصمة مفتاح نسخة الإنتاج: $want';
        });
        return;
      }
      _passCtrl.clear();
      setState(() => _busy = false);
      widget.onUnlocked(seed);
    } on LicenseException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.message;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = 'حصل خطأ: $e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: <Widget>[
                  Container(
                    padding: const EdgeInsets.symmetric(vertical: 26),
                    decoration: BoxDecoration(
                      color: _brand,
                      borderRadius: BorderRadius.circular(18),
                    ),
                    child: const Column(
                      children: <Widget>[
                        Icon(Icons.vpn_key_rounded, color: Colors.white, size: 40),
                        SizedBox(height: 8),
                        Text(
                          'أداة تراخيص PharmaDesk',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 19,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        SizedBox(height: 4),
                        Text(
                          'بتشتغل من غير إنترنت — على الموبايل بس',
                          style: TextStyle(color: Colors.white70, fontSize: 12.5),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 20),
                  TextField(
                    controller: _passCtrl,
                    obscureText: true,
                    enabled: !_busy,
                    textInputAction: TextInputAction.done,
                    onSubmitted: (_) => _open(),
                    decoration: const InputDecoration(
                      labelText: 'العبارة السرية للمفتاح',
                      prefixIcon: Icon(Icons.lock_outline_rounded),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: <Widget>[
                      const Icon(Icons.description_outlined, size: 16),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          _boxSource,
                          style: const TextStyle(fontSize: 12),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      TextButton(
                        onPressed: _busy ? null : _pickBoxFile,
                        child: const Text('غيّر الملف'),
                      ),
                    ],
                  ),
                  if (_error != null) ...<Widget>[
                    const SizedBox(height: 8),
                    Text(
                      _error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                  const SizedBox(height: 14),
                  FilledButton.icon(
                    onPressed: _busy ? null : _open,
                    icon: _busy
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.lock_open_rounded, size: 18),
                    label: Text(_busy ? 'بيفك التشفير…' : 'افتح الأداة'),
                    style: FilledButton.styleFrom(
                      minimumSize: const Size.fromHeight(48),
                    ),
                  ),
                  const SizedBox(height: 16),
                  const Text(
                    'المفتاح الخاص مشفّر (AES-256-GCM + scrypt) ومش بيتحفظ على الجهاز. '
                    'العبارة السرية بتتكتب كل مرة وبتتمسح من الذاكرة بعد الفتح.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 11.5, height: 1.6, color: Colors.black54),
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

// ------------------------------------------------------------------ الشاشة

class HomeShell extends StatefulWidget {
  const HomeShell({super.key, required this.signer, required this.onLock});

  final LicenseSigner signer;
  final VoidCallback onLock;

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  Register _register = Register.empty;
  bool _loading = true;
  int _tab = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final register = await RegisterStore.load();
    if (!mounted) return;
    setState(() {
      _register = register;
      _loading = false;
    });
  }

  Future<void> _setRegister(Register register) async {
    await RegisterStore.save(register);
    if (!mounted) return;
    setState(() => _register = register);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('أداة التراخيص'),
        backgroundColor: _brand,
        foregroundColor: Colors.white,
        actions: <Widget>[
          IconButton(
            tooltip: 'اقفل الأداة',
            onPressed: widget.onLock,
            icon: const Icon(Icons.lock_rounded),
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : IndexedStack(
              index: _tab,
              children: <Widget>[
                IssueTab(
                  signer: widget.signer,
                  register: _register,
                  onRegisterChanged: _setRegister,
                ),
                RegisterTab(register: _register),
                const HelpTab(),
              ],
            ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (int i) => setState(() => _tab = i),
        destinations: const <NavigationDestination>[
          NavigationDestination(
            icon: Icon(Icons.add_circle_outline),
            selectedIcon: Icon(Icons.add_circle),
            label: 'إصدار مفتاح',
          ),
          NavigationDestination(
            icon: Icon(Icons.list_alt_outlined),
            selectedIcon: Icon(Icons.list_alt),
            label: 'السجل',
          ),
          NavigationDestination(
            icon: Icon(Icons.help_outline),
            selectedIcon: Icon(Icons.help),
            label: 'مساعدة',
          ),
        ],
      ),
    );
  }
}

// ------------------------------------------------------------- إصدار مفتاح

class IssueTab extends StatefulWidget {
  const IssueTab({
    super.key,
    required this.signer,
    required this.register,
    required this.onRegisterChanged,
  });

  final LicenseSigner signer;
  final Register register;
  final Future<void> Function(Register register) onRegisterChanged;

  @override
  State<IssueTab> createState() => _IssueTabState();
}

class _IssueTabState extends State<IssueTab> {
  final TextEditingController _pharmacyCtrl = TextEditingController();
  final TextEditingController _requestCtrl = TextEditingController();
  final TextEditingController _serialCtrl = TextEditingController();
  RequestInfo? _info;
  String? _parseError;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _serialCtrl.text = widget.register.nextSerial.toString();
  }

  @override
  void didUpdateWidget(covariant IssueTab oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_serialCtrl.text.trim().isEmpty ||
        _serialCtrl.text.trim() == oldWidget.register.nextSerial.toString()) {
      _serialCtrl.text = widget.register.nextSerial.toString();
    }
  }

  @override
  void dispose() {
    _pharmacyCtrl.dispose();
    _requestCtrl.dispose();
    _serialCtrl.dispose();
    super.dispose();
  }

  void _parse(String text) {
    final trimmed = text.trim();
    if (trimmed.isEmpty) {
      setState(() {
        _info = null;
        _parseError = null;
      });
      return;
    }
    try {
      final info = parseRequest(trimmed);
      setState(() {
        _info = info;
        _parseError = null;
      });
    } on LicenseException catch (e) {
      setState(() {
        _info = null;
        _parseError = e.message;
      });
    }
  }

  void _snack(String message) {
    ScaffoldMessenger.of(context)
      ..clearSnackBars()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _issue() async {
    final info = _info;
    if (info == null) {
      _snack('اكتب كود الاشتراك الأول');
      return;
    }
    final serial = int.tryParse(_serialCtrl.text.trim());
    if (serial == null || serial < 1 || serial > 0xffffff) {
      _snack('المسلسل لازم رقم صحيح بين 1 و16777215');
      return;
    }
    if (widget.register.hasSerial(serial)) {
      _snack('المسلسل $serial مستخدم قبل كده في السجل — خليك على اللي بعده');
      return;
    }
    setState(() => _busy = true);
    try {
      final now = DateTime.now();
      final random = Random.secure();
      final nonce =
          Uint8List.fromList(List<int>.generate(4, (_) => random.nextInt(256)));
      // (v1.1.0) التجديد المبكر: لو الجهاز ده ليه مفتاح ساري في السجل، المدة
      // الجديدة بتبدأ من تاريخ انتهائه — الأيام المتبقية بتتضاف مش بتضيع.
      final priorExpiry = widget.register.latestExpiryFor(info.deviceCode);
      final carried = carriedDays(now: now, priorExpiry: priorExpiry);
      final expires = renewalExpiry(
        now: now,
        planDays: info.plan.days,
        priorExpiry: priorExpiry,
      );
      final key = await widget.signer.issue(
        deviceHashBytes: info.deviceHash,
        planCode: info.plan.code,
        serial: serial,
        nonce: nonce,
        issuedAtMs: now.millisecondsSinceEpoch,
        expiresAtMs: expires?.millisecondsSinceEpoch,
      );
      final nonceHex = nonce
          .map((int b) => b.toRadixString(16).padLeft(2, '0'))
          .join();
      if (widget.register.hasKey(key) || widget.register.hasNonce(nonceHex)) {
        if (!mounted) return;
        setState(() => _busy = false);
        _snack('اتولد مفتاح مطابق للسجل — مش هيتسجل. جرّب تاني.');
        return;
      }
      final entry = RegisterEntry(
        serial: serial,
        pharmacy: _pharmacyCtrl.text.trim().isEmpty
            ? '(بدون اسم)'
            : _pharmacyCtrl.text.trim(),
        planCode: info.plan.code,
        planLabel: info.plan.label,
        price: info.plan.price,
        deviceCode: info.deviceCode,
        requestCode: info.code,
        issuedAt: _isoDate(now),
        expiresAt: expires == null ? null : _isoDate(expires),
        expiresAtMs: expires?.millisecondsSinceEpoch,
        perpetual: info.plan.perpetual,
        nonce: nonceHex,
        key: key,
        createdAt: now.toUtc().toIso8601String(),
      );
      await widget.onRegisterChanged(widget.register.withEntry(entry));
      if (!mounted) return;
      setState(() {
        _busy = false;
        _requestCtrl.clear();
        _info = null;
        _parseError = null;
        _serialCtrl.text = widget.register.nextSerial.toString();
      });
      if (carried > 0) {
        _snack('الجهاز ده كان ليه $carried يوم متبقية — اتضافوا على المدة الجديدة');
      }
      await showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.white,
        builder: (BuildContext context) => _IssuedSheet(entry: entry),
      );
    } on LicenseException catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      _snack(e.message);
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      _snack('حصل خطأ: $e');
    }
  }

  static String _isoDate(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) {
    final info = _info;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        TextField(
          controller: _pharmacyCtrl,
          textInputAction: TextInputAction.next,
          decoration: const InputDecoration(
            labelText: 'اسم الصيدلية',
            prefixIcon: Icon(Icons.storefront_outlined),
          ),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _requestCtrl,
          onChanged: _parse,
          textCapitalization: TextCapitalization.characters,
          style: const TextStyle(
            fontFamily: 'monospace',
            fontSize: 15,
            letterSpacing: 1,
          ),
          decoration: InputDecoration(
            labelText: 'كود الاشتراك (REQ2-…)',
            hintText: 'REQ2-XXXX-XXXX-XXXX-XXXX-XXXX',
            prefixIcon: const Icon(Icons.pin_outlined),
            errorText: _parseError,
            suffixIcon: IconButton(
              tooltip: 'لصق',
              icon: const Icon(Icons.content_paste_rounded, size: 18),
              onPressed: () async {
                final data = await Clipboard.getData(Clipboard.kTextPlain);
                final text = data?.text?.trim() ?? '';
                if (text.isEmpty) return;
                _requestCtrl.text = text;
                _parse(text);
              },
            ),
          ),
        ),
        const SizedBox(height: 12),
        if (info != null)
          Card(
            elevation: 0,
            color: Colors.white,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: BorderSide(color: _brand.withValues(alpha: 0.25)),
            ),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      const Icon(Icons.verified_outlined, color: _brand, size: 20),
                      const SizedBox(width: 6),
                      Text(
                        'كود سليم — ${info.plan.label}',
                        style: const TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 14,
                        ),
                      ),
                      const Spacer(),
                      Text(
                        '${info.plan.price} جنيه',
                        style: const TextStyle(
                          fontWeight: FontWeight.w800,
                          color: _brand,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  _kv('كود الجهاز', info.deviceCode),
                  _kv(
                    'المدة',
                    info.plan.perpetual ? 'دائم' : '${info.plan.days} يوم',
                  ),
                  if (info.legacy)
                    const Padding(
                      padding: EdgeInsets.only(top: 6),
                      child: Text(
                        'ده كود قديم (REQ1) — لسه مقبول.',
                        style: TextStyle(fontSize: 11.5, color: Colors.orange),
                      ),
                    ),
                ],
              ),
            ),
          ),
        const SizedBox(height: 12),
        TextField(
          controller: _serialCtrl,
          keyboardType: TextInputType.number,
          inputFormatters: <TextInputFormatter>[
            FilteringTextInputFormatter.digitsOnly,
          ],
          decoration: const InputDecoration(
            labelText: 'المسلسل',
            helperText: 'بيزيد لوحده — تقدر تعدّله قبل الإصدار',
            prefixIcon: Icon(Icons.numbers_rounded),
          ),
        ),
        const SizedBox(height: 16),
        FilledButton.icon(
          onPressed: _busy || info == null ? null : _issue,
          icon: _busy
              ? const SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.vpn_key_rounded, size: 18),
          label: Text(_busy ? 'بيوقّع المفتاح…' : 'اطلع المفتاح'),
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(50)),
        ),
        const SizedBox(height: 10),
        const Text(
          'المفتاح بيتسجل في السجل أوتوماتيك، ومش بيتولد مرتين لنفس المسلسل.',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 11.5, color: Colors.black54),
        ),
      ],
    );
  }

  Widget _kv(String label, String value) => Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Row(
          children: <Widget>[
            SizedBox(
              width: 92,
              child: Text(
                label,
                style: const TextStyle(fontSize: 12, color: Colors.black54),
              ),
            ),
            Expanded(
              child: SelectableText(
                value,
                style: const TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                  fontFamily: 'monospace',
                ),
              ),
            ),
          ],
        ),
      );
}

class _IssuedSheet extends StatelessWidget {
  const _IssuedSheet({required this.entry});

  final RegisterEntry entry;

  Future<void> _share(BuildContext context) async {
    await SharePlus.instance.share(
      ShareParams(
        text: 'مفتاح PharmaDesk — ${entry.pharmacy}\n'
            'الخطة: ${entry.planLabel}\n'
            'المسلسل: ${entry.serial}\n'
            '${entry.perpetual ? 'دائم' : 'ينتهي: ${entry.expiresAt}'}\n\n'
            '${prettyKey(entry.key)}',
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(
          left: 16,
          right: 16,
          top: 18,
          bottom: 16 + MediaQuery.of(context).viewInsets.bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Row(
              children: <Widget>[
                const Icon(Icons.check_circle_rounded, color: _brand),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'المفتاح جاهز — ${entry.pharmacy}',
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 15,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: _bg,
                borderRadius: BorderRadius.circular(12),
              ),
              child: SelectableText(
                prettyKey(entry.key),
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontFamily: 'monospace',
                  fontSize: 13,
                  height: 1.6,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              'المسلسل ${entry.serial} • ${entry.planLabel} • '
              '${entry.perpetual ? 'دائم' : 'ينتهي ${entry.expiresAt}'}',
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 12, color: Colors.black54),
            ),
            const SizedBox(height: 14),
            Row(
              children: <Widget>[
                Expanded(
                  child: FilledButton.icon(
                    onPressed: () async {
                      await Clipboard.setData(ClipboardData(text: entry.key));
                      if (!context.mounted) return;
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(content: Text('المفتاح اتنسخ')),
                      );
                    },
                    icon: const Icon(Icons.copy_rounded, size: 18),
                    label: const Text('نسخ'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => _share(context),
                    icon: const Icon(Icons.share_rounded, size: 18),
                    label: const Text('مشاركة'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ السجل

class RegisterTab extends StatefulWidget {
  const RegisterTab({super.key, required this.register});

  final Register register;

  @override
  State<RegisterTab> createState() => _RegisterTabState();
}

class _RegisterTabState extends State<RegisterTab> {
  final TextEditingController _searchCtrl = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _export() async {
    try {
      final dir = await getTemporaryDirectory();
      final file = File(p.join(dir.path, 'pharmadesk-licenses.csv'));
      await file.writeAsString(registerToCsv(widget.register));
      await SharePlus.instance.share(
        ShareParams(
          files: <XFile>[XFile(file.path)],
          text: 'سجل مفاتيح PharmaDesk (${widget.register.entries.length})',
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('فشل التصدير: $e')));
    }
  }

  Future<void> _shareEntry(RegisterEntry entry) async {
    await SharePlus.instance.share(
      ShareParams(
        text: '${entry.pharmacy}\n${entry.planLabel} — ${entry.price} جنيه\n'
            '${entry.perpetual ? 'دائم' : 'ينتهي ${entry.expiresAt}'}\n\n'
            '${prettyKey(entry.key)}',
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final rows = widget.register.search(_query);
    return Column(
      children: <Widget>[
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
          child: Row(
            children: <Widget>[
              Expanded(
                child: TextField(
                  controller: _searchCtrl,
                  onChanged: (String v) => setState(() => _query = v),
                  decoration: const InputDecoration(
                    isDense: true,
                    hintText: 'دوّر باسم الصيدلية أو المسلسل أو الكود',
                    prefixIcon: Icon(Icons.search_rounded, size: 18),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filledTonal(
                tooltip: 'تصدير CSV',
                onPressed: widget.register.entries.isEmpty ? null : _export,
                icon: const Icon(Icons.ios_share_rounded, size: 20),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 18),
          child: Row(
            children: <Widget>[
              Text(
                '${widget.register.entries.length} مفتاح',
                style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
              ),
              const Spacer(),
              Text(
                'الإجمالي ${widget.register.totalPrice} جنيه',
                style: const TextStyle(fontSize: 12.5, color: Colors.black54),
              ),
            ],
          ),
        ),
        const SizedBox(height: 6),
        Expanded(
          child: rows.isEmpty
              ? const Center(
                  child: Text(
                    'السجل فاضي — أول مفتاح تطلّعه هيظهر هنا.',
                    style: TextStyle(color: Colors.black54),
                  ),
                )
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 20),
                  itemCount: rows.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 6),
                  itemBuilder: (BuildContext context, int i) {
                    final e = rows[i];
                    return Card(
                      elevation: 0,
                      color: Colors.white,
                      child: ListTile(
                        dense: true,
                        title: Text(
                          '${e.serial}. ${e.pharmacy}',
                          style: const TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 13.5,
                          ),
                        ),
                        subtitle: Text(
                          '${e.planLabel} — ${e.price} جنيه • '
                          '${e.perpetual ? 'دائم' : 'ينتهي ${e.expiresAt}'}',
                          style: const TextStyle(fontSize: 11.5),
                        ),
                        trailing: IconButton(
                          tooltip: 'مشاركة',
                          onPressed: () => _shareEntry(e),
                          icon: const Icon(Icons.share_rounded, size: 18),
                        ),
                        onTap: () => showModalBottomSheet<void>(
                          context: context,
                          backgroundColor: Colors.white,
                          builder: (BuildContext context) => _IssuedSheet(entry: e),
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }
}

// --------------------------------------------------------------- مساعدة

class HelpTab extends StatelessWidget {
  const HelpTab({super.key});

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.all(18),
      children: const <Widget>[
        Text(
          'إزاي تطلّع مفتاح',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
        ),
        SizedBox(height: 8),
        Text(
          '١) العميل بيفتح PharmaDesk على جهاز السيرفر، وشاشة القفل بتعرض '
          'كود اشتراك شكله REQ2-XXXX-XXXX-XXXX-XXXX-XXXX.\n'
          '٢) تكتب اسم الصيدلية والكود هنا (أو تلصقه).\n'
          '٣) تتأكد إن الخطة ظهرت صح، وتدوس «اطلع المفتاح».\n'
          '٤) تبعت المفتاح للعميل، وهو بيلصقه في شاشة الترخيص على نفس الجهاز.\n'
          '٥) المفتاح بيتسجل في «السجل» أوتوماتيك — تقدر تصدّره CSV في أي وقت.',
          style: TextStyle(fontSize: 13, height: 1.8),
        ),
        SizedBox(height: 16),
        Text(
          'حاجات مهمة',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
        ),
        SizedBox(height: 8),
        Text(
          '• كود الاشتراك ثابت لنفس الجهاز ونفس الخطة — لو العميل قفل الشاشة '
          'وفتحها تاني هيلاقي نفس الكود، وده طبيعي.\n'
          '• المفتاح مربوط بجهاز السيرفر نفسه. الأجهزة الفرعية بتاخد الترخيص '
          'من السيرفر — مفيش كود ولا مفتاح عليها.\n'
          '• الحد ٣ أجهزة (السيرفر + اتنين) — السيرفر بيعدّ ويرفض الرابع.\n'
          '• المفتاح بيتولد مرة واحدة: مفيش توليد مكرر لنفس المسلسل أو نفس القيمة.\n'
          '• السجل تراكمي — مفيش حذف ولا تعديل لمفتاح اتطلع.',
          style: TextStyle(fontSize: 13, height: 1.8),
        ),
        SizedBox(height: 16),
        Text(
          'الأمان',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
        ),
        SizedBox(height: 8),
        Text(
          'المفتاح الخاص مشفّر جوه التطبيق (AES-256-GCM + scrypt)، والعبارة '
          'السرية مش بتتخزن على الجهاز ولا بتتبعت لأي مكان. التطبيق بيشتغل '
          'من غير إنترنت خالص.',
          style: TextStyle(fontSize: 13, height: 1.8),
        ),
        SizedBox(height: 18),
        Divider(),
        SizedBox(height: 8),
        Text(
          'الدعم: 01206705729',
          style: TextStyle(fontSize: 13, fontWeight: FontWeight.w800),
        ),
        SizedBox(height: 4),
        Text(
          'الإصدار 1.1.0',
          style: TextStyle(fontSize: 12, color: Colors.black54),
        ),
      ],
    );
  }
}

/// بيتحول لـString من JSON لو احتجنا نطبع السجل للفحص.
String registerDebugJson(Register register) =>
    jsonEncode(register.entries.map((RegisterEntry e) => e.toJson()).toList());
