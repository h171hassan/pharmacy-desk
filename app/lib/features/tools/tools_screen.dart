import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';

import 'diagnostics_screen.dart';
import '../../app/i18n.dart';
import '../../app/theme.dart';
import '../../data/api_client.dart';
import '../../data/export_service.dart';
import '../../data/tools_repository.dart';
import '../../widgets/common.dart';

/// الأدوات — نفس تبويب الموقع: بحث شامل، نسخ احتياطي (للمالك)، توليد
/// باركود، وإضافة مخازن.
class ToolsScreen extends StatefulWidget {
  const ToolsScreen({
    super.key,
    this.repository,
    this.api,
    this.role = '',
    this.branches = const [],
    this.branchId,
    this.openUrl,
    this.exportFile,
  });

  final ToolsRepository? repository;
  final ApiClient? api;
  final String role;
  final List<({int id, String name})> branches;
  final int? branchId;

  /// فتح رابط في المتصفح (تنزيل نسخة) — قابل للحقن في الاختبارات.
  final Future<bool> Function(String url)? openUrl;

  /// تصدير ملف — قابل للحقن في الاختبارات (بيرجّع مسار الملف المحفوظ).
  /// الافتراضي: تنزيل من السيرفر بحفظ على الجهاز ([ExportService]).
  final Future<({String path, String name, int bytes})> Function(String endpoint)? exportFile;

  @override
  State<ToolsScreen> createState() => _ToolsScreenState();
}

class _ToolsScreenState extends State<ToolsScreen> {
  late final ToolsRepository _repo = widget.repository ?? ToolsRepository(api: widget.api);
  final _search = TextEditingController();
  Map<String, dynamic>? _results;
  List<Map<String, dynamic>> _backups = const [];
  /// (بند ٦ v1.4.0) سبب فشل قراءة القايمة — كان بيتبلّع ويطلع «مفيش نسخ محفوظة».
  String? _backupError;
  String? _searchError;
  bool _searching = false;
  bool _busy = false;
  String? _lastExport;
  String? _lastExportName;

  bool get _isOwner => widget.role == 'owner' || widget.role == 'manager';

  @override
  void initState() {
    super.initState();
    if (_isOwner) _loadBackups();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _loadBackups() async {
    try {
      final rows = await _repo.backups();
      if (!mounted) return;
      setState(() {
        _backups = rows;
        _backupError = null;
      });
    } catch (e) {
      if (!mounted) return;
      // (بند ٦ v1.4.0) الخطأ بيظهر للمستخدم بدل قايمة فاضية كدابة.
      setState(() {
        _backups = const [];
        _backupError = ToolsRepository.errorText(e);
      });
    }
  }

  Future<void> _runSearch(String q) async {
    if (q.trim().length < 2) {
      setState(() {
        _results = null;
        _searchError = null;
      });
      return;
    }
    setState(() {
      _searching = true;
      _searchError = null;
    });
    try {
      final res = await _repo.search(q.trim());
      if (!mounted) return;
      setState(() {
        _results = res;
        _searching = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _searching = false;
        _searchError = ToolsRepository.errorText(e);
      });
    }
  }

  /// تنزيل ملف تصدير بحفظه على الجهاز + عرض «تم الحفظ» وزرار مشاركة.
  Future<void> _export(String endpoint) async {
    setState(() => _busy = true);
    try {
      final runner = widget.exportFile ??
          (String path) => ExportService(api: widget.api).download(path);
      final saved = await runner(endpoint);
      if (!mounted) return;
      // «تم الحفظ» + مكان الملف وزرار مشاركة ظاهرين في الكارت نفسه، عشان
      // المستخدم يلاقيهم بعد ما رسالة التأكيد تختفي.
      setState(() {
        _lastExport = saved.path;
        _lastExportName = saved.name;
      });
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text('${tr('تم حفظ الملف')} — ${saved.name}'),
      ));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(e is Exception ? e.toString().replaceFirst('Exception: ', '') : '$e'),
      ));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _createBackup() async {
    setState(() => _busy = true);
    try {
      final id = await _repo.createBackup();
      // (بند ٥ v1.4.2) القايمة كانت بتفضل قديمة بعد أول إنشاء يدوي لحد تحديث
      // يدوي — بنعيد القراءة مرة تانية بعد لحظة عشان الملف يكون اتكتب خلاص.
      await _loadBackups();
      await Future<void>.delayed(const Duration(milliseconds: 350));
      if (mounted) await _loadBackups();
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(tr('تم إنشاء النسخة ✅'))));
      if (id != null) await _download(id);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(ToolsRepository.errorText(e))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// (بند ٥ v1.3.7) تنزيل نسخة معينة كان بيعرض سطر فيه الرابط ويختفي —
  /// المستخدم يشوفه كأنه «مفيش حاجة حصلت». بقى بينزّل الملف نفسه بنفس
  /// الجلسة، ويعرض مكانه وزرار مشاركة، ولو التنزيل فشل بيقول السبب.
  Future<void> _download(int id) async {
    setState(() => _busy = true);
    try {
      final runner = widget.exportFile ??
          (String path) => ExportService(api: widget.api).download(path);
      final saved = await runner('/api/backups/$id/download');
      if (!mounted) return;
      setState(() {
        _lastExport = saved.path;
        _lastExportName = saved.name;
      });
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text('${tr('تم حفظ النسخة')} — ${saved.name}'),
        duration: const Duration(seconds: 6),
      ));
    } catch (e) {
      if (!mounted) return;
      final client = widget.api ?? await ApiClient.fromSettings();
      final url = _repo.downloadUrl(client, id);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(trf('تعذر تنزيل النسخة: {error} — الرابط: {url}',
            {'error': ToolsRepository.errorText(e), 'url': url})),
        duration: const Duration(seconds: 8),
      ));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _restore(int id) async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: Text(tr('استرجاع النسخة')),
          content: Text(tr('الاسترجاع بيرجّع بيانات النسخة دي فوق الحالية. متأكد؟')),
          actions: [
            TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: Text(tr('إلغاء'))),
            FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: Text(tr('استرجاع'))),
          ],
        ),
      ),
    );
    if (confirm != true) return;
    try {
      final res = await _repo.restore(id);
      if (!mounted) return;
      final restored = (res['restored'] ?? '').toString();
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(trf('تم الاسترجاع ✅ {count} سجل', {'count': restored})),
      ));
      await _loadBackups();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(ToolsRepository.errorText(e))));
    }
  }

  Future<void> _generateBarcodes() async {
    setState(() => _busy = true);
    try {
      final generated = await _repo.generateBarcodes();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(generated > 0
            ? trf('تم توليد {count} باركود ✅', {'count': '$generated'})
            : tr('كل الأصناف لها باركود ✅')),
      ));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(ToolsRepository.errorText(e))));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _addWarehouse() async {
    final name = TextEditingController();
    int? branchId = widget.branchId ?? (widget.branches.isEmpty ? null : widget.branches.first.id);
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: SafeArea(
          child: SingleChildScrollView(
            padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(ctx).viewInsets.bottom),
            child: StatefulBuilder(
              builder: (ctx, setSheet) => Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(tr('إضافة مخزن'), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                  const SizedBox(height: 10),
                  TextField(controller: name, decoration: InputDecoration(labelText: tr('اسم المخزن'))),
                  if (widget.branches.isNotEmpty)
                    DropdownButtonFormField<int>(
                      initialValue: branchId,
                      decoration: InputDecoration(labelText: tr('الفرع')),
                      items: [for (final b in widget.branches) DropdownMenuItem(value: b.id, child: Text(b.name))],
                      onChanged: (v) => setSheet(() => branchId = v),
                    ),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: () => Navigator.of(ctx).pop(true),
                    child: Text(tr('حفظ')),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    if (ok != true) return;
    if (name.text.trim().isEmpty || branchId == null) return;
    try {
      await _repo.addWarehouse(name: name.text.trim(), branchId: branchId!);
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(tr('اتضاف المخزن ✅'))));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(ToolsRepository.errorText(e))));
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(tr('الأدوات والمساعدة'))),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 24),
        children: [
          _card(tr('بحث شامل'), [
            TextField(
              controller: _search,
              onChanged: (v) => _runSearch(v),
              decoration: InputDecoration(
                hintText: tr('دواء / عميل / فاتورة / طلب / مورد / باركود'),
                prefixIcon: const Icon(Icons.search_rounded),
              ),
            ),
            if (_searching) const Padding(
              padding: EdgeInsets.only(top: 8),
              child: LinearProgressIndicator(minHeight: 2),
            ),
            if (_searchError != null) ...[
              const SizedBox(height: 8),
              ErrorBanner(_searchError!),
            ],
            if (_results != null) ..._resultGroups(_results!),
          ]),
          const SizedBox(height: 12),
          // (بند ١/٢ v1.2.6) تشخيص المزامنة: أرقام الجهاز جنب أرقام السيرفر
          // وملف صغير يتشارك — عشان فرق «٩ شريط مقابل ١٠٧» يتشخّص من البرنامج.
          _card(tr('تشخيص المزامنة'), [
            Text(
              tr('أرقام الأصناف والتشغيلات على الجهاز جنب السيرفر، وآخر سحب وصل فيه إيه.'),
              style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context)),
            ),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
                builder: (_) => DiagnosticsScreen(api: widget.api),
              )),
              icon: const Icon(Icons.troubleshoot_rounded, size: 18),
              label: Text(tr('افتح التشخيص')),
            ),
          ]),
          const SizedBox(height: 12),
          // (بند ٦ v1.2.6) الكاشير كان بيشوف كارت «تصدير» فاضي من غير أي زرار.
          if (_isOwner) _card(tr('تصدير'), [
            Text(
              tr('التنزيل بيتم جوه التطبيق بنفس جلسته، والملف بيتحفظ على الجهاز.'),
              style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context)),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                // (بند ٥ في تقرير v1.2.1) أدوات الكاشير على قد دوره: التصدير
                // للمالك/المدير بس — الكاشير مايشوفش تصدير ولا باركود ولا مخازن.
                if (_isOwner)
                  OutlinedButton.icon(
                    onPressed: _busy ? null : () => _export('/api/export/products.csv'),
                    icon: const Icon(Icons.table_view_outlined, size: 18),
                    label: Text(tr('تصدير الأصناف CSV')),
                  ),
                // (بند ٣ v1.3.4) المدير بياخد نسخة JSON كاملة زي المالك.
                if (_isOwner)
                  OutlinedButton.icon(
                    onPressed: _busy ? null : () => _export('/api/export/backup.json'),
                    icon: const Icon(Icons.description_outlined, size: 18),
                    label: Text(tr('نسخة احتياطية كاملة JSON')),
                  ),
              ],
            ),
            if (_lastExport != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(ExportService.describe(_lastExport!),
                          style: TextStyle(fontSize: 11, color: PharmColors.mutedOf(context))),
                    ),
                    TextButton.icon(
                      onPressed: () => Share.shareXFiles(
                        [XFile(_lastExport!)],
                        subject: _lastExportName ?? '',
                      ),
                      icon: const Icon(Icons.ios_share_rounded, size: 16),
                      label: Text(tr('مشاركة')),
                    ),
                  ],
                ),
              ),
          ]),
          const SizedBox(height: 12),
          if (_isOwner) _card(tr('توليد باركود'), [
            Text(
              tr('بيولّد باركود للأصناف اللي مالها باركود.'),
              style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context)),
            ),
            const SizedBox(height: 6),
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: FilledButton.icon(
                onPressed: _busy ? null : _generateBarcodes,
                icon: const Icon(Icons.qr_code_2_rounded, size: 18),
                label: Text(tr('توليد الباركود')),
              ),
            ),
          ]),
          const SizedBox(height: 12),
          if (_isOwner) _card(tr('المخازن'), [
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: FilledButton.icon(
                onPressed: _addWarehouse,
                icon: const Icon(Icons.add_rounded, size: 18),
                label: Text(tr('إضافة مخزن')),
              ),
            ),
          ]),
          // (v1.2.7 bnd 5) the backup card is owner-only: a manager saw the
          // card with "no saved backups" because the server hides the list.
          // (بند ٣ v1.3.4) كارت النسخ الاحتياطي للمالك والمدير.
          if (_isOwner) ...[
            const SizedBox(height: 12),
            _card(tr('نسخ احتياطي'), [
              Text(
                tr('نسخة يومية تلقائية على السيرفر (آخر 30 نسخة).'),
                style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context)),
              ),
              const SizedBox(height: 6),
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: FilledButton.icon(
                  onPressed: _busy ? null : _createBackup,
                  icon: const Icon(Icons.backup_outlined, size: 18),
                  label: Text(tr('إنشاء نسخة على السيرفر + تنزيل')),
                ),
              ),
              const SizedBox(height: 8),
              if (_backupError != null) ...[
                Text(
                  trf('مش قادر أقرا قايمة النسخ: {error}', {'error': _backupError!}),
                  style: TextStyle(fontSize: 12, color: PharmColors.dangerOf(context)),
                ),
                const SizedBox(height: 6),
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: TextButton.icon(
                    onPressed: _busy ? null : _loadBackups,
                    icon: const Icon(Icons.refresh, size: 16),
                    label: Text(tr('حاول تاني')),
                  ),
                ),
              ] else if (_backups.isEmpty)
                Text(tr('مفيش نسخ محفوظة'),
                    style: TextStyle(fontSize: 12, color: PharmColors.mutedOf(context)))
              else
                for (final b in _backups)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text((b['label'] ?? '').toString(),
                                  style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                              Text(
                                [
                                  _kindLabel((b['kind'] ?? '').toString()),
                                  '${(((b['size'] as num?)?.toInt() ?? 0) / 1024).round()} KB',
                                  (b['created_at'] ?? '').toString(),
                                ].join(' · '),
                                style: TextStyle(fontSize: 11, color: PharmColors.mutedOf(context)),
                              ),
                            ],
                          ),
                        ),
                        // (بند ٦ v1.4.1) نسخ النسخة المحلية ليها تنزيل واسترجاع
                        // من نفس الشاشة (المالك والمدير) — مش ملاحظة ثابتة.
                        if (b['local'] == true) ...[
                          TextButton(
                            onPressed: _busy ? null : () => _downloadLocal((b['name'] ?? '').toString()),
                            child: Text(tr('تنزيل')),
                          ),
                          TextButton(
                            onPressed: _busy ? null : () => _restoreLocal((b['name'] ?? '').toString()),
                            child: Text(tr('استرجاع')),
                          ),
                        ] else ...[
                          TextButton(
                            onPressed: () => _download((b['id'] as num?)?.toInt() ?? 0),
                            child: Text(tr('تنزيل')),
                          ),
                          TextButton(
                            onPressed: () => _restore((b['id'] as num?)?.toInt() ?? 0),
                            child: Text(tr('استرجاع')),
                          ),
                        ],
                      ],
                    ),
                  ),
            ]),
          ],
        ],
      ),
    );
  }

  /// (بند ٦ v1.4.1) تنزيل نسخة محلية معيّنة بنفس جلسة التطبيق.
  Future<void> _downloadLocal(String name) async {
    if (name.isEmpty) return;
    setState(() => _busy = true);
    try {
      final runner = widget.exportFile ??
          (String path) => ExportService(api: widget.api).download(path);
      final saved = await runner(_repo.localDownloadPath(name));
      if (!mounted) return;
      setState(() {
        _lastExport = saved.path;
        _lastExportName = saved.name;
      });
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text('${tr('تم حفظ النسخة')} — ${saved.name}'),
        duration: const Duration(seconds: 6),
      ));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(trf('تعذر تنزيل النسخة: {error}',
            {'error': ToolsRepository.errorText(e)})),
        duration: const Duration(seconds: 8),
      ));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// (بند ٦ v1.4.1) استرجاع نسخة محلية من الواجهة (بتأكيد RESTORE).
  Future<void> _restoreLocal(String name) async {
    if (name.isEmpty) return;
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          title: Text(tr('استرجاع النسخة')),
          content: Text(tr('الاسترجاع بيرجّع بيانات النسخة دي فوق الحالية، والسيرفر بيعمل نسخة أمان الأول. متأكد؟')),
          actions: [
            TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: Text(tr('إلغاء'))),
            FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: Text(tr('استرجاع'))),
          ],
        ),
      ),
    );
    if (confirm != true) return;
    setState(() => _busy = true);
    try {
      final res = await _repo.restoreLocal(name);
      await _loadBackups();
      if (!mounted) return;
      final restored = (res['restored'] ?? res['rows'] ?? '').toString();
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(restored.isEmpty
            ? tr('تم الاسترجاع ✅')
            : trf('تم الاسترجاع ✅ {count} سجل', {'count': restored})),
      ));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(trf('تعذر الاسترجاع: {error}',
            {'error': ToolsRepository.errorText(e)})),
      ));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _kindLabel(String kind) => switch (kind) {
        // (بند ٦ v1.4.0) النسخة المحلية بترجّع auto/manual، والسحابية daily.
        'auto' || 'daily' => tr('تلقائية'),
        'manual' => tr('يدوية'),
        'monthly' => tr('شهرية قديمة'),
        _ => tr('يدوية'),
      };

  List<Widget> _resultGroups(Map<String, dynamic> res) {
    final groups = <String, List<String>>{
      tr('أصناف'): _lines(res['products'], (m) => '${m['name']} — ${_money(m['price_strip'])}'),
      tr('عملاء'): _lines(res['customers'], (m) => '${m['name']} ${m['phone'] ?? ''}'),
      tr('فواتير'): _lines(res['sales'], (m) => '${m['code']} ${_money(m['total'])}'),
      tr('طلبات توصيل'): _lines(res['orders'], (m) => '${m['code']} ${m['customer_name'] ?? ''} ${m['status'] ?? ''}'),
      tr('موردون'): _lines(res['suppliers'], (m) => '${m['name']} ${m['phone'] ?? ''}'),
    };
    final widgets = <Widget>[];
    var any = false;
    groups.forEach((title, items) {
      if (items.isEmpty) return;
      any = true;
      widgets.add(Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(title, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
      ));
      for (final line in items) {
        widgets.add(Text(line, style: const TextStyle(fontSize: 12.5)));
      }
    });
    if (!any) {
      widgets.add(Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text(tr('لا نتائج'), style: TextStyle(color: PharmColors.mutedOf(context))),
      ));
    }
    return widgets;
  }

  List<String> _lines(dynamic raw, String Function(Map<String, dynamic>) fmt) {
    if (raw is! List) return const [];
    return [
      for (final e in raw.whereType<Map>()) fmt(Map<String, dynamic>.from(e)),
    ];
  }

  String _money(dynamic v) {
    final n = v is num ? v.toDouble() : double.tryParse('${v ?? ''}'.trim()) ?? 0;
    return n.toStringAsFixed(2);
  }

  Widget _card(String title, List<Widget> children) => PharmCard(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            ...children,
          ],
        ),
      );
}
