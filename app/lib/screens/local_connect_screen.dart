import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import '../app/i18n.dart';
import '../app/theme.dart';
import '../data/server_discovery.dart';
import '../widgets/common.dart';

/// الاتصال بسيرفر الصيدلية — النسخة المحلية.
///
/// أول تشغيل على جهاز غير جهاز الكاشير: مفيش عنوان محفوظ، ولا فيه مفتاح
/// سحابي. الشاشة دي بتدوّر على السيرفر على نفس الواي فاي، وبتسمح بكتابة
/// العنوان يدويًا لو البحث فشل، وبتتأكد إن السيرفر بيرد فعلًا قبل ما نكمل.
class LocalConnectScreen extends StatefulWidget {
  const LocalConnectScreen({
    super.key,
    required this.initialUrl,
    required this.onConnect,
    this.discover = true,
  });

  /// العنوان المحفوظ على الجهاز (فاضي أول مرة).
  final String initialUrl;

  /// بيتنادى بالعنوان اللي اتأكدنا إنه شغال.
  final Future<void> Function(String url) onConnect;

  /// البحث التلقائي على الشبكة وقت الفتح (مش في الاختبارات).
  final bool discover;

  /// المنفذ الافتراضي لسيرفر النسخة المحلية.
  static const int defaultPort = 8787;

  /// بيحوّل اللي المستخدم كتبه لعنوان كامل: بيضيف http:// والمنفذ لو ناقصين.
  static String normalize(String input) {
    var v = input.trim();
    if (v.isEmpty) return '';
    if (!v.contains('://')) v = 'http://$v';
    final uri = Uri.tryParse(v);
    if (uri == null || uri.host.isEmpty) return '';
    final hasPort = uri.hasPort && uri.port > 0;
    final port = hasPort ? uri.port : defaultPort;
    return 'http://${uri.host}:$port';
  }

  @override
  State<LocalConnectScreen> createState() => _LocalConnectScreenState();
}

class _LocalConnectScreenState extends State<LocalConnectScreen> {
  late final TextEditingController _url = TextEditingController(
    text: _looksUseful(widget.initialUrl) ? widget.initialUrl : '',
  );
  bool _busy = false;
  bool _discovering = false;
  String? _error;
  String? _found;

  /// 127.0.0.1 على موبايل معناها الموبايل نفسه، مش جهاز الصيدلية.
  static bool _isLoopback(String host) =>
      host == '127.0.0.1' || host == 'localhost' || host == '::1';

  static bool _looksUseful(String url) {
    final v = url.trim();
    if (v.isEmpty) return false;
    final host = Uri.tryParse(v.contains('://') ? v : 'http://$v')?.host ?? '';
    if (host.isEmpty) return false;
    if (Platform.isAndroid || Platform.isIOS) return !_isLoopback(host);
    return true;
  }

  @override
  void initState() {
    super.initState();
    if (widget.discover) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _discover());
    }
  }

  @override
  void dispose() {
    _url.dispose();
    super.dispose();
  }

  Future<void> _discover() async {
    setState(() {
      _discovering = true;
      _error = null;
    });
    DiscoveredServer? found;
    String? failure;
    try {
      found = await ServerDiscovery.find();
    } catch (e) {
      failure = e.toString();
    }
    if (!mounted) return;
    setState(() {
      _discovering = false;
      if (found != null) {
        _url.text = found.url;
        _found = found.name.isEmpty ? found.url : '${found.name} — ${found.url}';
        _error = null;
      } else {
        _error = failure == null
            ? tr('مفيش سيرفر رد على الشبكة. اتأكد إن جهاز الكاشير شغال على نفس الواي فاي، أو اكتب عنوانه تحت.')
            : tr('مش قادر أدوّر على الشبكة على الجهاز ده. اكتب عنوان جهاز الكاشير تحت (زي 192.168.1.10:8787).');
      }
    });
  }

  Future<void> _connect() async {
    FocusScope.of(context).unfocus();
    final raw = _url.text.trim();
    if (raw.isEmpty) {
      setState(() => _error = tr('اكتب عنوان جهاز الكاشير أو اضغط «ابحث على الشبكة».'));
      return;
    }
    final url = LocalConnectScreen.normalize(raw);
    if (url.isEmpty) {
      setState(() => _error = tr('العنوان مش مفهوم. مثال: 192.168.1.10:8787'));
      return;
    }
    final host = Uri.parse(url).host;
    if ((Platform.isAndroid || Platform.isIOS) && _isLoopback(host)) {
      setState(() => _error = tr('127.0.0.1 معناه الجهاز نفسه. على الموبايل اكتب عنوان جهاز الكاشير على الشبكة.'));
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    String? problem;
    try {
      final res = await http
          .get(Uri.parse('$url/health'))
          .timeout(const Duration(seconds: 5));
      if (res.statusCode != 200) {
        problem = trf('السيرفر رد بخطأ ({code}). اتأكد إن العنوان صح.', {'code': res.statusCode});
      } else if (!res.body.contains('pharmadesk')) {
        problem = tr('الجهاز ده بيرد بس مش سيرفر PharmaDesk. راجع العنوان.');
      }
    } catch (e) {
      problem = tr('مفيش رد من العنوان ده. اتأكد إن جهاز الكاشير شغال والجهازين على نفس الشبكة.');
    }
    if (!mounted) return;
    if (problem != null) {
      setState(() {
        _busy = false;
        _error = problem;
      });
      return;
    }
    setState(() {
      _busy = false;
      _found = url;
    });
    await widget.onConnect(url);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('local-connect'),
      backgroundColor: PharmColors.bg,
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 28, 20, 24),
          children: [
            Icon(Icons.lan_outlined, size: 46, color: PharmColors.primaryOf(context)),
            const SizedBox(height: 14),
            Text(tr('سيرفر الصيدلية'),
                textAlign: TextAlign.center,
                style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            Text(
              tr('جهاز الكاشير هو اللي عليه البرنامج والبيانات. الأجهزة التانية بتتصل بيه على نفس شبكة الواي فاي — مفيش إنترنت ولا مفتاح تفعيل سحابي.'),
              textAlign: TextAlign.center,
              style: TextStyle(color: PharmColors.mutedOf(context), fontSize: 12.5),
            ),
            const SizedBox(height: 22),
            PharmCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(tr('عنوان جهاز الكاشير'),
                      style: const TextStyle(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  TextField(
                    controller: _url,
                    textDirection: TextDirection.ltr,
                    keyboardType: TextInputType.url,
                    decoration: InputDecoration(hintText: '192.168.1.10:8787'),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton.icon(
                          onPressed: _busy || _discovering ? null : _discover,
                          icon: _discovering
                              ? const SizedBox(
                                  width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                              : const Icon(Icons.wifi_find_outlined, size: 18),
                          label: Text(_discovering ? tr('بيدوّر…') : tr('ابحث على الشبكة')),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: FilledButton(
                          onPressed: _busy ? null : _connect,
                          child: _busy
                              ? const SizedBox(
                                  width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                              : Text(tr('اتصال')),
                        ),
                      ),
                    ],
                  ),
                  if (_found != null) ...[
                    const SizedBox(height: 10),
                    Row(
                      children: [
                        Icon(Icons.check_circle_outline, size: 16, color: PharmColors.primaryOf(context)),
                        const SizedBox(width: 6),
                        Expanded(
                          child: Text(_found!,
                              textDirection: TextDirection.ltr,
                              style: TextStyle(fontSize: 12, color: PharmColors.primaryOf(context))),
                        ),
                      ],
                    ),
                  ],
                  if (_error != null) ...[
                    const SizedBox(height: 10),
                    ErrorBanner(_error!),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 16),
            Text(
              tr('لو البرنامج ده على نفس جهاز الكاشير: العنوان 127.0.0.1:8787 بيشتغل.'),
              textAlign: TextAlign.center,
              style: TextStyle(color: PharmColors.mutedOf(context), fontSize: 11.5),
            ),
          ],
        ),
      ),
    );
  }
}
