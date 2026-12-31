// (بند ١/٢ v1.2.6) شاشة تشخيص: بتحسب الأرقام على الجهاز وعلى السيرفر جنب
// بعض، وبتعمل ملف صغير يتشارك بسهولة — عشان الفرق بين «٩ شريط على الجهاز»
// و«١٠٧ على السيرفر» يتشخّص من غير ما حد يفتح قاعدة البيانات.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';

import '../../app/bidi.dart';
import '../../app/i18n.dart';
import '../../app/theme.dart';
import '../../data/api_client.dart';
import '../../data/catalog_sync.dart';
import '../../data/local_db.dart';
import '../../widgets/common.dart';

class DiagnosticsScreen extends StatefulWidget {
  const DiagnosticsScreen({super.key, this.api});

  final ApiClient? api;

  @override
  State<DiagnosticsScreen> createState() => _DiagnosticsScreenState();
}

class _DiagnosticsScreenState extends State<DiagnosticsScreen> {
  bool _busy = false;
  String? _error;
  String _savedPath = '';
  final List<({String label, String local, String server})> _rows = [];
  Map<String, Object?> _lastPull = const {};
  /// إصدار السيرفر اللي قريناه من /api/local/update (فاضي لو مش راد).
  String _serverVersion = '';

  @override
  void initState() {
    super.initState();
    _run();
  }

  Future<int> _count(String sql, [List<Object?> args = const []]) async {
    final db = await LocalDb.instance();
    if (db == null) return -1;
    final rows = await db.rawQuery(sql, args);
    final v = rows.isEmpty ? 0 : rows.first.values.first;
    return (v as num?)?.toInt() ?? 0;
  }

  Future<void> _run() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final rows = <({String label, String local, String server})>[];
    try {
      final localProducts = await _count('SELECT COUNT(*) FROM products');
      final localBatches = await _count('SELECT COUNT(*) FROM batches');
      final localStrips = await _count('SELECT COALESCE(SUM(qty_strips),0) FROM batches');
      final localWithBatches = await _count('SELECT COUNT(DISTINCT product_id) FROM batches');
      final localPo = await _count('SELECT COUNT(*) FROM purchase_orders');
      final localPoPending =
          await _count("SELECT COUNT(*) FROM purchase_orders WHERE COALESCE(sync_status,'') = 'pending'");

      var srvProducts = -1, srvBatches = -1, srvStrips = -1, srvWithBatches = -1, srvPo = -1;
      var serverVersion = '';
      String? serverError;
      try {
        final api = widget.api ?? await ApiClient.fromSettings();
        final prod = await api.raw('GET', '/api/products', query: {'all': '1'});
        final prodRows = (prod['rows'] as List?) ?? const [];
        srvProducts = prodRows.length;
        final bat = await api.raw('GET', '/api/batches');
        final batRows = (bat['rows'] as List?) ?? const [];
        srvBatches = batRows.length;
        final products = <String>{};
        var strips = 0.0;
        for (final raw in batRows) {
          if (raw is! Map) continue;
          final pid = (raw['product_id'] ?? '').toString();
          if (pid.isNotEmpty) products.add(pid);
          final q = raw['qty_strips'];
          strips += q is num ? q.toDouble() : (double.tryParse('$q') ?? 0);
        }
        srvWithBatches = products.length;
        srvStrips = strips.round();
        final po = await api.raw('GET', '/api/purchase-orders');
        srvPo = ((po['rows'] as List?) ?? const []).length;
        // (بند ٨ v1.3.6) إصدار السيرفر لازم يبان في التشخيص — كان ناقص خالص.
        try {
          final ver = await api.raw('GET', '/api/local/update');
          serverVersion = '${ver['current'] ?? ''}'.trim();
        } catch (_) {
          serverVersion = '';
        }
      } catch (e) {
        serverError = '$e';
      }

      rows
        ..add((label: tr('أصناف'), local: '$localProducts', server: '$srvProducts'))
        ..add((label: tr('تشغيلات'), local: '$localBatches', server: '$srvBatches'))
        ..add((label: tr('إجمالي الشرائط'), local: '$localStrips', server: '$srvStrips'))
        ..add((label: tr('أصناف عندها تشغيلات'), local: '$localWithBatches', server: '$srvWithBatches'))
        // أوامر الشراء بتعيش على السيرفر — الجهاز مابيسحبهاش، فـ0 مش «مفيش»،
        // كان بيبان كأنه فرق بين الجهاز والسيرفر.
        ..add((label: tr('أوامر شراء (على السيرفر)'), local: '-', server: '$srvPo'))
        ..add((label: tr('أوامر شراء معلّقة'), local: '$localPoPending', server: '-'));

      // سحب فعلي دلوقتي: بيقول كام تشغيلة وصلت في المزامنة دي بالظبط.
      Map<String, Object?> pull = const {};
      try {
        final api = widget.api ?? await ApiClient.fromSettings();
        // سحب كامل متعمَّد: بنتجاهل مؤشرات آخر سحب عشان الأرقام المحلية
        // القديمة (٤٩ صنف) تتجاب بالكامل مش اللي اتغير بس.
        final report = await CatalogSync(api: api).pullAll(forceFull: true);
        pull = {
          'at': DateTime.now().toIso8601String(),
          'products': report.products,
          'batches': report.batches,
          'customers': report.customers,
          'suppliers': report.suppliers,
          'deleted': report.deleted,
          'incremental': report.incremental,
          'since': report.since,
          'error': report.error,
          'batch_failed': report.batchFailed,
          'batch_error': report.batchError,
        };
      } catch (e) {
        pull = {'at': DateTime.now().toIso8601String(), 'error': '$e'};
      }

      if (!mounted) return;
      setState(() {
        _rows
          ..clear()
          ..addAll(rows);
        _lastPull = pull;
        _error = serverError;
        _serverVersion = serverVersion;
        _busy = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = '$e';
      });
    }
  }

  String _report() {
    final data = <String, Object?>{
      'kind': 'pharmadesk-diagnostics',
      'version': 1,
      'at': DateTime.now().toIso8601String(),
      'platform': Platform.operatingSystem,
      'counts': {
        for (final r in _rows) r.label: {'local': r.local, 'server': r.server},
      },
      'last_pull': _lastPull,
      'server_error': _error,
    };
    return const JsonEncoder.withIndent('  ').convert(data);
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      final dir = await getApplicationDocumentsDirectory();
      if (!dir.existsSync()) await dir.create(recursive: true);
      final stamp = DateTime.now()
          .toIso8601String()
          .replaceAll(':', '')
          .replaceAll('.', '')
          .replaceAll('T', '-');
      final file = File('${dir.path}/pharmadesk-diagnostics-$stamp.json');
      await file.writeAsString(_report(), flush: true);
      if (!mounted) return;
      setState(() {
        _savedPath = file.path;
        _busy = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = '$e';
      });
    }
  }

  /// وقت مقروء: «2026-12-31 14:05» بدل ISO خام فيه T وثواني وكسور.
  String _readableAt(String raw) {
    final text = raw.trim();
    if (text.isEmpty) return '-';
    final parsed = DateTime.tryParse(text);
    if (parsed == null) return text;
    String two(int v) => v.toString().padLeft(2, '0');
    return '${parsed.year}-${two(parsed.month)}-${two(parsed.day)} ${two(parsed.hour)}:${two(parsed.minute)}';
  }

  @override
  Widget build(BuildContext context) {
    final muted = TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context));
    return Scaffold(
      appBar: AppBar(title: Text(tr('تشخيص المزامنة'))),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 24),
        children: [
          Text(
            tr('الأرقام دي بتتقارن بين الجهاز والسيرفر — الفرق بيورّي المشكلة في السحب ولا في الدمج.'),
            style: muted,
          ),
          const SizedBox(height: 10),
          if (_busy) const LinearProgressIndicator(minHeight: 2),
          const SizedBox(height: 6),
          for (final r in _rows)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(
                children: [
                  Expanded(child: Text(r.label, style: const TextStyle(fontSize: 12.5))),
                  SizedBox(
                    width: 62,
                    child: Text(r.local,
                        textAlign: TextAlign.center,
                        style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                  ),
                  SizedBox(
                    width: 62,
                    child: Text(r.server,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w700,
                            color: r.local == r.server
                                ? PharmColors.primaryOf(context)
                                : PharmColors.dangerOf(context))),
                  ),
                ],
              ),
            ),
          const Divider(height: 22),
          Text(tr('الجهاز'), style: muted),
          Text(tr('السيرفر'), style: muted),
          const SizedBox(height: 8),
          // (بند ٨ v1.3.6) إصدار السيرفر — كان ناقص، فمش عارف هل السيرفر محدّث.
          if (_serverVersion.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Text(trf('إصدار السيرفر: {v}', {'v': bidiLtr(_serverVersion)}),
                  style: const TextStyle(fontSize: 12)),
            ),
          if (_lastPull.isNotEmpty)
            Text(
              trf('آخر سحب: {at} · أصناف {p} · تشغيلات {b} · عملاء {c} · موردين {s}',
                  {
                    // (بند ٦ v1.3.6) وقت السحب كان بيطلع مقلوب/متقطّع في ويندوز
                    // لأن ISO فيه أرقام و«T» و«:» جوه نص عربي — بنعزله LTR
                    // ونحوّله لصيغة مقروءة.
                    'at': bidiLtr(_readableAt('${_lastPull['at'] ?? ''}')),
                    'p': '${_lastPull['products'] ?? '-'}',
                    'b': '${_lastPull['batches'] ?? '-'}',
                    'c': '${_lastPull['customers'] ?? '-'}',
                    's': '${_lastPull['suppliers'] ?? '-'}',
                  }),
              style: const TextStyle(fontSize: 12),
            ),
          if ('${_lastPull['batch_failed'] ?? 0}' != '0' || '${_lastPull['batch_error'] ?? ''}'.isNotEmpty) ...[
            const SizedBox(height: 8),
            ErrorBanner(trf('تشغيلات فشل حفظها: {n} — {err}',
                {'n': '${_lastPull['batch_failed'] ?? 0}', 'err': '${_lastPull['batch_error'] ?? ''}'})),
          ],
          if (_error != null) ...[
            const SizedBox(height: 8),
            ErrorBanner(_error!),
          ],
          if (_savedPath.isNotEmpty) ...[
            const SizedBox(height: 8),
            SelectableText(trf('اتحفظ في: {path}', {'path': _savedPath}),
                style: const TextStyle(fontSize: 11)),
          ],
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton.icon(
                onPressed: _busy ? null : _run,
                icon: const Icon(Icons.refresh_rounded, size: 18),
                label: Text(tr('تشغيل تاني')),
              ),
              OutlinedButton.icon(
                onPressed: _busy ? null : _save,
                icon: const Icon(Icons.save_alt_rounded, size: 18),
                label: Text(tr('حفظ ملف التشخيص')),
              ),
              OutlinedButton.icon(
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: _report()));
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context)
                      .showSnackBar(SnackBar(content: Text(tr('اتنسخ ✅'))));
                },
                icon: const Icon(Icons.copy_rounded, size: 18),
                label: Text(tr('نسخ')),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
