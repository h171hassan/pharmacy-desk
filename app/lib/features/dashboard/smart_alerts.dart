import 'dart:convert';

import 'package:flutter/material.dart';

import '../../app/i18n.dart';
import '../../app/theme.dart';
import '../../data/api_client.dart';

/// تنبيهات ذكية للمالك عند فتح البرنامج (ميزة ١).
///
/// السيرفر بيرجّع: أصناف قربت صلاحيتها، أصناف تحت حد الطلب، وعملاء عليهم
/// ديون. كل صف فيه معرّف عشان الضغط يودي على الصنف/العميل.
class SmartAlerts {
  const SmartAlerts({this.expiry = const [], this.low = const [], this.debts = const [], this.hidden = false});

  final List<ExpiryAlert> expiry;
  final List<LowStockAlert> low;
  final List<DebtAlert> debts;

  /// الدور الحالي مش مسموح له يشوف التنبيهات.
  final bool hidden;

  bool get isEmpty => expiry.isEmpty && low.isEmpty && debts.isEmpty;
  int get count => expiry.length + low.length + debts.length;

  static SmartAlerts fromJson(Map<String, dynamic> j) => SmartAlerts(
        hidden: j['hidden'] == true,
        expiry: ((j['expiry'] as List?) ?? const [])
            .whereType<Map>()
            .map((m) => ExpiryAlert.fromJson(m.cast<String, dynamic>()))
            .toList(),
        low: ((j['low'] as List?) ?? const [])
            .whereType<Map>()
            .map((m) => LowStockAlert.fromJson(m.cast<String, dynamic>()))
            .toList(),
        debts: ((j['debts'] as List?) ?? const [])
            .whereType<Map>()
            .map((m) => DebtAlert.fromJson(m.cast<String, dynamic>()))
            .toList(),
      );

  static Future<SmartAlerts?> load() async {
    try {
      final api = await ApiClient.fromSettings();
      final body = await api.raw('GET', '/api/alerts');
      return SmartAlerts.fromJson(body);
    } catch (_) {
      // أوفلاين أو مفيش صلاحية — مفيش تنبيهات، ومش بنقفل البرنامج.
      return null;
    }
  }
}

class ExpiryAlert {
  const ExpiryAlert({required this.productId, required this.name, required this.batchNo, required this.expiryDate, required this.daysLeft, required this.qtyStrips});
  final int productId;
  final String name;
  final String batchNo;
  final String expiryDate;
  final int daysLeft;
  final double qtyStrips;

  factory ExpiryAlert.fromJson(Map<String, dynamic> j) => ExpiryAlert(
        productId: (j['product_id'] as num?)?.toInt() ?? 0,
        name: (j['name'] ?? '').toString(),
        batchNo: (j['batch_no'] ?? '').toString(),
        expiryDate: (j['expiry_date'] ?? '').toString(),
        daysLeft: (j['days_left'] as num?)?.toInt() ?? 0,
        qtyStrips: (j['qty_strips'] as num?)?.toDouble() ?? 0,
      );
}

class LowStockAlert {
  const LowStockAlert({required this.productId, required this.name, required this.stockStrips, required this.minStock});
  final int productId;
  final String name;
  final double stockStrips;
  final String minStock;

  factory LowStockAlert.fromJson(Map<String, dynamic> j) => LowStockAlert(
        productId: (j['product_id'] as num?)?.toInt() ?? 0,
        name: (j['name'] ?? '').toString(),
        stockStrips: (j['stock_strips'] as num?)?.toDouble() ?? 0,
        minStock: (j['min_stock'] ?? '').toString(),
      );
}

class DebtAlert {
  const DebtAlert({required this.customerId, required this.name, required this.phone, required this.balance});
  final int customerId;
  final String name;
  final String phone;
  final double balance;

  factory DebtAlert.fromJson(Map<String, dynamic> j) => DebtAlert(
        customerId: (j['customer_id'] as num?)?.toInt() ?? 0,
        name: (j['name'] ?? '').toString(),
        phone: (j['phone'] ?? '').toString(),
        balance: (j['balance'] as num?)?.toDouble() ?? 0,
      );
}

/// يفتح لوحة التنبيهات. بترجّع `true` لو المستخدم داس على حاجة.
Future<void> showSmartAlerts(BuildContext context, SmartAlerts alerts, {void Function(String kind, int id)? onOpen}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (ctx) => Directionality(
      textDirection: TextDirection.rtl,
      child: DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.7,
        maxChildSize: 0.95,
        builder: (ctx2, controller) => ListView(
          controller: controller,
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
          children: [
            Row(
              children: [
                Icon(Icons.notifications_active_outlined, color: PharmColors.primaryOf(ctx)),
                const SizedBox(width: 8),
                Text(tr('تنبيهات النهاردة'), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                const Spacer(),
                Text('${alerts.count}', style: TextStyle(color: PharmColors.mutedOf(ctx), fontSize: 13)),
              ],
            ),
            const SizedBox(height: 4),
            Text(tr('صلاحية قريبة · نقص مخزون · ديون عملاء — دوس على أي سطر تروح عليه.'),
                style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(ctx))),
            if (alerts.expiry.isNotEmpty) ...[
              const SizedBox(height: 14),
              _sectionTitle(ctx, tr('قربت صلاحيتها'), alerts.expiry.length),
              for (final a in alerts.expiry)
                ListTile(
                  key: ValueKey('alert-expiry-${a.productId}'),
                  dense: true,
                  leading: Icon(Icons.event_busy_outlined, color: PharmColors.warnOf(ctx), size: 20),
                  title: Text(a.name, style: const TextStyle(fontSize: 13)),
                  subtitle: Text(
                      trf('تشغيلة {batch} · {date} · باقي {days} يوم · {qty} شريط',
                          {'batch': a.batchNo, 'date': a.expiryDate, 'days': '${a.daysLeft}', 'qty': _q(a.qtyStrips)}),
                      style: const TextStyle(fontSize: 11)),
                  onTap: () {
                    Navigator.pop(ctx);
                    onOpen?.call('product', a.productId);
                  },
                ),
            ],
            if (alerts.low.isNotEmpty) ...[
              const SizedBox(height: 14),
              _sectionTitle(ctx, tr('تحت حد الطلب'), alerts.low.length),
              for (final a in alerts.low)
                ListTile(
                  key: ValueKey('alert-low-${a.productId}'),
                  dense: true,
                  leading: Icon(Icons.trending_down_rounded, color: PharmColors.dangerOf(ctx), size: 20),
                  title: Text(a.name, style: const TextStyle(fontSize: 13)),
                  subtitle: Text(
                      trf('المتاح {qty} شريط · حد الطلب {min}',
                          {'qty': _q(a.stockStrips), 'min': a.minStock.isEmpty ? '—' : a.minStock}),
                      style: const TextStyle(fontSize: 11)),
                  onTap: () {
                    Navigator.pop(ctx);
                    onOpen?.call('product', a.productId);
                  },
                ),
            ],
            if (alerts.debts.isNotEmpty) ...[
              const SizedBox(height: 14),
              _sectionTitle(ctx, tr('ديون عملاء'), alerts.debts.length),
              for (final a in alerts.debts)
                ListTile(
                  key: ValueKey('alert-debt-${a.customerId}'),
                  dense: true,
                  leading: Icon(Icons.account_balance_wallet_outlined, color: PharmColors.warnOf(ctx), size: 20),
                  title: Text(a.name, style: const TextStyle(fontSize: 13)),
                  subtitle: Text(a.phone.isEmpty ? trf('مديونية {amount} ج.م', {'amount': a.balance.toStringAsFixed(2)}) : '${a.phone} · ${a.balance.toStringAsFixed(2)}',
                      style: const TextStyle(fontSize: 11)),
                  onTap: () {
                    Navigator.pop(ctx);
                    onOpen?.call('customer', a.customerId);
                  },
                ),
            ],
          ],
        ),
      ),
    ),
  );
}

Widget _sectionTitle(BuildContext ctx, String title, int n) => Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Row(
        children: [
          Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
          const SizedBox(width: 6),
          Text('($n)', style: TextStyle(fontSize: 12, color: PharmColors.mutedOf(ctx))),
        ],
      ),
    );

String _q(double v) => v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toStringAsFixed(2);


/// شريط التنبيهات على الرئيسية: بيحمّل مرة عند الفتح، بيعرض العدد، وبيفتح
/// اللوحة لما تدوس عليه. للمالك/المدير بس (السيرفر بيرفض غيرهم).
class SmartAlertsBanner extends StatefulWidget {
  const SmartAlertsBanner({super.key, this.role = '', this.onOpen});

  final String role;
  final void Function(String kind, int id)? onOpen;

  @override
  State<SmartAlertsBanner> createState() => _SmartAlertsBannerState();
}

class _SmartAlertsBannerState extends State<SmartAlertsBanner> {
  SmartAlerts? _alerts;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final a = await SmartAlerts.load();
    if (!mounted) return;
    setState(() {
      _alerts = a;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const SizedBox.shrink();
    final a = _alerts;
    if (a == null || a.hidden || a.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Material(
        color: PharmColors.warnOf(context).withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          key: const ValueKey('smart-alerts-banner'),
          borderRadius: BorderRadius.circular(14),
          onTap: () => showSmartAlerts(context, a, onOpen: widget.onOpen),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: Row(
              children: [
                Icon(Icons.notifications_active_rounded, color: PharmColors.warnOf(context), size: 20),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(trf('{n} تنبيه محتاج مراجعة', {'n': '${a.count}'}),
                          style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                      Text(
                        trf('{exp} صلاحية قريبة · {low} تحت حد الطلب · {debt} ديون',
                            {'exp': '${a.expiry.length}', 'low': '${a.low.length}', 'debt': '${a.debts.length}'}),
                        style: TextStyle(fontSize: 11, color: PharmColors.mutedOf(context)),
                      ),
                    ],
                  ),
                ),
                Icon(Icons.chevron_left_rounded, color: PharmColors.mutedOf(context)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
