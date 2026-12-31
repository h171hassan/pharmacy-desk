import 'dart:async';

import 'package:flutter/material.dart';
import '../../app/i18n.dart';
import '../../app/qty_format.dart';
import 'package:flutter/services.dart';

import '../../app/theme.dart';
import '../../data/inventory_math.dart';
import '../../data/auto_sync.dart';
import '../../data/inventory_repository.dart';
import '../../data/settings_repository.dart';
import 'purchase_orders_screen.dart';
import '../../data/product_repository.dart';
import '../../widgets/common.dart';

/// المخزون والنواقص — تبويبات على نفس الشاشة (نسخة محلية لفرع واحد).
class InventoryScreen extends StatefulWidget {
  const InventoryScreen({
    super.key,
    required this.inventory,
    required this.products,
    this.branches = const [],
    this.currentBranchId,
    this.userName = '',
    this.userRole = '',
  });

  final InventoryRepository inventory;
  final ProductRepository products;
  final List<({int id, String name})> branches;
  final int? currentBranchId;
  final String userName;

  /// دور المستخدم — بيحدد مين يشوف أزرار الموافقة/الرفض.
  final String userRole;

  @override
  State<InventoryScreen> createState() => _InventoryScreenState();
}

class _InventoryScreenState extends State<InventoryScreen> with SingleTickerProviderStateMixin {
  // النسخة المحلية بتشتغل على فرع واحد: مفيش تبويب تحويلات بين الفروع.
  late final TabController _tabs = TabController(length: 2, vsync: this);
  final _search = TextEditingController();
  List<StockLine> _stock = const [];
  List<ShortageInput> _shortages = const [];
  bool _loading = true;
  String _filter = 'all';

  @override
  void initState() {
    super.initState();
    // (بند ٦ v1.3.3) الأرقام كانت محلية بحتة: استلام خارجي (جهاز تاني) يفضل
    // قديم لحد ما يحصل سحب تلقائي. فتح الشاشة بقى بيسحب الأول.
    _load(sync: true);
    // (بند ٩ v1.3.2) الشاشة كانت بتتحمّل مرة واحدة، فمخزون اتغيّر باستلام
    // خارجي (جهاز تاني أو ويندوز) يفضل قديم لحد ما المستخدم يفتحها تاني.
    _autoSub = AutoSync.instance.results.listen((r) {
      if (!mounted) return;
      if (r.pulled > 0) _load();
    });
  }

  StreamSubscription<AutoSyncResult>? _autoSub;

  @override
  void dispose() {
    _autoSub?.cancel();
    _tabs.dispose();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load({bool sync = false}) async {
    setState(() => _loading = true);
    // (بند ٦ v1.3.3) السحب قبل القراءة عشان أرقام المخزون تبقى من السيرفر.
    if (sync && AutoSync.instance.enabled) {
      try {
        await AutoSync.instance.pullNow();
      } catch (_) {
        // أوفلاين: بنكمل بالمتاح محليًا.
      }
    }
    final stock = await widget.inventory.stock(branchId: widget.currentBranchId, query: _search.text);
    final shortages = await widget.inventory.shortages(branchId: widget.currentBranchId);
    if (!mounted) return;
    setState(() {
      _stock = stock;
      _shortages = shortages;
      _loading = false;
    });
  }

  List<StockLine> get _filtered {
    switch (_filter) {
      case 'low':
        return _stock.where((l) => l.isShortage).toList();
      case 'near':
        return _stock.where((l) => l.nearExpiry).toList();
      case 'out':
        return _stock.where((l) => l.strips == 0).toList();
      default:
        return _stock;
    }
  }

  /// رقم مختصر: من غير كسور لما يكون صحيح.
  // (بند ٥ v1.2.7) ضوضاء الـdouble كانت بتطلّع «1.0» بدل «1»: بنقرّب
  // لقرشين الأول وبعدين نقرر.
  String _qty(double v) {
    final r = (v * 100).round() / 100;
    return r == r.roundToDouble()
        ? r.toStringAsFixed(0)
        : r.toStringAsFixed(2).replaceFirst(RegExp(r'0+$'), '').replaceFirst(RegExp(r'\.$'), '');
  }

  /// عدد العلب (بيتقرب لخانتين عشريتين).
  String _boxes(double v) => v.toStringAsFixed(2).replaceFirst(RegExp(r'\.?0+$'), '');

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        // مفيش تحويلات بين الفروع في النسخة المحلية — العنوان بقى على قد الشاشة.
        title: Text(tr('المخزون والنواقص')),
        bottom: TabBar(
          controller: _tabs,
          indicatorColor: Colors.white,
          tabs: [
            Tab(text: tr('المخزون')),
            Tab(text: tr('النواقص')),
          ],
        ),
        actions: [
          IconButton(
              tooltip: tr('تحديث'),
              // (بند ٦ v1.3.4) الأيقونة كانت بتقرا المحلي بس — لازم تسحب الأول.
              onPressed: () => _load(sync: true),
              icon: const Icon(Icons.refresh_rounded))
        ],
      ),
      body: _loading
          ? Center(child: CircularProgressIndicator(color: PharmColors.primaryOf(context)))
          : TabBarView(
              controller: _tabs,
              children: [_stockTab(), _shortagesTab()],
            ),
    );
  }

  Widget _stockTab() {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 6),
          child: TextField(
            controller: _search,
            onChanged: (_) => _load(),
            decoration: InputDecoration(
              hintText: tr('ابحث عن صنف'),
              prefixIcon: Icon(Icons.search_rounded, color: PharmColors.mutedOf(context)),
            ),
          ),
        ),
        SizedBox(
          height: 44,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            children: [
              _chip(tr('الكل'), 'all'),
              _chip(tr('نواقص'), 'low'),
              _chip(tr('ناقص تمامًا'), 'out'),
              _chip(tr('قرب انتهاء'), 'near'),
            ],
          ),
        ),
        Expanded(
          child: _filtered.isEmpty
              ? EmptyState(tr('مفيش أصناف'), icon: Icons.inventory_2_outlined, hint: tr('اسحب الأصناف من السيرفر الأول'), onRefresh: () => _load(sync: true))
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                  itemCount: _filtered.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (_, i) => _stockTile(_filtered[i]),
                ),
        ),
      ],
    );
  }

  Widget _chip(String label, String value) {
    final active = _filter == value;
    return Padding(
      padding: const EdgeInsetsDirectional.only(end: 8),
      child: ChoiceChip(
        label: Text(label),
        selected: active,
        onSelected: (_) {
          setState(() => _filter = value);
        },
        selectedColor: PharmColors.primaryOf(context),
        labelStyle: TextStyle(color: active ? Colors.white : PharmColors.mutedOf(context), fontSize: 12.5),
        showCheckmark: false,
      ),
    );
  }

  Widget _stockTile(StockLine line) {
    final p = line.product;
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: line.isShortage ? PharmColors.dangerOf(context).withValues(alpha: 0.35) : PharmColors.lineOf(context)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(p.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
                Text(
                    trf('حد التنبيه {min} شريط · {batches} تشغيلة', {
                      'min': p.minStrips,
                      'batches': line.batches.length,
                    }),
                    style: TextStyle(color: PharmColors.mutedOf(context), fontSize: 11.5)),
              ],
            ),
          ),
          if (line.nearExpiry)
            Padding(
              padding: EdgeInsetsDirectional.only(end: 6),
              child: InfoPill(text: tr('قرب انتهاء'), color: PharmColors.warnOf(context)),
            ),
          InfoPill(
            text: formatPacks(
              line.strips,
              stripsPerBox: p.unitsPerBox.toDouble(),
              unitsPerStrip: p.unitsPerStrip.toDouble(),
              unitLabel: p.unitKindLabel,
            ),
            color: line.isShortage ? PharmColors.dangerOf(context) : PharmColors.primaryOf(context),
            filled: line.isShortage,
          ),
        ],
      ),
    );
  }

  /// التحويلات الواردة اللي مستنية موافقة فرعي.
  Future<void> _run(Future<void> Function() action) async {
    try {
      await action();
      await _load();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Widget _shortagesTab() {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Row(
            children: [
              Expanded(
                child: Text(trf('{count} صنف تحت حد التنبيه', {'count': _shortages.length}),
                    style: const TextStyle(fontWeight: FontWeight.w700)),
              ),
              if (_shortages.isNotEmpty && roleAtLeast(widget.userRole, 'manager'))
                FilledButton.icon(
                  onPressed: _createPurchaseOrder,
                  icon: const Icon(Icons.add_shopping_cart_rounded, size: 18),
                  label: Text(tr('طلب شراء')),
                  style: FilledButton.styleFrom(minimumSize: const Size(0, 42)),
                ),
            ],
          ),
        ),
        Expanded(
          child: _shortages.isEmpty
              ? EmptyState(tr('مفيش نواقص 👌'), icon: Icons.check_circle_outline, onRefresh: () => _load(sync: true))
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                  itemCount: _shortages.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (_, i) {
                    final s = _shortages[i];
                    return Container(
                      padding: const EdgeInsets.all(13),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: PharmColors.lineOf(context)),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(s.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                                Text(
                                    // النواقص بالعلبة زي ما النظام بيعرضها، ومعاها الشريط.
                                    trf('المخزون {boxes} علبة ({strips} شريط) · الحد {min} علبة', {
                                      'boxes': _boxes(s.stockBoxes),
                                      'strips': _qty(s.stockStrips),
                                      'min': _boxes(s.minStockBoxes),
                                    }),
                                    style: TextStyle(color: PharmColors.mutedOf(context), fontSize: 11.5)),
                              ],
                            ),
                          ),
                          InfoPill(
                              text: trf('اطلب {count} علبة', {'count': s.suggestedBoxes}),
                              color: PharmColors.warnOf(context)),
                        ],
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  Future<void> _createPurchaseOrder() async {
    await Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => PurchaseOrdersScreen(products: widget.products),
    ));
  }
}
