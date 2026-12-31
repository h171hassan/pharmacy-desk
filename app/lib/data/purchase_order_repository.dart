import 'dart:async';
import 'dart:convert';

import 'package:sqflite/sqflite.dart';

import 'api_client.dart';
import 'auto_sync.dart';
import 'local_db.dart';
import 'server_identity.dart';
import 'sync_engine.dart';
import '../app/i18n.dart';

double _num(Object? v) {
  if (v == null || v == '') return 0;
  if (v is num) return v.toDouble();
  return double.tryParse(v.toString().trim()) ?? 0;
}

String _str(Object? v) => v == null ? '' : v.toString();

/// سطر في أمر شراء.
class PurchaseOrderLine {
  const PurchaseOrderLine({
    required this.productId,
    required this.productName,
    required this.qtyBoxes,
    this.bonusBoxes = 0,
    this.costBox = 0,
    this.batchNo = '',
    this.expiryDate = '',
  });

  /// معرّف الصنف على السيرفر.
  final int productId;
  final String productName;
  final double qtyBoxes;
  final double bonusBoxes;
  final double costBox;
  final String batchNo;
  final String expiryDate;

  double get total => qtyBoxes * costBox;
}

/// أمر شراء محلي أو متزامن.
class PurchaseOrderRow {
  const PurchaseOrderRow({
    required this.id,
    required this.supplierId,
    required this.supplierName,
    required this.status,
    required this.total,
    required this.createdAt,
    this.serverId,
    this.code = '',
    this.pending = false,
    this.note = '',
  });

  final int id;
  final int? serverId;
  final String code;
  final int supplierId;
  final String supplierName;
  final String status;
  final double total;
  final String createdAt;
  final bool pending;
  final String note;
}

/// أوامر الشراء: بتتسجل محليًا الأول وبتتزامن في الطابور.
class PurchaseOrderRepository {
  PurchaseOrderRepository({this.api, this.db});

  ApiClient? api;
  Database? db;

  Future<ApiClient> _client() async {
    final client = api ?? await ApiClient.fromSettings();
    api = client;
    return client;
  }

  Future<Database?> _database() async => db ?? await LocalDb.instance();

  /// (بند ٢ v1.2.6) كاش أوامر الشراء القديم بيتفضّى مرة واحدة بعد الترقية:
  /// الصفوف اللي جاية من سيرفر تاني أو المتكررة من نسخة قديمة كانت بتفضل
  /// ظاهرة (٣ صفوف مقابل صف واحد على السيرفر). الصفوف المعلّقة (لسه ما
  /// اتزامنتش) مابنلمسهاش.
  Future<void> _resetCacheOnce(Database db) async {
    try {
      final done = await db.query('app_meta', where: "key = 'po_cache_reset_v126'", limit: 1);
      if (done.isNotEmpty) return;
      await db.delete('purchase_orders', where: "COALESCE(sync_status,'') <> 'pending'");
      await db.insert(
        'app_meta',
        {
          'key': 'po_cache_reset_v126',
          'value': '1',
          'updated_at': DateTime.now().toIso8601String(),
        },
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    } catch (_) {
      // قاعدة قديمة من غير app_meta — بنكمّل عادي.
    }
  }

  /// قائمة الأوامر: من السيرفر لو الشبكة موجودة، وإلا من الكاش المحلي.
  Future<List<PurchaseOrderRow>> list({bool refresh = true}) async {
    final db0 = await _database();
    if (db0 != null) await _resetCacheOnce(db0);
    if (refresh) {
      try {
        final client = await _client();
        // (بند ١ v1.3.0) سيرفر جديد = كاش قديم بيتشال قبل السحب، وإلا أمر
        // شراء من سيرفر تاني بيفضل ظاهر لحد ما يتعمل أمر جديد.
        if (db0 != null) await ServerIdentity.ensure(db0, client);
        final res = await client.raw('GET', '/api/purchase-orders');
        final rows = ((res['rows'] as List?) ?? const []).whereType<Map>().toList();
        await _cacheOrders(rows);
      } catch (_) {
        // أوفلاين: بنكمل بالكاش.
      }
    }
    final database = await _database();
    if (database == null) return const [];
    final rows = await database.query('purchase_orders', orderBy: 'created_at DESC', limit: 100);
    return rows.map(_rowOf).toList();
  }

  PurchaseOrderRow _rowOf(Map<String, Object?> r) => PurchaseOrderRow(
        id: (r['id'] as num).toInt(),
        serverId: (r['server_id'] as num?)?.toInt(),
        code: _str(r['code']),
        supplierId: (r['supplier_id'] as num?)?.toInt() ?? 0,
        supplierName: _str(r['supplier_name']),
        status: _str(r['status']).isEmpty ? 'ordered' : _str(r['status']),
        total: _num(r['total']),
        createdAt: _str(r['created_at']),
        pending: _str(r['sync_status']) == 'pending',
        note: _str(r['note']),
      );

  Future<void> _cacheOrders(List<Map> rows) async {
    final database = await _database();
    if (database == null) return;
    final seen = <int>{};
    await database.transaction((txn) async {
      for (final raw in rows) {
        final json = Map<String, dynamic>.from(raw);
        final serverId = _num(json['id']).toInt();
        if (serverId == 0) continue;
        seen.add(serverId);
        var existing = await txn.query('purchase_orders',
            where: 'server_id = ?', whereArgs: [serverId], limit: 1);
        // (بند ٤ v1.2.5) الأمر اللي اتعمل على الجهاز لسه `server_id` بتاعه
        // null؛ أول ما ينزل من السيرفر كنا بنعمله صف جديد فبيظهر مرتين بنفس
        // الكود. بنربطه بالصف المحلي عن طريق الكود بدل ما نكرره.
        final code = _str(json['code']);
        if (existing.isEmpty && code.isNotEmpty) {
          final byCode = await txn.query('purchase_orders',
              where: 'code = ? AND (server_id IS NULL OR server_id = 0)', whereArgs: [code], limit: 1);
          if (byCode.isNotEmpty) existing = byCode;
        }
        // (بند ٢ v1.2.8) السحب ممكن يسبق رفع الأمر من الطابور: الصف المحلي
        // ساعتها من غير server_id ومن غير كود، فمابيتطابقش — والمطابقة
        // بالـclient_uuid بتمنع الصف التاني.
        final uuid = _str(json['client_uuid']);
        if (existing.isEmpty && uuid.isNotEmpty) {
          final byUuid = await txn.query('purchase_orders',
              where: 'client_uuid = ?', whereArgs: [uuid], limit: 1);
          if (byUuid.isNotEmpty) existing = byUuid;
        }
        final values = <String, Object?>{
          'server_id': serverId,
          'code': _str(json['code']),
          'supplier_id': _num(json['supplier_id']).toInt(),
          'supplier_name': _str(json['supplier_name']),
          'status': _str(json['status']).isEmpty ? 'ordered' : _str(json['status']),
          'total': _num(json['total']),
          'created_at': _str(json['created_at']),
          'sync_status': 'synced',
        };
        if (existing.isEmpty) {
          await txn.insert('purchase_orders', values);
        } else if (_str(existing.first['sync_status']) != 'pending' ||
            existing.first['server_id'] == null) {
          // الصف المحلي اللي لسه معلّق بيتاخد منه server_id عشان مايتكررش.
          await txn.update('purchase_orders', values, where: 'id = ?', whereArgs: [existing.first['id']]);
        }
      }
      // (بند ٤ v1.2.5) صفوف الكاش اللي جاية من سيرفر تاني ومش موجودة في رد
      // السيرفر الحالي بتتشال، عشان القايمة تطابق السيرفر صفًا صفًا. الصفوف
      // المعلّقة (لسه ما اتزامنتش) مابنلمسهاش.
      // (بند ١ v1.3.0) المسح بيتنفذ حتى لو رد السيرفر فاضي: سيرفر جديد بيرجّع
      // `[]` وكان `seen.isNotEmpty` بيمنع المسح — فالأمر اليتيم بيفضل ظاهر.
      {
        final cached = await txn.query('purchase_orders',
            columns: ['id', 'server_id'], where: "COALESCE(sync_status,'') <> 'pending'");
        for (final row in cached) {
          final sid = (row['server_id'] as num?)?.toInt() ?? 0;
          if (sid == 0) {
            // (بند ٢ v1.2.8) صف من غير server_id ومش معلّق = بقايا كاش من
            // سيرفر قديم (زي أمر v1.2.6 اللي كان بيفضل ظاهر على سيرفر جديد).
            await txn.delete('purchase_orders', where: 'id = ?', whereArgs: [row['id']]);
            continue;
          }
          if (!seen.contains(sid)) {
            await txn.delete('purchase_orders', where: 'id = ?', whereArgs: [row['id']]);
          }
        }
      }
    });
  }

  /// (بند ٣/٥ v1.3.2) استلام أمر شراء من التطبيق.
  ///
  /// المخزون والمستحق بيتحسبوا على السيرفر (نفس مسار الويندوز بالظبط)، وبعد
  /// النجاح بنحدّث حالة الأمر في الكاش ونسحب الكتالوج عشان الكميات تبان
  /// فورًا. الأمر اللي لسه ما اتزامنش مينفعش يتستلم — بنقول للمستخدم يستنى.
  Future<void> receive(PurchaseOrderRow order) async {
    final serverId = order.serverId ?? 0;
    if (serverId == 0) {
      throw StateError(tr('الأمر لسه ما اتزامنش مع السيرفر — استنى المزامنة وجرّب تاني.'));
    }
    final client = await _client();
    await client.raw('POST', '/api/purchase-orders/$serverId/receive');
    final database = await _database();
    if (database != null) {
      await database.update('purchase_orders', {'status': 'received'},
          where: 'id = ?', whereArgs: [order.id]);
    }
    // الاستلام بيغيّر المخزون واللوحة على السيرفر — نسحب الكتالوج فورًا.
    unawaited(AutoSync.instance.pullSoon(gap: Duration.zero));
  }

  /// سطور أمر شراء من الكاش المحلي.
  /// بنود أمر شراء من السيرفر (الجهاز مابيسحبش البنود، فالتفاصيل كانت
  /// بتعرض الإجمالي بس). بترجّع فاضية لو مفيش سيرفر/صلاحية.
  Future<List<PurchaseOrderLine>> serverLines(int serverId) async {
    try {
      final api = this.api ?? await ApiClient.fromSettings();
      final res = await api.raw('GET', '/api/purchase-orders/$serverId');
      final items = (res['items'] as List?) ?? const [];
      return items.whereType<Map>().map((raw) {
        final json = Map<String, dynamic>.from(raw);
        return PurchaseOrderLine(
          productId: _num(json['product_id']).toInt(),
          productName: _str(json['product_name']),
          qtyBoxes: _num(json['qty_boxes']),
          bonusBoxes: _num(json['bonus_boxes']),
          costBox: _num(json['cost_box']),
          batchNo: _str(json['batch_no']),
          expiryDate: _str(json['expiry_date']),
        );
      }).toList();
    } catch (_) {
      return const [];
    }
  }

  Future<List<PurchaseOrderLine>> lines(int orderId) async {
    final database = await _database();
    if (database == null) return const [];
    final rows = await database.query('purchase_order_items', where: 'order_id = ?', whereArgs: [orderId]);
    return rows
        .map((r) => PurchaseOrderLine(
              productId: (r['product_id'] as num?)?.toInt() ?? 0,
              productName: _str(r['product_name']),
              qtyBoxes: _num(r['qty_boxes']),
              bonusBoxes: _num(r['bonus_boxes']),
              costBox: _num(r['cost_box']),
              batchNo: _str(r['batch_no']),
              expiryDate: _str(r['expiry_date']),
            ))
        .toList();
  }

  static int _salt = 0;

  /// جزء عشوائي بسيط للمعرّف — كفاية لتمييز أمرين في نفس الميلي ثانية.
  static String _uuidSalt() {
    _salt = (_salt + 1) % 100000;
    return '${DateTime.now().millisecond}${_salt.toString().padLeft(5, '0')}';
  }

  /// إنشاء أمر شراء: بيتسجل محليًا فورًا وبيتبعت في الطابور.
  Future<int> create({
    required int supplierId,
    required String supplierName,
    required List<PurchaseOrderLine> items,
    String note = '',
  }) async {
    final database = await _database();
    // (بند ٤ v1.2.7) معرّف فريد للأمر: إعادة إرسال نفس الطلب (شبكة قطعت)
    // مالهاش تنشئ أمر تاني على السيرفر — بيرجّع نفس الأمر.
    final clientUuid =
        'po-${DateTime.now().microsecondsSinceEpoch}-${_uuidSalt()}';
    final payload = {
      'client_uuid': clientUuid,
      'supplier_id': supplierId,
      if (note.trim().isNotEmpty) 'note': note.trim(),
      'items': [
        for (final i in items)
          {
            'product_id': i.productId,
            'qty_boxes': i.qtyBoxes,
            'bonus_boxes': i.bonusBoxes,
            'cost_box': i.costBox,
            if (i.batchNo.trim().isNotEmpty) 'batch_no': i.batchNo.trim(),
            if (i.expiryDate.trim().isNotEmpty) 'expiry_date': i.expiryDate.trim(),
          }
      ],
    };
    // تقريب كل سطر لقرشين قبل الجمع — جمع double خام بيطلّع فروق قرش.
    final total = items.fold<double>(0, (sum, i) => sum + ((i.total * 100).roundToDouble() / 100));
    if (database == null) {
      final client = await _client();
      await client.raw('POST', '/api/purchase-orders', body: payload);
      return 0;
    }
    final orderId = await database.transaction((txn) async {
      final id = await txn.insert('purchase_orders', {
        'supplier_id': supplierId,
        'supplier_name': supplierName,
        'status': 'ordered',
        'total': total,
        'note': note.trim(),
        'created_at': DateTime.now().toIso8601String(),
        'sync_status': 'pending',
        // (بند ٢ v1.2.8) بنخزنه عشان السحب يعرف يطابق صف السيرفر بالصف
        // المحلي حتى لو السحب حصل قبل ما الطابور يرفع الأمر (كان بيطلع صفين).
        'client_uuid': clientUuid,
      });
      for (final item in items) {
        await txn.insert('purchase_order_items', {
          'order_id': id,
          'product_id': item.productId,
          'product_name': item.productName,
          'qty_boxes': item.qtyBoxes,
          'bonus_boxes': item.bonusBoxes,
          'cost_box': item.costBox,
          'batch_no': item.batchNo,
          'expiry_date': item.expiryDate,
        });
      }
      await txn.insert('outbox', {
        'entity': 'purchase_order',
        'op': 'create',
        'local_id': id,
        'payload': jsonEncode(payload),
        'status': 'pending',
        'attempts': 0,
        'created_at': DateTime.now().toIso8601String(),
      });
      return id;
    });
    // (بند ٨ v1.2.8) أول رسم للقايمة كان بيعرض «مستني المزامنة» لحد الدورة
    // الجاية (٣٠ ثانية). بنرفع الأمر على طول لو الشبكة موجودة، والطابور بيفضل
    // زي ما هو لو مفيش شبكة.
    try {
      final api = await _client();
      await SyncEngine(api: api, db: database).push();
    } catch (_) {
      // أوفلاين — المزامنة الدورية هترفعه.
    }
    AutoSync.instance.kick();
    return orderId;
  }
}
