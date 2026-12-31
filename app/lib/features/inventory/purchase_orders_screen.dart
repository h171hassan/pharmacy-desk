import 'package:flutter/material.dart';

import '../../app/i18n.dart';
import '../../app/theme.dart';
import '../../data/party_models.dart';
import '../../data/party_repository.dart';
import '../../data/product_models.dart';
import '../../data/product_repository.dart';
import '../../data/purchase_order_repository.dart';
import '../../app/bidi.dart';
import '../../widgets/common.dart';

/// أوامر الشراء: إنشاء أمر لمورد، قائمة بالأوامر، وتفاصيل كل أمر.
class PurchaseOrdersScreen extends StatefulWidget {
  const PurchaseOrdersScreen({super.key, this.repository, this.products, this.parties});

  final PurchaseOrderRepository? repository;
  final ProductRepository? products;
  final PartyRepository? parties;

  @override
  State<PurchaseOrdersScreen> createState() => _PurchaseOrdersScreenState();
}

class _PurchaseOrdersScreenState extends State<PurchaseOrdersScreen> {
  late final PurchaseOrderRepository _repo = widget.repository ?? PurchaseOrderRepository();
  late final ProductRepository _products = widget.products ?? ProductRepository();
  late final PartyRepository _parties = widget.parties ?? PartyRepository();

  List<PurchaseOrderRow> _orders = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final orders = await _repo.list();
      if (!mounted) return;
      setState(() {
        _orders = orders;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Scaffold(
        appBar: AppBar(
          title: Text(tr('أوامر الشراء')),
          actions: [
            IconButton(tooltip: tr('تحديث'), onPressed: _load, icon: const Icon(Icons.refresh_rounded)),
          ],
        ),
        floatingActionButton: FloatingActionButton.extended(
          onPressed: _openCreate,
          backgroundColor: PharmColors.primaryOf(context),
          foregroundColor: Colors.white,
          icon: const Icon(Icons.add_shopping_cart_rounded),
          label: Text(tr('أمر شراء جديد')),
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : RefreshIndicator(
                onRefresh: _load,
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(12, 12, 12, 90),
                  children: [
                    if (_error != null) ...[
                      _banner(_error!, PharmColors.dangerOf(context)),
                      const SizedBox(height: 10),
                    ],
                    if (_orders.isEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 60),
                        child: Center(
                          child: Text(tr('مفيش أوامر شراء لسه'),
                              style: TextStyle(color: PharmColors.mutedOf(context))),
                        ),
                      ),
                    for (final order in _orders) ...[
                      _orderCard(order),
                      const SizedBox(height: 10),
                    ],
                  ],
                ),
              ),
      ),
    );
  }

  Widget _banner(String text, Color color) => Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: color.withValues(alpha: 0.3)),
        ),
        child: Text(text, style: TextStyle(color: color, fontSize: 12)),
      );

  Widget _orderCard(PurchaseOrderRow order) {
    final statusLabel = switch (order.status) {
      'received' => tr('اتستلم'),
      'cancelled' => tr('ملغي'),
      _ => tr('مطلوب من المورد'),
    };
    return Card(
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => _openDetail(order),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      order.code.isEmpty ? tr('لسه ما اتزامنش') : order.code,
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                    ),
                  ),
                  if (order.pending)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: PharmColors.warnOf(context).withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Text(tr('مستني المزامنة'),
                          style: TextStyle(fontSize: 10.5, color: PharmColors.warnOf(context))),
                    ),
                ],
              ),
              SizedBox(height: 6),
              Text(order.supplierName.isEmpty ? '—' : order.supplierName,
                  style: TextStyle(fontSize: 12.5, color: PharmColors.mutedOf(context))),
              const SizedBox(height: 8),
              Row(
                children: [
                  _chip(statusLabel, PharmColors.primaryOf(context)),
                  const SizedBox(width: 8),
                  _chip('${bidiLtr(order.total.toStringAsFixed(2))} ${tr('ج.م')}', PharmColors.mutedOf(context)),
                  Spacer(),
                  Text(_dateLabel(order.createdAt),
                      style: TextStyle(fontSize: 11, color: PharmColors.mutedOf(context))),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _chip(String text, Color color) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(20),
        ),
        child: Text(text, style: TextStyle(fontSize: 10.5, color: color)),
      );

  String _dateLabel(String iso) {
    final at = DateTime.tryParse(iso);
    if (at == null) return iso;
    return formatDate(at);
  }

  Future<void> _openDetail(PurchaseOrderRow order) async {
    var lines = await _repo.lines(order.id);
    // (بند ٨ v1.3.6) الأمر اللي جاي من السيرفر مالوش بنود على الجهاز، فكان
    // الشيت يعرض الإجمالي بس. بنجيب البنود من السيرفر.
    if (lines.isEmpty && order.serverId != null) {
      lines = await _repo.serverLines(order.serverId!);
    }
    if (!mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      // (bnd 5 v1.2.7) the sheet was cut at the bottom with many lines:
      // now scrollable, inside SafeArea, with extra bottom padding.
      // (بند ٣/٥ v1.3.2) الجسم بيتتمرر والزرار في فوتر ثابت تحت: على 1440×900
      // وعلى موبايل 720×1280 الزرار مكانش بيوصل له بالسحب، وأصلاً مكانش فيه
      // زرار استلام في تفاصيل الأمر.
      builder: (ctx) => SafeArea(
        child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
        Flexible(
          child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(order.code.isEmpty ? tr('أمر شراء (لسه ما اتزامنش)') : order.code,
                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            SizedBox(height: 4),
            Text(order.supplierName, style: TextStyle(color: PharmColors.mutedOf(context), fontSize: 12.5)),
            const SizedBox(height: 12),
            for (final line in lines)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(line.productName, style: const TextStyle(fontSize: 13)),
                          Text(
                            '${line.qtyBoxes.toStringAsFixed(0)} ${tr('علبة')}'
                            '${line.bonusBoxes > 0 ? ' + ${line.bonusBoxes.toStringAsFixed(0)} ${tr('بونص')}' : ''}'
                            ' × ${line.costBox.toStringAsFixed(2)}',
                            style: TextStyle(fontSize: 11, color: PharmColors.mutedOf(context)),
                          ),
                        ],
                      ),
                    ),
                    Text(line.total.toStringAsFixed(2), style: const TextStyle(fontWeight: FontWeight.w600)),
                  ],
                ),
              ),
            const Divider(),
            Row(
              children: [
                Text(tr('الإجمالي'), style: const TextStyle(fontWeight: FontWeight.w700)),
                const Spacer(),
                Text(order.total.toStringAsFixed(2),
                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
              ],
            ),
          ],
        ),
        ),
        ),
        if (order.status != 'received' && order.status != 'cancelled')
          Container(
            width: double.infinity,
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 14),
            decoration: BoxDecoration(
              color: Colors.white,
              border: Border(top: BorderSide(color: PharmColors.lineOf(context))),
            ),
            child: PrimaryButton(
              key: const ValueKey('po-receive'),
              label: tr('استلام'),
              icon: Icons.inventory_2_outlined,
              onPressed: () async {
                final ok = await showDialog<bool>(
                  context: context,
                  builder: (dctx) => AlertDialog(
                    title: Text(tr('استلام أمر الشراء')),
                    content: Text(tr(
                        'الكميات هتدخل المخزون، ومستحق المورد هيزيد بقيمة الأمر. العملية مابتترجعش.')),
                    actions: [
                      TextButton(
                          onPressed: () => Navigator.pop(dctx, false),
                          child: Text(tr('إلغاء'))),
                      FilledButton(
                          onPressed: () => Navigator.pop(dctx, true),
                          child: Text(tr('استلام'))),
                    ],
                  ),
                );
                if (ok != true) return;
                try {
                  await _repo.receive(order);
                  if (!mounted) return;
                  Navigator.pop(ctx);
                  ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text(tr('اتستلم — المخزون اتحدّث'))));
                  await _load();
                } catch (e) {
                  if (!mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(
                      content: Text(e.toString().replaceFirst('Exception: ', ''))));
                }
              },
            ),
          ),
        ],
        ),
      ),
    );
  }

  Future<void> _openCreate() async {
    final suppliers = await _parties.suppliers();
    final products = await _products.list();
    if (!mounted) return;
    if (suppliers.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(tr('محتاج مورد الأول — ضيف مورد من شاشة الموردين'))),
      );
      return;
    }
    // (بند ١ في تقرير v1.2.1) الورقة السفلية كانت بتحبس المستخدم: الزرار تحت
    // الشاشة و✕/Escape/النقر برة ما بيقفلوش. بقت صفحة كاملة: ✕ ظاهر في
    // الشريط العلوي دايمًا، قايمة بتتمرر، وشريط حفظ ثابت تحت.
    final created = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
      builder: (ctx) => _PurchaseOrderForm(
        suppliers: suppliers,
        // (بند ١ في تقرير v1.2.2) كان بيفلتر الأصناف اللي مالها server_id، فلو
        // الكتالوج المحلي لسه ما اتزامنش بتلاقي القايمة فاضية ومفيش أمر شراء.
        products: products.map((r) => r.product).toList(),
        onSave: (supplier, lines, note) async {
          await _repo.create(
            supplierId: supplier.serverId ?? supplier.id ?? 0,
            supplierName: supplier.name,
            items: lines,
            note: note,
          );
        },
      ),
      ),
    );
    if (created == true) await _load();
  }
}

/// نموذج إنشاء أمر شراء.
class _PurchaseOrderForm extends StatefulWidget {
  const _PurchaseOrderForm({required this.suppliers, required this.products, required this.onSave});

  final List<Supplier> suppliers;
  final List<Product> products;
  final Future<void> Function(Supplier supplier, List<PurchaseOrderLine> lines, String note) onSave;

  @override
  State<_PurchaseOrderForm> createState() => _PurchaseOrderFormState();
}

class _PurchaseOrderFormState extends State<_PurchaseOrderForm> {
  Supplier? _supplier;
  final _search = TextEditingController();
  final _note = TextEditingController();
  final _lines = <PurchaseOrderLine>[];
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _supplier = widget.suppliers.first;
  }

  @override
  void dispose() {
    _search.dispose();
    _note.dispose();
    super.dispose();
  }

  double get _total => _lines.fold<double>(0, (sum, l) => sum + l.total);

  @override
  Widget build(BuildContext context) {
    final query = _search.text.trim();
    final results = query.isEmpty
        ? const <Product>[]
        : widget.products
            .where((p) =>
                p.name.contains(query) ||
                p.barcode.contains(query) ||
                p.activeIngredient.contains(query))
            .take(8)
            .toList();
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        _confirmClose();
      },
      child: Scaffold(
        appBar: AppBar(
          // ✕ ظاهر دايمًا فوق — مش جوه القايمة اللي بتتمرر.
          leading: IconButton(
            key: const ValueKey('po-close'),
            tooltip: tr('إلغاء'),
            onPressed: _confirmClose,
            icon: const Icon(Icons.close_rounded),
          ),
          title: Text(tr('أمر شراء جديد')),
        ),
        // الشريط السفلي جوه الجسم مش في bottomNavigationBar: الـScaffold بيقيس
        // ارتفاع الشريط قبل الرسم، والزرار كان بيرمي assertion ويطلع الشريط فاضي
        // (ده اللي منع حفظ أمر الشراء على ويندوز وأندرويد في v1.2.3).
        body: Column(
          children: [
            Expanded(
              child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
          children: [
            const SizedBox(height: 4),
            // (بند ٨ v1.2.9) العنوان العائم كان بيلبس على إطار الحقل، فبقى
            // عنوان صغير فوق الحقل زي باقي الشاشات.
            Align(alignment: AlignmentDirectional.centerStart, child: _fieldLabel(tr('المورد'))),
            DropdownButtonFormField<Supplier>(
              initialValue: _supplier,
              decoration: const InputDecoration(),
              items: [
                for (final s in widget.suppliers)
                  DropdownMenuItem(value: s, child: Text(s.name)),
              ],
              onChanged: (v) => setState(() => _supplier = v),
            ),
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('po-search'),
              controller: _search,
              decoration: InputDecoration(
                hintText: tr('ابحث عن صنف (اسم / باركود / مادة فعالة)'),
                prefixIcon: const Icon(Icons.search_rounded),
              ),
              onChanged: (_) => setState(() {}),
            ),
            if (results.isNotEmpty) ...[
              const SizedBox(height: 6),
              for (final p in results)
                ListTile(
                  dense: true,
                  title: Text(p.name, style: const TextStyle(fontSize: 13)),
                  subtitle: Text(
                    '${tr('سعر العلبة')}: ${p.boxPrice.toStringAsFixed(2)}',
                    style: const TextStyle(fontSize: 11),
                  ),
                  trailing: Icon(Icons.add_circle_outline, color: PharmColors.primaryOf(context)),
                  onTap: () => _addLine(p),
                ),
            ],
            const SizedBox(height: 12),
            if (_lines.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Text(tr('ضيف أصناف للأمر من البحث فوق'),
                    style: TextStyle(color: PharmColors.mutedOf(context), fontSize: 12)),
              ),
            for (var i = 0; i < _lines.length; i++) _lineTile(i),
            const SizedBox(height: 12),
            TextField(
              controller: _note,
              decoration: InputDecoration(hintText: tr('ملاحظة (اختياري)')),
            ),
              ],
            ),
            ),
            _footer(),
          ],
        ),
      ),
    );
  }

  /// شريط الحفظ الثابت.
  ///
  /// (بند ١ v1.2.4) القاعدة: أي layout بيتحسب من العرض المتاح. لو العرض
  /// محدود (الحالة العادية) الإجمالي والزرار في سطر واحد؛ ولو جه غير محدود
  /// (زي ما حصل على ويندوز) بنحطهم فوق بعض — عشان مانبعتش infinite width
  /// لزرار Material ويرمي assertion ويطلع الشريط فاضي.
  Widget _footer() {
    final total = Text(
      '${tr('الإجمالي')}: ${_total.toStringAsFixed(2)}',
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: const TextStyle(fontWeight: FontWeight.w700),
    );
    // FilledButton.icon بيلف الزرار في _RenderInputPadding بارتفاع أدنى ٥٤،
    // ولما العرض يبقى غير محدود بيرمي assertion ويطلع الشريط فاضي. الزرار
    // العادي بنفس الشكل (أيقونة + نص جوه Row مصغّر) مابيعملش كده.
    // الزرار بعرض الشريط في عمود رأسي: مفيش Row خالص، فمفيش overflow
    // ومفيش constraints أفقية لا نهائية على زرار Material.
    final saveButton = SizedBox(
      height: 46,
      child: FilledButton(
        key: const ValueKey('po-save'),
        onPressed: _saving || _lines.isEmpty || _supplier == null ? null : _save,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.save_rounded, size: 18),
            const SizedBox(width: 8),
            Flexible(
              child: Text(_saving ? tr('جاري الحفظ…') : tr('حفظ الأمر'),
                  maxLines: 1, overflow: TextOverflow.ellipsis),
            ),
          ],
        ),
      ),
    );
    return LayoutBuilder(
      builder: (ctx, c) {
        final width = c.maxWidth.isFinite ? c.maxWidth : MediaQuery.sizeOf(context).width;
        return SizedBox(
          width: width,
          child: Container(
            decoration: BoxDecoration(
              color: Colors.white,
              border: Border(top: BorderSide(color: PharmColors.mutedOf(context).withValues(alpha: 0.2))),
            ),
            padding: EdgeInsets.fromLTRB(16, 10, 16, 10 + MediaQuery.of(context).padding.bottom),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (_error != null) ...[
                  Text(_error!, style: TextStyle(color: PharmColors.dangerOf(context), fontSize: 12)),
                  const SizedBox(height: 6),
                ],
                Text(
                  '${tr('الإجمالي')}: ${_total.toStringAsFixed(2)}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 8),
                saveButton,
              ],
            ),
          ),
        );
      },
    );
  }

  /// مسودة مش محفوظة؟
  bool get _dirty => _lines.isNotEmpty || _note.text.trim().isNotEmpty;

  /// (بند ٣) الرجوع كان بيضيّع المسودة بصمت.
  Future<void> _confirmClose() async {
    if (!_dirty) {
      if (mounted) Navigator.of(context).pop(false);
      return;
    }
    final leave = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('تسييب أمر الشراء؟')),
        content: Text(tr('فيه أصناف في الأمر ما اتحفظتش — لو رجعت هتضيع.')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('رجوع للمسودة'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('سيّب الأمر'))),
        ],
      ),
    );
    if (leave == true && mounted) Navigator.of(context).pop(false);
  }

  /// (بند ٨ v1.2.9) عنوان صغير فوق الحقل — بديل الـlabelText العائم اللي كان
  /// بيلبس على إطار الحقل في الشاشة دي.
  Widget _fieldLabel(String text) => Padding(
        padding: const EdgeInsetsDirectional.only(start: 2, bottom: 4),
        child: Text(text,
            style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w600,
                color: PharmColors.mutedOf(context))),
      );

  Widget _labeledField(String label, Widget field) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [_fieldLabel(label), field],
      );

  Widget _lineTile(int index) {
    final line = _lines[index];
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.all(10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(child: Text(line.productName, style: const TextStyle(fontSize: 13))),
                IconButton(
                  tooltip: tr('حذف'),
                  onPressed: () => setState(() => _lines.removeAt(index)),
                  icon: Icon(Icons.delete_outline, size: 18, color: PharmColors.dangerOf(context)),
                ),
              ],
            ),
            Row(
              children: [
                Expanded(
                  child: _labeledField(tr('علب'),
                      TextFormField(
                        key: ValueKey('po-qty-$index'),
                        initialValue: line.qtyBoxes.toStringAsFixed(0),
                        decoration: const InputDecoration(),
                        keyboardType: TextInputType.number,
                        onChanged: (v) => _update(index, qty: double.tryParse(v) ?? 0),
                      )),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _labeledField(tr('بونص'),
                      TextFormField(
                        initialValue: line.bonusBoxes.toStringAsFixed(0),
                        decoration: const InputDecoration(),
                        keyboardType: TextInputType.number,
                        onChanged: (v) => _update(index, bonus: double.tryParse(v) ?? 0),
                      )),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _labeledField(tr('سعر العلبة'),
                      TextFormField(
                        initialValue: line.costBox.toStringAsFixed(2),
                        decoration: const InputDecoration(),
                        keyboardType: TextInputType.number,
                        onChanged: (v) => _update(index, cost: double.tryParse(v) ?? 0),
                      )),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: _labeledField(tr('رقم التشغيلة'),
                      TextFormField(
                        initialValue: line.batchNo,
                        decoration: const InputDecoration(),
                        onChanged: (v) => _update(index, batch: v),
                      )),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: _labeledField(tr('الصلاحية'),
                      TextFormField(
                        initialValue: line.expiryDate,
                        // (بند ٥ v1.2.7) صيغة التاريخ في الـhint مش في العنوان.
                        decoration: const InputDecoration(hintText: 'YYYY-MM-DD'),
                        onChanged: (v) => _update(index, expiry: v),
                      )),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  void _update(int index, {double? qty, double? bonus, double? cost, String? batch, String? expiry}) {
    final old = _lines[index];
    setState(() {
      _lines[index] = PurchaseOrderLine(
        productId: old.productId,
        productName: old.productName,
        qtyBoxes: qty ?? old.qtyBoxes,
        bonusBoxes: bonus ?? old.bonusBoxes,
        costBox: cost ?? old.costBox,
        batchNo: batch ?? old.batchNo,
        expiryDate: expiry ?? old.expiryDate,
      );
    });
  }

  void _addLine(Product p) {
    setState(() {
      _search.clear();
      _lines.add(PurchaseOrderLine(
        productId: p.serverId ?? 0,
        productName: p.name,
        qtyBoxes: 1,
        costBox: p.boxPrice,
      ));
    });
  }

  Future<void> _save() async {
    if (_supplier == null || _lines.isEmpty) {
      setState(() => _error = tr('اختار المورد وأضف صنف واحد على الأقل'));
      return;
    }
    // الأمر بيتبعت للمورد — تأكيد قبل الإرسال.
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('إرسال أمر الشراء؟')),
        content: Text(trf('الأمر هيتبعت للمورد {supplier} بـ{count} صنف.',
            {'supplier': _supplier!.name, 'count': '${_lines.length}'})),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('رجوع'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('إرسال'))),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.onSave(_supplier!, _lines, _note.text.trim());
      if (!mounted) return;
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = '$e';
      });
    }
  }
}
