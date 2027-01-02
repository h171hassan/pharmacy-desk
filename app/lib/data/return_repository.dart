import 'dart:convert';

import 'package:sqflite/sqflite.dart' hide Batch;

import 'api_client.dart';
import 'local_db.dart';
import 'return_math.dart';
import 'storage.dart';
import 'sync_engine.dart';
import '../app/i18n.dart';


/// فاتورة في القائمة.
class InvoiceRow {
  const InvoiceRow({required this.row});

  final Map<String, Object?> row;

  int get id => (row['id'] as num).toInt();
  int? get serverId => (row['server_id'] as num?)?.toInt();
  String get invoiceNo => (row['invoice_no'] ?? '').toString();
  String get status => (row['status'] ?? '').toString();
  double get total => (row['total'] as num?)?.toDouble() ?? 0;

  /// إجمالي الخصم على الفاتورة (عرض + يدوي + كوبون + نقاط).
  double get discount => (row['discount'] as num?)?.toDouble() ?? 0;

  /// الإجمالي قبل الخصم.
  double get subtotal => (row['subtotal'] as num?)?.toDouble() ?? 0;
  String get createdAt => (row['created_at'] ?? '').toString();
  String get paymentMethod => (row['payment_method'] ?? '').toString();

  bool get canReturn => status == 'completed' && serverId != null;
  bool get synced => serverId != null;

  /// معرّف العميل — لازم لسؤال السيرفر عن الباقي على الفاتورة.
  int? get customerId => (row['customer_id'] as num?)?.toInt();

  /// اسم وتليفون العميل (لو الفاتورة على عميل).
  String get customerName => (row['customer_name'] ?? '').toString();
  String get customerPhone => (row['customer_phone'] ?? '').toString();

  /// الجزء الآجل على الفاتورة والمتحصل منه — «تم الدفع» بيقفل الباقي.
  double get paidCredit => (row['paid_credit'] as num?)?.toDouble() ?? 0;
  double get creditCollected => (row['credit_collected'] as num?)?.toDouble() ?? 0;
  double get creditRemaining {
    final left = paidCredit - creditCollected;
    return left > 0.005 ? left : 0;
  }

  bool get hasCreditDue => creditRemaining > 0 && status == 'completed';

  /// تجاوز حد الائتمان على الفاتورة (لو حصل بموافقة مدير).
  bool get creditOverride => ((row['credit_override'] as num?)?.toInt() ?? 0) == 1;

  /// إجمالي المرتجعات على الفاتورة وعددها.
  double get returnedTotal => (row['returned_total'] as num?)?.toDouble() ?? 0;
  int get returnsCount => (row['returns_count'] as num?)?.toInt() ?? 0;
  bool get hasReturns => returnsCount > 0;

  /// (بند ٥ v1.2.7) مرتجع كامل: الفاتورة تبقى «مرتجعة بالكامل» بدل «مكتملة»،
  /// والإجمالي المعروض يبقى الصافي بعد المرتجع.
  bool get fullyReturned {
    final total = (row['total'] as num?)?.toDouble() ?? 0;
    return hasReturns && returnedTotal + 0.005 >= total;
  }

  /// الصافي بعد المرتجعات (مش أقل من صفر).
  double get netTotal {
    final total = (row['total'] as num?)?.toDouble() ?? 0;
    final net = total - returnedTotal;
    return net > 0 ? net : 0;
  }

  String get statusLabel {
    if (fullyReturned) return tr('مرتجعة بالكامل');
    switch (status) {
      case 'completed':
        return tr('مكتملة');
      case 'held':
        return tr('معلّقة');
      case 'cancelled':
        return tr('ملغاة');
      case 'returned':
        return tr('مرتجعة');
      // (بند ١٠ v1.4.0) الحالة كانت بتطلع بالإنجليزي الخام «partial_return».
      case 'partial_return':
        return tr('مرتجع جزئي');
      default:
        return status;
    }
  }
}

class ReturnResult {
  ReturnResult({
    required this.returnId,
    required this.total,
    required num strips,
    this.returnNo = '',
    this.queued = false,
  }) : strips = strips.toDouble();

  /// (بند ٥ v1.3.6) المرتجع اتسجل محليًا ومستني مزامنة فاتورته.
  final bool queued;

  final int returnId;

  /// رقم المرتجع الرسمي من السيرفر (RT-003209) — فاضي لحد ما يتزامن.
  final String returnNo;

  /// رقم العرض: الرسمي من السيرفر لو موجود، وإلا **رقم مؤقت واضح** —
  /// (بند ٦ v1.2.5) كان بيعرض `RT-000003` المحلي اللي بيبان رقم رسمي
  /// ويختلف عن رقم السيرفر `RT-000001`، فالعميل يشوف رقمين لنفس المرتجع.
  String get displayNo =>
      returnNo.isNotEmpty ? returnNo : trf('مؤقت #{id}', {'id': '$returnId'});
  final double total;

  /// إجمالي الشرائط المرتجعة (ممكن يكون كسر لمرتجع القرص).
  final double strips;

  String get stripsLabel {
    if (strips == strips.roundToDouble()) return strips.toStringAsFixed(0);
    final text = strips.toStringAsFixed(2);
    return text.replaceFirst(RegExp(r'0+$'), '').replaceFirst(RegExp(r'\.$'), '');
  }
}

/// مستودع المرتجعات — بترجّع الكميات للتشغيلات الأصلية.
class ReturnRepository {
  ReturnRepository({Database? db, this.api}) : _injected = db;

  final Database? _injected;

  /// لو موجود، بيستخدمه لجلب sale_item_id الرسمية من السيرفر قبل المرتجع.
  final ApiClient? api;

  Future<Database?> get _db async => _injected ?? await LocalDb.instance();

  /// فواتير للعرض (مكتملة/معلقة/ملغاة) مع فلترة نصية.
  Future<List<InvoiceRow>> invoices({String query = '', bool todayOnly = false}) async {
    final db = await _db;
    if (db == null) return const [];
    // (بند ٣ في تقرير v1.2.1) الفاتورة كانت بتظهر مرتين: نسخة شبح من السحب
    // + نسختنا المحلية. مبنعرضش إلا الفواتير الحقيقية، وبعدين بنلم أي نسخة
    // مكررة لنفس الفاتورة (نفس client_uuid أو نفس الرقم) في صف واحد.
    final where = <String>["s.status IN ('completed','partial_return','returned')"];
    final args = <Object?>[];
    // (بند ٣ v1.2.4) القايمة تخص السيرفر المتصل بس: صفوف السيرفر القديم (لها
    // server_id ومفيهاش وسم) ماتظهرش، والفاتورة المحلية اللي لسه ماتزامنتش
    // (server_id فاضي) تفضل ظاهرة.
    final tag = await currentServerTag();
    if (tag.isNotEmpty) {
      where.add("(s.server_tag = ? OR (s.server_tag IS NULL AND COALESCE(s.server_id,0) = 0))");
      args.add(tag);
    }
    if (todayOnly) {
      final now = DateTime.now();
      where.add('created_at >= ?');
      args.add(DateTime(now.year, now.month, now.day).toIso8601String());
    }
    if (query.trim().isNotEmpty) {
      where.add('invoice_no LIKE ?');
      args.add('%${query.trim()}%');
    }
    // العميل (اسم/تليفون) + إجمالي المرتجعات على كل فاتورة — للعرض والتمييز.
    final rows = await db.rawQuery(
      'SELECT s.*, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address, '
      '(SELECT COALESCE(SUM(r.total), 0) FROM returns r WHERE r.sale_id = s.id) AS returned_total, '
      '(SELECT COUNT(*) FROM returns r WHERE r.sale_id = s.id) AS returns_count '
      'FROM sales s LEFT JOIN customers c ON c.id = s.customer_id'
      '${where.isEmpty ? '' : ' WHERE ${where.join(' AND ').replaceAll('created_at', 's.created_at').replaceAll('invoice_no', 's.invoice_no')}'} '
      'ORDER BY s.created_at DESC LIMIT 200',
      args.isEmpty ? null : args,
    );
    final seen = <String>{};
    final out = <InvoiceRow>[];
    for (final r in rows) {
      final uuid = (r['client_uuid'] ?? '').toString().trim();
      final no = (r['invoice_no'] ?? '').toString().trim();
      final key = uuid.isNotEmpty ? 'u:$uuid' : (no.isNotEmpty ? 'n:$no' : '');
      if (key.isNotEmpty && !seen.add(key)) {
        // نسخة مكررة: لو الصف الحالي مربوط بالسيرفر واللي قبله لأ، بنستبدله.
        final serverId = (r['server_id'] as num?)?.toInt() ?? 0;
        if (serverId > 0) {
          final at = out.indexWhere((x) {
            final xu = (x.row['client_uuid'] ?? '').toString().trim();
            final xn = (x.row['invoice_no'] ?? '').toString().trim();
            return uuid.isNotEmpty ? xu == uuid : xn == no;
          });
          if (at >= 0) out[at] = InvoiceRow(row: r);
        }
        continue;
      }
      out.add(InvoiceRow(row: r));
    }
    return out;
  }

  /// إجمالي الفواتير المكتملة **كلها** اللي مطابقة لنفس فلتر القائمة
  /// (مش أول 200 صف) — عشان الرقم اللي بيتعرض كإجمالي يبقى إجمالي فعلاً.
  Future<double> invoicesTotal({String query = '', bool todayOnly = false}) async {
    final db = await _db;
    if (db == null) return 0;
    final where = <String>["s.status IN ('completed','partial_return','returned')"];
    final args = <Object?>[];
    final tag = await currentServerTag();
    if (tag.isNotEmpty) {
      where.add("(s.server_tag = ? OR (s.server_tag IS NULL AND COALESCE(s.server_id,0) = 0))");
      args.add(tag);
    }
    if (todayOnly) {
      final now = DateTime.now();
      where.add('s.created_at >= ?');
      args.add(DateTime(now.year, now.month, now.day).toIso8601String());
    }
    if (query.trim().isNotEmpty) {
      where.add('s.invoice_no LIKE ?');
      args.add('%${query.trim()}%');
    }
    // (بند ٣ في تقرير v1.2.2) الإجمالي كان بيجمع الصفوف المكررة لنفس الفاتورة
    // (10.00 + 10.00 = 20.00). بنجمع صف واحد لكل فاتورة: نفس client_uuid أو
    // نفس رقم الفاتورة، وإلا الصف نفسه.
    final rows = await db.rawQuery(
      'SELECT COALESCE(ROUND(SUM(t), 2), 0) AS t FROM ('
      // (بند ٥ v1.3.4) الإجمالي كان «قبل المرتجع»: الهيدر 34.80 ومجموع الصفوف
      // الصافي 24.00. بقى صافي بعد المرتجع = إجمالي الفاتورة ناقص مرتجعاتها.
      ' SELECT MAX(s.total) - COALESCE((SELECT SUM(r.total) FROM returns r JOIN sales s2 ON s2.id = r.sale_id'
      " WHERE COALESCE(NULLIF(TRIM(s2.client_uuid), ''), NULLIF(TRIM(s2.invoice_no), ''), 'id:' || s2.id)"
      " = COALESCE(NULLIF(TRIM(s.client_uuid), ''), NULLIF(TRIM(s.invoice_no), ''), 'id:' || s.id)), 0) AS t"
      ' FROM sales s WHERE ${where.join(' AND ')}'
      " GROUP BY COALESCE(NULLIF(TRIM(s.client_uuid), ''), NULLIF(TRIM(s.invoice_no), ''), 'id:' || s.id)"
      ')',
      args.isEmpty ? null : args,
    );
    return (rows.first['t'] as num?)?.toDouble() ?? 0;
  }

  Future<List<Map<String, Object?>>> itemsOf(int saleId) async {
    final db = await _db;
    if (db == null) return const [];
    final rows = await db.query('sale_items', where: 'sale_id = ?', whereArgs: [saleId]);
    // (بند ٢) الفاتورة كانت بتعرض البند مرتين (×0.00 و×12.00) لما المزامنة
    // تسيب سطر مكرر أو سطر كميته صفر. بنلم المكرر في سطر واحد للعرض.
    final out = <Map<String, Object?>>[];
    final index = <int, int>{};
    for (final row in rows) {
      final productId = (row['product_id'] as num?)?.toInt() ?? 0;
      final strips = (row['qty_strips'] as num?)?.toDouble() ?? 0;
      if (strips <= 0) continue; // سطر كميته صفر مايتعرضش أصلًا
      final at = index[productId];
      if (at == null) {
        index[productId] = out.length;
        out.add(Map<String, Object?>.from(row));
        continue;
      }
      final prev = out[at];
      final total = ((prev['total'] as num?)?.toDouble() ?? 0) + ((row['total'] as num?)?.toDouble() ?? 0);
      final qty = ((prev['qty'] as num?)?.toDouble() ?? 0) + ((row['qty'] as num?)?.toDouble() ?? 0);
      final discount = ((prev['discount'] as num?)?.toDouble() ?? 0) + ((row['discount'] as num?)?.toDouble() ?? 0);
      final mergedStrips = ((prev['qty_strips'] as num?)?.toDouble() ?? 0) + strips;
      out[at] = {
        ...prev,
        'qty_strips': mergedStrips,
        'qty': qty,
        'discount': discount,
        'total': total,
      };
    }
    return out;
  }

  /// الكميات القابلة للمرتجع لكل سطر (بعد خصم اللي اترجع قبل كده).
  static double _netPerStrip(Map<String, Object?> item) {
    final qty = (item['qty_strips'] as num?)?.toDouble() ?? 0;
    final price = (item['price'] as num?)?.toDouble() ?? 0;
    final discount = (item['discount'] as num?)?.toDouble() ?? 0;
    if (qty <= 0) return price;
    final net = (qty * price - discount) / qty;
    return net < 0 ? 0 : net;
  }

  Future<List<ReturnableLine>> returnableLines(int saleId) async {
    final db = await _db;
    if (db == null) return const [];
    final items = await db.query('sale_items', where: 'sale_id = ?', whereArgs: [saleId]);
    final returned = await db.rawQuery('''
      SELECT ri.product_id, SUM(ri.qty_strips) AS qty
      FROM return_items ri
      JOIN returns r ON r.id = ri.return_id
      WHERE r.sale_id = ?
      GROUP BY ri.product_id
    ''', [saleId]);
    final returnedMap = {
      for (final r in returned) (r['product_id'] as num).toInt(): (r['qty'] as num?)?.toDouble() ?? 0
    };
    // وحدات العد من ملف الصنف — عشان المرتجع يقدر يستقبل الكمية بالعلبة/الشريط/القرص.
    final ids = items.map((i) => (i['product_id'] as num).toInt()).toSet().toList();
    final productRows = ids.isEmpty
        ? const <Map<String, Object?>>[]
        : await db.query('products',
            columns: ['id', 'units_per_box', 'tablets_per_strip', 'unit_kind'],
            where: 'id IN (${List.filled(ids.length, '?').join(',')})',
            whereArgs: ids);
    final units = {
      for (final r in productRows)
        (r['id'] as num).toInt(): (
          perBox: (r['units_per_box'] as num?)?.toDouble() ?? 0,
          perStrip: (r['tablets_per_strip'] as num?)?.toDouble() ?? 0,
          kind: (r['unit_kind'] ?? '').toString(),
        ),
    };
    final result = <ReturnableLine>[];
    for (final item in items) {
      final productId = (item['product_id'] as num).toInt();
      final u = units[productId];
      result.add(ReturnableLine(
        productId: productId,
        productName: (item['product_name'] ?? '').toString(),
        soldStrips: (item['qty_strips'] as num?)?.toDouble() ?? 0,
        returnedStrips: returnedMap[productId] ?? 0,
        // (بند ٥ v1.3.1) سعر الشريط **بعد** توزيع الخصم: (الكمية × السعر −
        // الخصم) ÷ الكمية. ده اللي السيرفر بيرجّعه في المرتجع، وبيخلي شاشة
        // المرتجع تقول 10.80 على بيع 12.00 بكوبون 10%.
        pricePerStrip: _netPerStrip(item),
        batchId: (item['batch_id'] as num?)?.toInt(),
        unit: (item['unit'] ?? '').toString(),
        unitFactor: (item['unit_factor'] as num?)?.toDouble() ?? 1,
        stripsPerBox: u?.perBox ?? 0,
        unitsPerStrip: u?.perStrip ?? 0,
        unitKind: u?.kind ?? '',
      ));
    }
    // (بند ٢) سطر واحد لكل صنف: السطور المكرّرة كانت بتعمل حقلين كمية مربوطين
    // وإجمالي مضاعف، وسطر كميته صفر كان بيظهر «×0.00» ويمنع التأكيد.
    return mergeReturnableLines(result);
  }

  /// تنفيذ مرتجع: إرجاع الكميات للتشغيلات + حفظ المرتجع + سطر مزامنة.
  Future<ReturnResult> createReturn({
    required InvoiceRow invoice,
    required ReturnPlan plan,
    String reason = '',
    String userName = '',
    String refundMethod = 'cash',
  }) async {
    final db = await _db;
    if (db == null) throw StateError(tr('قاعدة البيانات مش متاحة'));
    // (بند ٥ v1.3.6) الفاتورة اللي لسه ما اتزامنتش ما بتمنعش المرتجع: بيتسجل
    // محليًا ويفضل في الطابور لحد ما الفاتورة تتزامن، وبعدها يتنفذ لوحده.
    // قبل كده كان بيرمي StateError فالواجهة تعرض «Bad state:» وتفشل.

    // معرّفات سطور الفاتورة على السيرفر — بتتحل قبل الترانزاكشن
    // (استعلام جوه ترانزاكشن مفتوح على نفس القاعدة بيعمل deadlock).
    final serverItemIds = await _resolveServerItemIds(invoice);

    // معرّف المرتجع الفريد — بره الترانزاكشن عشان يفضل ثابت لو اتعادت.
    final returnUuid = 'rt-${invoice.id}-${DateTime.now().microsecondsSinceEpoch}';

    final returnId = await db.transaction((txn) async {
      final newId = await txn.insert('returns', {
        'sale_id': invoice.id,
        'invoice_no': invoice.invoiceNo,
        'total': plan.total,
        'reason': reason,
        'user_name': userName,
        'refund_method': refundMethod,
        'created_at': DateTime.now().toIso8601String(),
      });

      final payloadItems = <Map<String, Object?>>[];
      for (final line in plan.lines) {
        await txn.insert('return_items', {
          'return_id': newId,
          'product_id': line.productId,
          'product_name': line.productName,
          'batch_id': line.batchId,
          'qty_strips': line.qtyStrips,
          'price': line.qtyStrips == 0 ? 0 : line.total / line.qtyStrips,
          'total': line.total,
        });

        // رجوع الكمية على نفس التشغيلة اللي اتباعت منها.
        if (line.batchId != null) {
          await txn.rawUpdate('UPDATE batches SET qty_strips = qty_strips + ? WHERE id = ?',
              [line.qtyStrips, line.batchId]);
        }

        // (بند ٢ في تقرير v1.2.2) بنبعت معرّف السطر على السيرفر لو عرفناه.
        // لو لسه مش معروف، الواجهة بتمنع التنفيذ برسالة واضحة قبل ما نوصل هنا
        // (شوف `_openReturn`)، عشان ما نبعتش null والسيرفر يرد 400.
        payloadItems.add({
          // (بند ٢ v1.2.4) بنبعت الصنف كمان: لو معرّف السطر مش متاح على الجهاز
          // السيرفر بيطابق السطر بالصنف جوه نفس الفاتورة بدل ما يرد 400.
          'sale_item_id': serverItemIds[line.productId],
          'product_id': line.productId,
          // (بند ٢ v1.3.7) المعرّف ده محلي — الـoutbox بيحوّله لمعرّف السيرفر
          // وقت الإرسال (لو الفاتورة اتزامنت بعد تسجيل المرتجع).
          'local_product_id': line.productId,
          'qty_strips': line.qtyStrips,
        });
      }

      await txn.insert('outbox', {
        'entity': 'return',
        'op': 'create',
        'local_id': newId,
        'payload': jsonEncode({
          'sale_id': invoice.serverId,
          // (بند ٨أ v1.3.4) معرّف الفاتورة محليًا: لو الفاتورة لسه ما اتزامنتش
          // وقت الإرسال، الـoutbox بيحوّله لمعرّف السيرفر بعد ما تتزامن.
          'local_sale_id': invoice.id,
          // (بند ٣ v1.2.5) معرّف ثابت للمرتجع ده: بيتولد مرة واحدة وقت
          // الإنشاء وبيتبعت مع كل محاولة إرسال، فلو الشبكة قطعت والـoutbox
          // أعاد الإرسال السيرفر بيرجّع نفس المرتجع بدل ما ينفذ واحد تاني
          // ويحرك المخزون مرتين.
          'client_uuid': returnUuid,
          'items': payloadItems,
          'reason': reason,
          'refund_method': refundMethod,
        }),
        'status': 'pending',
        'attempts': 0,
        'created_at': DateTime.now().toIso8601String(),
      });

      // (بند ٥ v1.4.2) حالة الفاتورة محليًا كانت بتفضل «مكتملة» بعد المرتجع
      // لحد ما السحب يجيبها من السيرفر، فالقايمة تعرض حالة قديمة. بنحدّثها هنا
      // بنفس قاعدة السيرفر: مجموع المرتجعات = إجمالي الفاتورة → مرتجعة، وإلا جزئي.
      final sumRow = await txn.rawQuery(
          'SELECT COALESCE(SUM(total),0) t FROM returns WHERE sale_id = ?', [invoice.id]);
      final returned = ((sumRow.first['t'] as num?) ?? 0).toDouble();
      final status = returned + 0.005 >= invoice.total ? 'returned' : 'partial_return';
      await txn.update('sales', {'status': status},
          where: 'id = ? AND status = ?', whereArgs: [invoice.id, 'completed']);
      return newId;
    });

    // (بند ٣ v1.2.8) الإيصال الفوري كان بيطبع «مؤقت #n» لحد المزامنة الجاية
    // (كل ٣٠ ثانية)، فالعميل يمشي بإيصال برقم مؤقت. لو الشبكة موجودة بنرفع
    // المرتجع على طول هنا ونرجّع رقم السيرفر في نفس الإيصال. لو الشبكة قطعت
    // الطابور بيفضل زي ما هو والمزامنة بترفعه بعدين — نفس السلوك القديم.
    String returnNo = '';
    try {
      final api = await ApiClient.fromSettings();
      await SyncEngine(api: api, db: db).push();
      final rows = await db.query('returns',
          columns: ['invoice_no'], where: 'id = ?', whereArgs: [returnId], limit: 1);
      final stored = rows.isEmpty ? '' : (rows.first['invoice_no'] ?? '').toString();
      // قبل المزامنة العمود فيه رقم الفاتورة الأصلية — مش رقم مرتجع.
      if (stored.isNotEmpty && stored != invoice.invoiceNo) returnNo = stored;
    } catch (_) {
      // مفيش شبكة أو السيرفر رفض — بنكمل بالإيصال المؤقت زي الأول.
    }
    return ReturnResult(
      returnId: returnId,
      total: plan.total,
      strips: plan.strips,
      returnNo: returnNo,
      // الفاتورة نفسها لسه في الطابور → المرتجع هيستنى دوره.
      queued: invoice.serverId == null,
    );
  }

  /// خريطة product_id → sale_item_id الرسمي.
  ///
  /// الأولوية للمخزّن محليًا، ولو مش موجود بنجيبه من السيرفر (GET /api/sales/{id}).
  Future<Map<int, int>> _resolveServerItemIds(InvoiceRow invoice) async {
    final result = <int, int>{};
    final items = await itemsOf(invoice.id);
    for (final item in items) {
      final serverItemId = (item['server_id'] as num?)?.toInt();
      final productId = (item['product_id'] as num).toInt();
      if (serverItemId != null) result[productId] = serverItemId;
    }
    final client = api;
    // (بند ٢ في تقرير v1.2.2) لو أي سطر لسه مالوش sale_item_id بنحاول نجيبه من
    // السيرفر — قبل كده كنا بنبعت null والسيرفر يرد 400 «بند غير موجود».
    final covered = result.length >= items.length;
    if (covered || client == null || invoice.serverId == null) return result;

    final detail = await client.raw('GET', '/api/sales/${invoice.serverId}');
    final sale = (detail['sale'] as Map?)?.cast<String, dynamic>();
    final remoteItems = (sale?['items'] as List?) ?? const [];

    // السيرفر بيرجّع product_id بمعرّف السيرفر، وسطورنا المحلية بمعرّف محلي —
    // فبنحوّل بينهم عن طريق جدول الأصناف.
    final db = _injected ?? await _db;
    final localProducts = db == null ? const <Map<String, Object?>>[] : await db.query('products');
    final localToServer = <int, int>{};
    final serverToLocal = <int, int>{};
    for (final row in localProducts) {
      final localId = (row['id'] as num?)?.toInt();
      final serverId = (row['server_id'] as num?)?.toInt();
      if (localId == null || serverId == null) continue;
      localToServer[localId] = serverId;
      serverToLocal[serverId] = localId;
    }
    for (final raw in remoteItems) {
      if (raw is! Map) continue;
      final itemId = (raw['id'] as num?)?.toInt();
      final productId = (raw['product_id'] as num?)?.toInt();
      if (itemId == null || productId == null) continue;
      final localId = serverToLocal[productId];
      if (localId != null) {
        result[localId] = itemId;
      } else {
        result[productId] = itemId;
      }
    }
    // خزّنهم محليًا عشان المرات الجاية.
    for (final entry in result.entries) {
      await (_injected ?? await _db)?.update('sale_items', {'server_id': entry.value},
          where: 'sale_id = ? AND product_id = ?', whereArgs: [invoice.id, entry.key]);
    }
    return result;
  }

  /// سطور مرتجع بعينه — لمستند المرتجع الكامل.
  Future<List<Map<String, Object?>>> returnItemsOf(int returnId) async {
    final db = await _db;
    if (db == null) return const [];
    return db.query('return_items', where: 'return_id = ?', whereArgs: [returnId]);
  }

  Future<List<Map<String, Object?>>> returnsOf(int saleId) async {
    final db = await _db;
    if (db == null) return const [];
    return db.query('returns', where: 'sale_id = ?', whereArgs: [saleId], orderBy: 'created_at DESC');
  }
}
