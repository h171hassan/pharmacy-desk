import 'package:sqflite/sqflite.dart';

import 'api_client.dart';
import 'pharmacy_code.dart';

/// (بند ١/٢/٣ v1.3.1) هوية السيرفر على الجهاز.
///
/// المشكلة: الجهاز بيخزّن كاش (أصناف، تشغيلات، أوامر شراء، فواتير، إعدادات،
/// كود الصيدلية، مؤشر سحب تفاضلي) من غير ما يعرف إنه بقى بيتكلم مع سيرفر
/// تاني. لما يتوصل بسيرفر جديد، الكاش القديم بيفضل ظاهر: مخزون 117/147 مقابل
/// 107، منتجات «متوفرة» على سيرفر فاضي، فواتير ما بتنزلش، وإيصالات بكود
/// صيدلية قديم (WR28).
///
/// الحل: السيرفر بيرجّع معرّف ثابت (`instance` في `/health`). الجهاز بيخزنه،
/// وأول ما يتغير بيمسح كل اللي جاي من السيرفر القديم — ويسيب الصفوف المحلية
/// اللي لسه ما اتزامنتش — وبعدها بيسحب إعدادات السيرفر الجديد (وكوده) فورًا.
class ServerIdentity {
  ServerIdentity._();

  static const String metaKey = 'server_instance';
  static const String _bootPurgeKey = 'server_instance_boot_purge_v131';

  /// جداول كاش السيرفر اللي بتتمسح — كل واحد لوحده عشان جدول ناقص في قاعدة
  /// قديمة ما يلغيش المسح كله (ده اللي كان بيخلي المسح «متأخر/جزئي»).
  static const List<String> _serverTables = [
    'expenses',
    'purchase_order_items',
    'purchase_orders',
    'sale_items',
    'sales',
    'return_items',
    'returns',
    'batches',
    'products',
  ];

  /// بيتأكد إن الكاش بيخص السيرفر الحالي. بيرجّع `true` لو حصل مسح.
  static Future<bool> ensure(Database db, ApiClient api) async {
    String instance;
    try {
      final res = await api.raw('GET', '/health');
      instance = (res['instance'] ?? '').toString().trim();
    } catch (_) {
      return false;
    }
    if (instance.isEmpty) return false;

    final rows = await db.query('app_meta', where: 'key = ?', whereArgs: [metaKey], limit: 1);
    final saved = rows.isEmpty ? '' : (rows.first['value'] ?? '').toString().trim();

    if (saved == instance) return false;

    if (saved.isEmpty) {
      // أول تشغيل بعد الترقية: مفيش هوية محفوظة، وممكن الكاش يكون من سيرفر
      // تاني. مسح مرة واحدة بس (علامة في app_meta).
      final done = await db.query('app_meta', where: 'key = ?', whereArgs: [_bootPurgeKey], limit: 1);
      if (done.isNotEmpty) {
        await _save(db, instance);
        return false;
      }
      await _purge(db);
      await _save(db, instance);
      await _markBootPurge(db);
      await _pullServerContext(api);
      return true;
    }

    await _purge(db);
    await _save(db, instance);
    await _pullServerContext(api);
    return true;
  }

  /// مسح كل ما جاء من السيرفر القديم. الصفوف المعلّقة (لسه في الطابور) بتفضل.
  static Future<void> _purge(Database db) async {
    // ١) الصفوف المسحوبة من السيرفر.
    await _try(db, 'delete purchase_order_items', () => db.delete('purchase_order_items',
        where: 'order_id IN (SELECT id FROM purchase_orders WHERE server_id IS NOT NULL)'));
    await _try(db, 'delete purchase_orders',
        () => db.delete('purchase_orders', where: 'server_id IS NOT NULL'));
    await _try(db, 'delete sale_items',
        () => db.delete('sale_items', where: 'sale_id IN (SELECT id FROM sales WHERE server_id IS NOT NULL)'));
    await _try(db, 'delete sales', () => db.delete('sales', where: 'server_id IS NOT NULL'));
    await _try(db, 'delete return_items',
        () => db.delete('return_items', where: 'return_id IN (SELECT id FROM returns WHERE server_id IS NOT NULL)'));
    await _try(db, 'delete returns', () => db.delete('returns', where: 'server_id IS NOT NULL'));
    await _try(db, 'delete batches', () => db.delete('batches', where: 'server_id IS NOT NULL'));

    // (بند ١ v1.3.4) المصروفات: كانت بتفضل من السيرفر القديم — قايمة مليانة
    // وإجمالي «مصروفات النهاردة» غلط على سيرفر جديد فاضي. المصروف ملك السيرفر
    // اللي اتسجل عليه، فبيتمسح كله مع طابوره المعلّق.
    await _try(db, 'delete expenses', () => db.delete('expenses'));
    await _try(db, 'delete pending expense outbox',
        () => db.delete('outbox', where: "entity = 'expense' AND status = 'pending'"));

    // ٢) الأصناف: اللي جاية من السيرفر ومش عليها تعديل معلّق في الطابور.
    // الصنف المحلي اللي لسه ما اترفعش (server_id NULL) بيتسيب.
    await _try(db, 'delete products', () => db.rawDelete('''
          DELETE FROM products
          WHERE server_id IS NOT NULL
            AND id NOT IN (SELECT local_id FROM outbox WHERE entity = 'product' AND status = 'pending')
        '''));

    // ٣) مؤشرات السحب: من غيرها السحب التفاضلي بيكمّل من نقطة السيرفر القديم
    // فالفواتير والأصناف الجديدة ما بتنزلش خالص.
    await _try(db, 'clear sync cursors',
        () => db.delete('app_meta', where: "key LIKE 'sync_since_%' OR key LIKE 'sync_supported_%' OR key LIKE 'sync_cursor%'"));
    // ٤) عدّادات الأكواد وإعدادات الصيدلية وكودها — بتتسحب من السيرفر الجديد
    // بعد المسح فورًا (وإلا الإيصالات تفضل بكود الصيدلية القديم).
    await _try(db, 'clear code counters',
        () => db.delete('app_meta', where: "key LIKE '%_seq_%'"));
    await _try(db, 'clear pharmacy code', () => db.delete('app_meta',
        where: "key IN ('pharmacy_code','barcode_prefix','settings_cache')"));
  }

  /// بعد المسح: إعدادات السيرفر الجديد وكود الصيدلية بيتسحبوا فورًا، عشان أول
  /// إيصال بعد التبديل يطلع بكود السيرفر الحالي مش القديم.
  static Future<void> _pullServerContext(ApiClient api) async {
    try {
      PharmacyCode.reset();
      // كود الصيدلية وبادئة الباركود في `/api/context` (ونفس الحقول موجودة في
      // `/api/settings` كاحتياطي).
      Map<String, dynamic> res = const {};
      try {
        res = await api.raw('GET', '/api/context');
      } catch (_) {}
      if (res.isEmpty) {
        try {
          res = await api.raw('GET', '/api/settings');
        } catch (_) {}
      }
      if (res.isNotEmpty) await PharmacyCode.saveContext(res);
    } catch (_) {
      // أوفلاين أو صلاحية: الكود هيتسحب مع أول دخول/مزامنة ناجحة.
    }
  }

  static Future<void> _try(Database db, String what, Future<Object?> Function() run) async {
    try {
      await run();
    } catch (_) {
      // جدول ناقص في قاعدة قديمة — بنكمّل الباقي بدل ما نلغي المسح كله.
    }
  }

  static Future<void> _save(Database db, String instance) async {
    await db.insert(
      'app_meta',
      {'key': metaKey, 'value': instance, 'updated_at': DateTime.now().toIso8601String()},
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  static Future<void> _markBootPurge(Database db) async {
    await db.insert(
      'app_meta',
      {'key': _bootPurgeKey, 'value': '1', 'updated_at': DateTime.now().toIso8601String()},
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }
}
