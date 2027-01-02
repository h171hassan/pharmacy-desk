import 'dart:convert';

import 'package:sqflite/sqflite.dart' hide Batch;

import 'api_client.dart';
import 'local_db.dart';
import 'server_identity.dart';
import 'sync_cursor.dart';
import '../app/i18n.dart';
import 'storage.dart';

/// نتيجة سحب الفواتير والمرتجعات من السيرفر.
class InvoicePullReport {
  const InvoicePullReport({
    this.sales = 0,
    this.returns = 0,
    this.deleted = 0,
    this.error,
    this.since = '',
    this.incremental = false,
  });

  final int sales;
  final int returns;
  final int deleted;
  final String? error;

  /// المؤشر اللي اتسحب منه (فاضي في أول سحب).
  final String since;
  final bool incremental;

  bool get ok => error == null;

  String get summary => error != null
      ? trf('تعذر سحب الفواتير: {error}', {'error': error})
      : trf('فواتير من الأجهزة التانية: {sales} · مرتجعات: {returns}',
          {'sales': '$sales', 'returns': '$returns'});
}

/// سحب الفواتير والمرتجعات من السيرفر — عشان فاتورة على جهاز تظهر على كل
/// الأجهزة، ويبقى ممكن تعمل عليها مرتجع من أي كاشير.
///
/// قواعد مهمة:
/// - السحب **مابيلمسش** المخزون. الخصم بيحصل على السيرفر وقت البيع، والجهاز
///   بياخد الرصيد الجديد من سحب الأصناف/التشغيلات (`CatalogSync`). لو خصمنا هنا
///   تاني تبقى الفاتورة الواحدة خصمت مرتين.
/// - السحب تفاضلي بمؤشر واحد (`sync_since_invoices`) لأن سجل التغيير على
///   السيرفر فيه الفواتير والمرتجعات وسطورها مع بعض.
/// - الكتابة `upsert` بمفتاح `server_id`، فإعادة نفس الصفحة مش بتكرر فاتورة.
class InvoiceSync {
  InvoiceSync({required this.api, Database? db}) : _injected = db;

  final ApiClient api;
  final Database? _injected;

  Future<Database?> get _db async => _injected ?? await LocalDb.instance();

  static const int pageSize = 200;
  static const int maxPages = 10;

  Future<InvoicePullReport> pull() async {
    final db = await _db;
    if (db == null) return InvoicePullReport(error: tr('قاعدة البيانات المحلية مش متاحة'));
    // (بند ١/٢/٥ v1.3.0) لو السيرفر اتغير، المؤشر والكاش القديم بيتشالوا قبل
    // أي سحب — وإلا السحب التفاضلي بيكمّل من نقطة سيرفر تاني والفواتير
    // الجديدة ما بتنزلش خالص.
    await ServerIdentity.ensure(db, api);
    final tenant = api.tenantSlug;
    // (بند ١ v1.3.3) مرتجع وصل قبل فاتورته بيتحفظ هنا ويتحل في السحب اللي بعده
    // بدل ما يضيع: المؤشر بيمشي قدم والمرتجع ماكانش بيرجع تاني في أي صفحة.
    _pending = await _loadPending(db);
    final had = await SyncCursor.since(db, 'invoices', tenant: tenant);
    var since = had;
    var sales = 0;
    var returns = 0;
    var deleted = 0;
    try {
      for (var page = 0; page < maxPages; page++) {
        final res = await api.raw('GET', '/api/local/pull/invoices', query: {
          'limit': '$pageSize',
          if (since != null && since.isNotEmpty) 'since': since,
        });
        final applied = await _apply(db, res);
        sales += applied.sales;
        returns += applied.returns;
        deleted += applied.deleted;
        final next = (res['next_since'] ?? '').toString().trim();
        if (next.isNotEmpty && next != since) {
          since = next;
          await SyncCursor.save(db, 'invoices', next, tenant: tenant);
        }
        final more = res['has_more'] == true || res['has_more'] == 1;
        if (!more) break;
      }
      // محاولة أخيرة للمرتجعات اللي فاتورتها وصلت في صفحة متأخرة.
      if (_pending.isNotEmpty) {
        final retried = await _retryPending(db);
        returns += retried;
      }
      await _savePending(db);
      return InvoicePullReport(
        sales: sales,
        returns: returns,
        deleted: deleted,
        since: since ?? '',
        incremental: had != null,
      );
    } on ApiException catch (e) {
      return InvoicePullReport(
        sales: sales,
        returns: returns,
        deleted: deleted,
        error: e.message,
        since: since ?? '',
        incremental: had != null,
      );
    }
  }

  Future<({int sales, int returns, int deleted})> _apply(
      Database db, Map<String, dynamic> res) async {
    final saleRows = (res['sales'] as List?) ?? const [];
    final returnRows = (res['returns'] as List?) ?? const [];
    final del = (res['deleted_ids'] as Map?) ?? const {};
    final goneSales = _ids(del['sales']);
    final goneReturns = _ids(del['returns']);
    if (saleRows.isEmpty &&
        returnRows.isEmpty &&
        goneSales.isEmpty &&
        goneReturns.isEmpty) {
      return (sales: 0, returns: 0, deleted: 0);
    }
    var sales = 0;
    var returns = 0;
    var deleted = 0;
    await db.transaction((txn) async {
      final maps = await _Maps.load(txn);
      for (final raw in saleRows) {
        if (raw is! Map) continue;
        if (await _upsertSale(txn, Map<String, dynamic>.from(raw), maps)) sales++;
      }
      for (final raw in returnRows) {
        if (raw is! Map) continue;
        final row = Map<String, dynamic>.from(raw);
        if (await _upsertReturn(txn, row, maps)) {
          returns++;
        } else {
          // الفاتورة لسه ما وصلتش: بنحتفظ بالمرتجع ونحاول تاني في السحب الجاي.
          _pending[row['id'].toString()] = row;
        }
      }
      for (final id in goneSales) {
        final n = await txn.update('sales', {'status': 'cancelled'},
            where: 'server_id = ?', whereArgs: [id]);
        if (n > 0) deleted++;
      }
      for (final id in goneReturns) {
        final rows = await txn.query('returns',
            columns: ['id'], where: 'server_id = ?', whereArgs: [id], limit: 1);
        if (rows.isEmpty) continue;
        final localId = (rows.first['id'] as num).toInt();
        await txn.delete('return_items', where: 'return_id = ?', whereArgs: [localId]);
        await txn.delete('returns', where: 'id = ?', whereArgs: [localId]);
        deleted++;
      }
    });
    await _liftInvoiceSequence(db, saleRows);
    return (sales: sales, returns: returns, deleted: deleted);
  }

  /// (بند ٢ v1.3.0) عدّاد أكواد الإيصالات المحلي بيتأخر عن السيرفر لما تكون
  /// فيه فواتير من جهاز تاني (WR29 على السيرفر والجهاز لسه هيكتب WR28).
  /// بعد كل سحب بنرفع العدّاد لأعلى رقم شفناه.
  Future<void> _liftInvoiceSequence(Database db, List saleRows) async {
    final top = <String, int>{};
    for (final raw in saleRows) {
      if (raw is! Map) continue;
      final code = (raw['code'] ?? '').toString().trim();
      if (code.isEmpty) continue;
      final m = RegExp(r'^(.*?)(\d+)$').firstMatch(code);
      if (m == null) continue;
      final prefix = m.group(1) ?? '';
      final n = int.tryParse(m.group(2) ?? '') ?? 0;
      if (prefix.isEmpty || n <= 0) continue;
      if ((top[prefix] ?? 0) < n) top[prefix] = n;
    }
    for (final entry in top.entries) {
      final key = 'invoice_seq_${entry.key}';
      final rows = await db.query('app_meta',
          columns: ['value'], where: 'key = ?', whereArgs: [key], limit: 1);
      final current = rows.isEmpty ? 0 : int.tryParse((rows.first['value'] ?? '').toString()) ?? 0;
      if (current >= entry.value) continue;
      await db.insert(
        'app_meta',
        {
          'key': key,
          'value': '${entry.value}',
          'updated_at': DateTime.now().toIso8601String(),
        },
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    }
  }

  Future<bool> _upsertSale(
      DatabaseExecutor db, Map<String, dynamic> s, _Maps maps) async {
    final serverId = _int(s['id']);
    if (serverId == null) return false;
    final uuid = (s['client_uuid'] ?? '').toString().trim();
    final cash = _d(s['paid_cash']);
    final card = _d(s['paid_card']);
    final wallet = _d(s['paid_wallet']);
    final credit = _d(s['paid_credit']);
    final values = <String, Object?>{
      'server_id': serverId,
      'invoice_no': (s['code'] ?? '').toString(),
      'client_uuid': uuid,
      'status': _status(s['status']),
      'payment_method': _method(cash: cash, card: card, wallet: wallet, credit: credit),
      'subtotal': _d(s['subtotal']),
      'discount': _d(s['discount']),
      'total': _d(s['total']),
      'paid': cash + card + wallet + credit,
      'paid_cash': cash,
      'paid_card': card,
      'paid_wallet': wallet,
      'paid_credit': credit,
      'credit_collected': _d(s['credit_paid']),
      'customer_id': maps.customer(_int(s['customer_id'])),
      'user_name': (s['cashier_name'] ?? '').toString(),
      'branch_id': _int(s['branch_id']),
      'created_at': _iso(s['created_at']),
      'tax_amount': _d(s['tax_amount']),
      'rounding_amount': _d(s['rounding_amount']),
    };
    var found = await db.query('sales',
        columns: ['id'], where: 'server_id = ?', whereArgs: [serverId], limit: 1);
    if (found.isEmpty && uuid.isNotEmpty) {
      // فاتورة اتعملت على الجهاز ده واترفعت، والسيرفر رجّعها في السحب: بنربط
      // صفّنا المحلي بيها بدل ما نعمل نسخة تانية.
      found = await db.query('sales',
          columns: ['id'],
          where: 'client_uuid = ? AND (server_id IS NULL OR server_id = 0)',
          whereArgs: [uuid],
          limit: 1);
    }
    // (بند ٣ v1.2.4) الفاتورة اللي بتيجي من السيرفر بتتوسم بالسيرفر المتصل.
    values['server_tag'] = await currentServerTag();
    int localId;
    if (found.isNotEmpty) {
      localId = (found.first['id'] as num).toInt();
      await db.update('sales', values, where: 'id = ?', whereArgs: [localId]);
    } else {
      localId = await db.insert('sales', values);
    }

    final items = (s['items'] as List?) ?? const [];
    if (items.isNotEmpty) {
      await db.delete('sale_items', where: 'sale_id = ?', whereArgs: [localId]);
      for (final raw in items) {
        if (raw is! Map) continue;
        final item = Map<String, dynamic>.from(raw);
        final qtyStrips = _d(item['qty_strips']);
        // (بند ٤ v1.3.0) السعر اللي بعد توزيع الخصومات (`price_after`) هو اللي
        // السيرفر بيرجّعه في المرتجع. استخدام `unit_price` كان بيخلي شاشة
        // المرتجع تقول 12.00 والسيرفر يرجّع 10.80 على بيع بكوبون.
        // (بند ٥ v1.3.1) السطر بيتخزن بسعره الأصلي وخصمه زي ما الاتنين على
        // السيرفر: 12.00 − 1.20 = 10.80. اللي كان غلط في 1.3.0 إني كنت بحط
        // السعر بعد الخصم (10.80) وأطرح الخصم تاني (يطلع 9.60). المرتجع بياخد
        // الصافي من `returnableLines` مش من العمود ده.
        final price = _d(item['unit_price']);
        final discount = _d(item['discount_amount']);
        final lineTotal = (qtyStrips * price - discount);
        await db.insert('sale_items', {
          'sale_id': localId,
          'server_id': _int(item['id']),
          'product_id': maps.product(_int(item['product_id'])) ?? _int(item['product_id']) ?? 0,
          'product_name': (item['product_name'] ?? '').toString(),
          'batch_id': maps.batch(_int(item['batch_id'])) ?? _int(item['batch_id']),
          'qty_strips': qtyStrips,
          'qty': (_int(item['qty_units']) ?? qtyStrips.round()),
          'unit': (item['unit'] ?? '').toString(),
          'unit_factor': _d(item['unit_factor']) == 0 ? 1 : _d(item['unit_factor']),
          'price': price,
          'discount': discount,
          'total': lineTotal < 0 ? 0 : lineTotal,
        });
      }
    }
    return true;
  }

  Future<bool> _upsertReturn(
      DatabaseExecutor db, Map<String, dynamic> r, _Maps maps) async {
    final serverId = _int(r['id']);
    if (serverId == null) return false;
    final saleServerId = _int(r['sale_id']);
    if (saleServerId == null) return false;
    final saleRows = await db.query('sales',
        columns: ['id', 'invoice_no'],
        where: 'server_id = ?',
        whereArgs: [saleServerId],
        limit: 1);
    if (saleRows.isEmpty) return false; // الفاتورة لسه ما وصلتش — تتحل في السحب الجاي
    final localSaleId = (saleRows.first['id'] as num).toInt();
    // (بند ٦ v1.4.2) رقم المرتجع الرسمي (RT-000004) مش رقم الفاتورة: العمود
    // `invoice_no` في جدول المرتجعات هو رقم المرتجع، وكان بياخد sale_code
    // فالصف يفضل «مؤقت #4» بعد المزامنة.
    final returnNo = (r['return_no'] ?? r['code'] ?? '').toString().trim();
    final invoiceNo = returnNo.isNotEmpty
        ? returnNo
        : (r['sale_code'] ?? saleRows.first['invoice_no'] ?? '').toString();
    final values = <String, Object?>{
      'server_id': serverId,
      'sale_id': localSaleId,
      'invoice_no': invoiceNo,
      'total': _d(r['total']),
      'reason': (r['reason'] ?? '').toString(),
      'user_name': (r['created_by_name'] ?? '').toString(),
      'refund_method': ((r['refund_method'] ?? 'cash').toString().isEmpty)
          ? 'cash'
          : (r['refund_method'] ?? 'cash').toString(),
      'created_at': _iso(r['created_at']),
    };
    final found = await db.query('returns',
        columns: ['id'], where: 'server_id = ?', whereArgs: [serverId], limit: 1);
    int localId;
    if (found.isNotEmpty) {
      localId = (found.first['id'] as num).toInt();
      await db.update('returns', values, where: 'id = ?', whereArgs: [localId]);
    } else {
      localId = await db.insert('returns', values);
    }
    final items = (r['items'] as List?) ?? const [];
    if (items.isNotEmpty) {
      await db.delete('return_items', where: 'return_id = ?', whereArgs: [localId]);
      for (final raw in items) {
        if (raw is! Map) continue;
        final item = Map<String, dynamic>.from(raw);
        final qty = _d(item['qty_strips']);
        final amount = _d(item['amount']);
        final productServerId = _int(item['product_id']);
        final productId = maps.product(productServerId) ?? productServerId ?? 0;
        var productName = '';
        if (productId != 0) {
          final nameRows = await db.query('products',
              columns: ['name'], where: 'id = ?', whereArgs: [productId], limit: 1);
          if (nameRows.isNotEmpty) productName = (nameRows.first['name'] ?? '').toString();
        }
        await db.insert('return_items', {
          'return_id': localId,
          'product_id': productId,
          'product_name': productName,
          'batch_id': maps.batch(_int(item['batch_id'])) ?? _int(item['batch_id']),
          'qty_strips': qty,
          'price': qty == 0 ? 0 : amount / qty,
          'total': amount,
        });
      }
    }
    return true;
  }

  static List<int> _ids(Object? raw) {
    if (raw is! List) return const [];
    final out = <int>[];
    for (final v in raw) {
      final id = v is num ? v.toInt() : int.tryParse('$v'.trim());
      if (id != null && id > 0) out.add(id);
    }
    return out;
  }

  static int? _int(Object? v) {
    if (v is num) return v.toInt();
    if (v == null) return null;
    return int.tryParse(v.toString().trim());
  }

  static double _d(Object? v) {
    if (v is num) return v.toDouble();
    if (v == null) return 0;
    return double.tryParse(v.toString().trim()) ?? 0;
  }

  /// السيرفر بيرجّع `YYYY-MM-DD HH:MM:SS` (UTC) وأحيانًا ISO كامل. القاعدة
  /// المحلية بتقارن النص، فبنوحّده على ISO.
  static String _iso(Object? v) {
    final text = (v ?? '').toString().trim();
    if (text.isEmpty) return DateTime.now().toIso8601String();
    if (text.contains('T')) return text;
    final parsed = DateTime.tryParse(text.replaceFirst(' ', 'T'));
    return (parsed ?? DateTime.now()).toIso8601String();
  }

  /// مرتجعات مستنية فاتورتها — مفتاحها معرّف المرتجع على السيرفر.
  Map<String, Map<String, dynamic>> _pending = <String, Map<String, dynamic>>{};

  static const String _pendingKey = 'pending_returns_v133';

  Future<Map<String, Map<String, dynamic>>> _loadPending(Database db) async {
    final out = <String, Map<String, dynamic>>{};
    try {
      final rows = await db.query('app_meta',
          columns: ['value'], where: 'key = ?', whereArgs: [_pendingKey], limit: 1);
      if (rows.isEmpty) return out;
      final raw = (rows.first['value'] ?? '').toString().trim();
      if (raw.isEmpty) return out;
      final decoded = jsonDecode(raw);
      if (decoded is! List) return out;
      for (final item in decoded) {
        if (item is! Map) continue;
        final map = Map<String, dynamic>.from(item);
        final id = (map['id'] ?? '').toString();
        if (id.isNotEmpty) out[id] = map;
      }
    } catch (_) {
      // فشل قراءة المعلّق مش بيمنع السحب.
    }
    return out;
  }

  Future<void> _savePending(Database db) async {
    try {
      if (_pending.isEmpty) {
        await db.delete('app_meta', where: 'key = ?', whereArgs: [_pendingKey]);
        return;
      }
      await db.insert(
        'app_meta',
        {
          'key': _pendingKey,
          'value': jsonEncode(_pending.values.toList()),
          'updated_at': DateTime.now().toIso8601String(),
        },
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    } catch (_) {
      // مش حرج: المحاولة الجاية هتاخده من السيرفر لو لسه موجود.
    }
  }

  /// إعادة محاولة المرتجعات المعلّقة بعد ما الفواتير كلها اتسحبت.
  Future<int> _retryPending(Database db) async {
    if (_pending.isEmpty) return 0;
    var done = 0;
    final still = <String, Map<String, dynamic>>{};
    await db.transaction((txn) async {
      final maps = await _Maps.load(txn);
      for (final entry in _pending.entries) {
        if (await _upsertReturn(txn, entry.value, maps)) {
          done++;
        } else {
          still[entry.key] = entry.value;
        }
      }
    });
    _pending = still;
    return done;
  }

  static String _status(Object? v) {
    final text = (v ?? '').toString().trim();
    return text.isEmpty ? 'completed' : text;
  }

  static String _method({
    required double cash,
    required double card,
    required double wallet,
    required double credit,
  }) {
    if (card >= cash && card >= wallet && card >= credit && card > 0) return 'card';
    if (wallet >= cash && wallet >= card && wallet >= credit && wallet > 0) return 'wallet';
    if (credit > cash && credit >= card && credit >= wallet) return 'credit';
    return 'cash';
  }
}

/// خرائط معرّفات السيرفر → المعرّف المحلي (الأصناف/التشغيلات/العملاء).
class _Maps {
  const _Maps({required this.products, required this.batches, required this.customers});

  final Map<int, int> products;
  final Map<int, int> batches;
  final Map<int, int> customers;

  int? product(int? serverId) => serverId == null ? null : products[serverId];
  int? batch(int? serverId) => serverId == null ? null : batches[serverId];
  int? customer(int? serverId) => serverId == null ? null : customers[serverId];

  static Future<_Maps> load(DatabaseExecutor db) async {
    Future<Map<int, int>> read(String table) async {
      try {
        final rows = await db.query(table, columns: ['id', 'server_id']);
        final out = <int, int>{};
        for (final row in rows) {
          final local = (row['id'] as num?)?.toInt();
          final server = (row['server_id'] as num?)?.toInt();
          if (local != null && server != null && server > 0) out[server] = local;
        }
        return out;
      } catch (_) {
        return const {};
      }
    }

    return _Maps(
      products: await read('products'),
      batches: await read('batches'),
      customers: await read('customers'),
    );
  }
}
