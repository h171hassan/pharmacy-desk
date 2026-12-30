import 'package:sqflite/sqflite.dart';

import 'api_client.dart';

/// (بند ١/٢/٥ v1.3.0) هوية السيرفر على الجهاز.
///
/// المشكلة اللي بيحلها: الجهاز كان بيخزّن كاش (أوامر شراء، تشغيلات، فواتير،
/// مؤشر سحب تفاضلي) من غير ما يعرف إنه بيتكلم مع سيرفر تاني. لما يتوصل بسيرفر
/// جديد، الكاش القديم كان بيفضل ظاهر: أمر شراء يتيم من سيرفر قديم، مخزون
/// 119 مقابل 107، وأكواد إيصالات متأخرة، ومؤشر سحب يخلي الفواتير ما تنزلش.
///
/// الحل: السيرفر بيرجّع معرّف ثابت (`instance` في `/health`). الجهاز بيخزنه،
/// وأول ما يتغير بيمسح كل اللي جاي من السيرفر القديم — ويسيب الصفوف المحلية
/// اللي لسه ما اتزامنتش (الطابور) زي ما هي.
class ServerIdentity {
  ServerIdentity._();

  static const String metaKey = 'server_instance';
  static const String _bootPurgeKey = 'server_instance_boot_purge_v130';

  /// بيتأكد إن الكاش بيخص السيرفر الحالي. بيرجّع `true` لو حصل مسح.
  ///
  /// مابيرميش استثناء: لو الشبكة قطعت أو السيرفر قديم (مفيش `instance`)
  /// بيرجّع `false` من غير ما يلمس أي حاجة.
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
      // أول تشغيل بعد الترقية لـ1.3.0: مفيش هوية محفوظة، وممكن الكاش يكون من
      // سيرفر تاني. بنمسح مرة واحدة بس (علامة في app_meta) عشان ما نمسحش
      // كاش سليم مع كل تشغيل.
      final done = await db.query('app_meta', where: 'key = ?', whereArgs: [_bootPurgeKey], limit: 1);
      if (done.isNotEmpty) {
        await _save(db, instance);
        return false;
      }
      await _purge(db);
      await _save(db, instance);
      await _markBootPurge(db);
      return true;
    }

    await _purge(db);
    await _save(db, instance);
    return true;
  }

  /// مسح كل ما جاء من السيرفر القديم. الصفوف المعلّقة (لسه في الطابور) بتفضل.
  static Future<void> _purge(Database db) async {
    await db.transaction((txn) async {
      // أوامر الشراء: الكاش المسحوب بس (المعلّق مالوش server_id أصلاً).
      await txn.delete('purchase_order_items',
          where: 'order_id IN (SELECT id FROM purchase_orders WHERE server_id IS NOT NULL)');
      await txn.delete('purchase_orders', where: 'server_id IS NOT NULL');

      // التشغيلات المسحوبة من السيرفر (مرآة المخزون).
      await txn.delete('batches', where: 'server_id IS NOT NULL');

      // الفواتير والمرتجعات الجاية من السيرفر — المحلي لسه معلّق مالوش server_id.
      await txn.delete('sale_items',
          where: 'sale_id IN (SELECT id FROM sales WHERE server_id IS NOT NULL)');
      await txn.delete('sales', where: 'server_id IS NOT NULL');
      await txn.delete('return_items',
          where: 'return_id IN (SELECT id FROM returns WHERE server_id IS NOT NULL)');
      await txn.delete('returns', where: 'server_id IS NOT NULL');

      // مؤشرات السحب: من غير مسحها السحب التفاضلي بيكمّل من نقطة السيرفر
      // القديم، فالفواتير الجديدة ما بتنزلش خالص.
      await txn.delete('app_meta', where: "key LIKE 'sync_since_%' OR key LIKE 'sync_supported_%'");

      // عدّادات الأكواد المحلية: بعد التغيير بتبدأ من أرقام السيرفر الجديد
      // (السحب بيرفعها لأعلى رقم موجود).
      await txn.delete('app_meta', where: "key LIKE '%_seq_%'");
    });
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
