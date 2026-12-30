// (بند ١/٢/٣ v1.3.1) هوية السيرفر: لما السيرفر يتغير، كاش السيرفر القديم
// بيتشال — أصناف وتشغيلات وأوامر شراء وفواتير ومؤشرات سحب وإعدادات وكود
// صيدلية — والصفوف المحلية اللي لسه ما اتزامنتش بتفضل.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pharmacy_native/data/api_client.dart';
import 'package:pharmacy_native/data/local_db.dart';
import 'package:pharmacy_native/data/pharmacy_code.dart';
import 'package:pharmacy_native/data/server_identity.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' hide Batch;

void main() {
  sqfliteFfiInit();
  late Database db;

  setUp(() async {
    PharmacyCode.resetForTests();
    db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await LocalDb.createSchema(db);
  });

  tearDown(() async => db.close());

  ApiClient apiWith(String instance) => ApiClient(
        baseUrl: 'https://example.test',
        deviceId: 'dev',
        tenantSlug: 'test-pharmacy',
        httpClient: MockClient((req) async {
          if (req.url.path.endsWith('/health')) {
            return http.Response(jsonEncode({'ok': true, 'app': 'pharmadesk', 'instance': instance}), 200,
                headers: {'content-type': 'application/json; charset=utf-8'});
          }
          if (req.url.path.endsWith('/api/context')) {
            return http.Response(
                jsonEncode({'ok': true, 'tenant': {'code': 'WR99', 'barcode_prefix': 'WR99'}}), 200,
                headers: {'content-type': 'application/json; charset=utf-8'});
          }
          return http.Response(jsonEncode({'ok': true, 'rows': []}), 200,
              headers: {'content-type': 'application/json; charset=utf-8'});
        }),
      );

  Future<void> seedServerData() async {
    await db.insert('products', {'server_id': 501, 'name': 'صنف قديم', 'barcode': 'X1'});
    await db.insert('products', {'name': 'صنف محلي مستني'});
    await db.insert('batches', {'server_id': 77, 'product_id': 1, 'qty_strips': 40});
    await db.insert('purchase_orders', {'server_id': 900, 'code': 'PO-OLD', 'sync_status': 'synced'});
    await db.insert('purchase_orders', {'code': 'PO-LOCAL', 'sync_status': 'pending'});
    await db.insert('sales', {'server_id': 300, 'invoice_no': 'WR28-000001', 'total': 12});
    final saleId = await db.insert('sales', {'server_id': 301, 'invoice_no': 'WR28-000002', 'total': 5});
    await db.insert('returns', {'server_id': 400, 'sale_id': saleId, 'invoice_no': 'RT-000001'});
    await db.insert('app_meta', {'key': 'sync_since_invoices', 'value': '2026-12-30T10:00:00Z'});
    await db.insert('app_meta', {'key': 'invoice_seq_WR28', 'value': '30'});
    await db.insert('app_meta', {'key': 'pharmacy_code', 'value': 'WR28'});
    await db.insert('app_meta', {'key': 'settings_cache', 'value': '{}'});
    // تعديل محلي معلّق على صنف من السيرفر — لازم يفضل.
    await db.insert('outbox', {
      'entity': 'product',
      'op': 'update',
      'local_id': 1,
      'payload': '{}',
      'status': 'pending',
      'created_at': DateTime.now().toIso8601String(),
    });
  }

  test('أول تشغيل: الهوية بتتسجل والكاش القديم بيتشال مرة واحدة', () async {
    await seedServerData();
    final purged = await ServerIdentity.ensure(db, apiWith('A'));
    expect(purged, isTrue, reason: 'أول تشغيل لازم ينضّف الكاش القديم');

    final products = await db.query('products');
    expect(products.length, 2, reason: 'الصنف المحلي المعلّق بيفضل مع الصنف اللي عليه تعديل');
    final po = await db.query('purchase_orders');
    expect(po.length, 1);
    expect(po.first['sync_status'], 'pending');
    expect((await db.query('sales')).length, 0);
    expect((await db.query('returns')).length, 0);
    expect((await db.query('batches')).length, 0);
    final since = await db.query('app_meta', where: "key = 'sync_since_invoices'");
    expect(since, isEmpty, reason: 'مؤشر السحب لازم يتصفّر عشان الفواتير تنزل');
    final seq = await db.query('app_meta', where: "key = 'invoice_seq_WR28'");
    expect(seq, isEmpty);
    final code = await db.query('app_meta', where: "key = 'pharmacy_code'");
    expect(code.isEmpty || code.first['value'] == 'WR99', isTrue,
        reason: 'كود الصيدلية لازم يبقى كود السيرفر الحالي');
  });

  test('نفس السيرفر تاني: مفيش مسح ولا لمس للبيانات', () async {
    await ServerIdentity.ensure(db, apiWith('A'));
    await db.insert('sales', {'server_id': 301, 'invoice_no': 'WR99-000001', 'total': 5});
    final purged = await ServerIdentity.ensure(db, apiWith('A'));
    expect(purged, isFalse);
    expect((await db.query('sales')).length, 1);
  });

  test('سيرفر تاني (B): الكاش بيتشال تاني والفواتير تبدأ من جديد', () async {
    await ServerIdentity.ensure(db, apiWith('A'));
    await db.insert('sales', {'server_id': 301, 'invoice_no': 'WR99-000001', 'total': 5});
    await db.insert('app_meta', {'key': 'sync_since_invoices', 'value': '2026-12-30T11:00:00Z'});
    final purged = await ServerIdentity.ensure(db, apiWith('B'));
    expect(purged, isTrue);
    expect((await db.query('sales')).length, 0);
    expect(await db.query('app_meta', where: "key = 'sync_since_invoices'"), isEmpty);
  });

  test('السيرفر القديم من غير instance مايمسحش حاجة', () async {
    await db.insert('sales', {'server_id': 302, 'invoice_no': 'WR28-000002', 'total': 7});
    final purged = await ServerIdentity.ensure(db, apiWith(''));
    expect(purged, isFalse);
    expect((await db.query('sales')).length, 1);
  });
}
