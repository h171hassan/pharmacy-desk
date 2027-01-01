import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import '../../app/i18n.dart';
import '../../app/root_gate.dart';
import '../../app/theme.dart';
import '../../data/api_client.dart';
import '../../data/local_db.dart';
import '../../data/server_identity.dart';
import '../../data/storage.dart';
import '../../screens/local_connect_screen.dart';
import '../../widgets/common.dart';

/// (بند ٤ v1.4.0) عنوان السيرفر من **جوه** التطبيق وهو مسجّل دخول.
///
/// قبل كده الحوار كان على شاشة الاتصال بس (أول تشغيل / أول ما العنوان يضيع)،
/// فالمستخدم اللي جوّه البرنامج مكانش قادر ينقل الجهاز لسيرفر تاني من غير ما
/// يمسح بيانات التطبيق. الشاشة دي بتعمل نفس اللي `RootGate._connectToServer`
/// بيعمله بالحرف: تتأكد من العنوان (5 ثواني + بصمة `pharmadesk`)، تأكيد صريح
/// إن هوية الجهاز والكاش القديم هيتشالوا، وبعدها الجلسة بتتقفل والجهاز بيرجع
/// لشاشة دخول السيرفر الجديد — والرجوع للسيرفر الأول بزرار واحد وبياناته
/// بترجع من السيرفر نفسه (السحب الكامل بعد المسح).
class ServerAddressScreen extends StatefulWidget {
  const ServerAddressScreen({super.key, this.check, this.apply});

  /// فحص العنوان — قابل للحقن في الاختبارات.
  final Future<bool> Function(String url)? check;

  /// الحفظ والمسح والرجوع للدخول — قابل للحقن في الاختبارات.
  final Future<void> Function(String url)? apply;

  @override
  State<ServerAddressScreen> createState() => _ServerAddressScreenState();
}

class _ServerAddressScreenState extends State<ServerAddressScreen> {
  AppSettings? _settings;
  final _url = TextEditingController();
  bool _busy = false;
  String? _error;
  String? _done;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final s = await AppSettings.load();
    if (!mounted) return;
    setState(() {
      _settings = s;
      _url.text = s.serverUrl;
    });
  }

  @override
  void dispose() {
    _url.dispose();
    super.dispose();
  }

  /// نفس فحص `RootGate._connectToServer`: السيرفر لازم يرد بـ`pharmadesk`.
  Future<bool> _defaultCheck(String url) async {
    try {
      final res = await http.get(Uri.parse('$url/health')).timeout(const Duration(seconds: 5));
      return res.statusCode == 200 && res.body.contains('pharmadesk');
    } catch (_) {
      return false;
    }
  }

  /// الحفظ + مسح الهوية والجلسة + الرجوع لشاشة الدخول.
  Future<void> _defaultApply(String url) async {
    final settings = await AppSettings.load();
    await settings.saveServer(url: url);
    // الجلسة القديمة بتاعة السيرفر القديم — مش صالحة هنا.
    await settings.clearSession();
    // مسح كاش السيرفر القديم فورًا (نفس اللي بيحصل في `_captureContext`)،
    // عشان مفيش صنف/فاتورة/كود صيدلية قديم يظهر على السيرفر الجديد.
    try {
      final db = await LocalDb.instance();
      if (db != null) {
        final api = ApiClient(
          baseUrl: url,
          deviceId: settings.installId,
          tenantSlug: settings.tenantSlug,
          localEdition: true,
        )..sessionCookie = null;
        await ServerIdentity.ensure(db, api);
      }
    } catch (_) {
      // السيرفر لسه مش متاح — المسح هيحصل مع أول دخول ناجح.
    }
    // بوابة التطبيق بتقرا الإعدادات من جديد وترجع لشاشة الدخول.
    RootGate.restartSignal.value++;
  }

  Future<void> _switch(String raw) async {
    final normalized = LocalConnectScreen.normalize(raw);
    if (normalized.isEmpty) {
      setState(() => _error = tr('عنوان السيرفر غير صحيح. اكتبه زي 192.168.1.10:8787'));
      return;
    }
    final current = (_settings?.serverUrl ?? '').trim().replaceAll(RegExp(r'/+$'), '');
    if (normalized == current) {
      setState(() {
        _error = null;
        _done = tr('الجهاز على العنوان ده بالفعل.');
      });
      return;
    }
    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: Text(tr('تبديل السيرفر')),
          content: Text(trf(
            'هتتوصل بسيرفر تاني ({url}). هوية الجهاز والكاش اللي جاي من السيرفر القديم هيتشالوا، والبيانات اللي لسه ما اتزامنتش بتفضل على الجهاز. متأكد؟',
            {'url': normalized},
          )),
          actions: [
            TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: Text(tr('إلغاء'))),
            FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: Text(tr('تبديل'))),
          ],
        ),
      ),
    );
    if (go != true) return;

    setState(() {
      _busy = true;
      _error = null;
      _done = null;
    });
    final reachable = await (widget.check ?? _defaultCheck)(normalized);
    if (!mounted) return;
    if (!reachable) {
      setState(() {
        _busy = false;
        _error = tr('مفيش رد من العنوان ده في 5 ثواني. اتأكد إن جهاز الكاشير شغال والجهازين على نفس الشبكة.');
      });
      return;
    }
    try {
      await (widget.apply ?? _defaultApply)(normalized);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = trf('مش قادر أبدّل السيرفر: {error}', {'error': '$e'});
      });
      return;
    }
    if (!mounted) return;
    setState(() {
      _busy = false;
      _done = tr('اتبدّل السيرفر. سجّل دخول بالسيرفر الجديد.');
    });
  }

  @override
  Widget build(BuildContext context) {
    final settings = _settings;
    final prev = (settings?.prevServerUrl ?? '').trim();
    return Scaffold(
      appBar: AppBar(title: Text(tr('عنوان السيرفر'))),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          PharmCard(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(tr('السيرفر الحالي'),
                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                const SizedBox(height: 4),
                Text(
                  settings == null || settings.serverUrl.trim().isEmpty
                      ? '—'
                      : settings.serverUrl.trim(),
                  style: TextStyle(fontSize: 12.5, color: PharmColors.mutedOf(context)),
                ),
                const SizedBox(height: 14),
                TextField(
                  key: const ValueKey('server-address-field'),
                  controller: _url,
                  textDirection: TextDirection.ltr,
                  decoration: InputDecoration(
                    labelText: tr('عنوان جهاز الكاشير'),
                    hintText: '192.168.1.10:8787',
                    border: const OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  tr('لو العنوان اتغيّر، الجهاز هيمسح هوية السيرفر القديم وكاشه ويرجع لشاشة الدخول. البيانات اللي لسه ما اتزامنتش بتفضل على الجهاز.'),
                  style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context), height: 1.5),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    key: const ValueKey('server-address-save'),
                    onPressed: _busy ? null : () => _switch(_url.text),
                    icon: const Icon(Icons.dns_rounded, size: 18),
                    label: Text(tr('تبديل السيرفر')),
                  ),
                ),
                if (prev.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      key: const ValueKey('server-address-back'),
                      onPressed: _busy
                          ? null
                          : () {
                              _url.text = prev;
                              _switch(prev);
                            },
                      icon: const Icon(Icons.undo_rounded, size: 18),
                      label: Text(trf('الرجوع للسيرفر الأول ({url})', {'url': prev})),
                    ),
                  ),
                ],
                if (_busy)
                  const Padding(
                    padding: EdgeInsets.only(top: 10),
                    child: LinearProgressIndicator(minHeight: 3),
                  ),
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(_error!,
                        style: TextStyle(fontSize: 12, color: PharmColors.dangerOf(context))),
                  ),
                if (_done != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Text(_done!,
                        style: TextStyle(fontSize: 12, color: PharmColors.primaryOf(context))),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
