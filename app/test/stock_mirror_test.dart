// بند ١٠ من تقرير حسن: «صنف باين ناقص و0 شريط محليًا وهو ١٠٠ على السيرفر».
//
// السيرفر بيعيد المخزون صح (اتأكدنا على سيرفر حقيقي: ٤٧+١٠٠ = ١٤٧ شريط،
// و/dashboard بيرجّع ٢ تشغيلة) — فالفقد في المرآة المحلية. الاختبار ده بيثبت
// إن التشغيلات اللي السيرفر بيرجّعها فعلاً بتوصل لجدول batches المحلي، وإن
// السحب التفاضلي اللي بعده بيضيف التشغيلة الجديدة كمان.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pharmacy_native/data/api_client.dart';
import 'package:pharmacy_native/data/catalog_sync.dart';
import 'package:pharmacy_native/data/local_db.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' hide Batch;

ApiClient _client(MockClient mock) => ApiClient(
      baseUrl: 'https://example.test',
      deviceId: 'test-desk-1',
      tenantSlug: 'tt03',
      httpClient: mock,
    )..sessionCookie = 'x';

/// نفس شكل رد السيرفر الحقيقي (نسخ من /api/products و/api/batches).
final Map<String, dynamic> _product = {
  'id': 1,
  'name': 'أوجمنتين ١ جم',
  'price_box': 300,
  'price_strip': 12,
  'strips_per_box': 30,
  'cost_strip': 8,
  'stock': 147,
  'stock_strips': 147,
  'stock_all_strips': 147,
  'active': 1,
};

Map<String, dynamic> _batch(int id, String no, int qty) => {
      'id': id,
      'product_id': 1,
      'batch_no': no,
      'expiry_date': '2028-06-30',
      'qty_strips': qty,
      'cost_strip': 8,
      'bonus_qty': 0,
      'branch_id': 1,
      'product_name': 'أوجمنتين ١ جم',
    };

void main() {
  sqfliteFfiInit();
  late Database db;

  setUp(() async {
    db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await LocalDb.createSchema(db);
  });
  tearDown(() async => db.close());

  test('التشغيلات اللي السيرفر بيرجّعها بتوصل للمخزون المحلي (٤٧ + ١٠٠ = ١٤٧)',
      () async {
    final batches = <Map<String, dynamic>>[_batch(1, 'B47', 47), _batch(2, 'B100', 100)];
    var serverTime = '2026-12-27T15:00:00Z';
    final client = MockClient((req) async {
      final path = req.url.path;
      Map<String, dynamic> body;
      if (path == '/api/products') {
        body = {'ok': true, 'rows': [_product], 'server_time': serverTime};
      } else if (path == '/api/batches') {
        body = {'ok': true, 'rows': batches, 'server_time': serverTime};
      } else {
        body = {'ok': true, 'rows': const [], 'server_time': serverTime};
      }
      return http.Response(jsonEncode(body), 200,
          headers: {'content-type': 'application/json; charset=utf-8'});
    });

    final sync = CatalogSync(api: _client(client), db: db);
    final first = await sync.pullAll();
    expect(first.error, isNull);
    expect(first.batches, 2, reason: 'التشغيلتين لازم ينزلوا في أول سحب');

    var local = await db.query('batches');
    expect(local.length, 2);
    final qty = local.fold<int>(0, (a, r) => a + (r['qty_strips'] as num).toInt());
    expect(qty, 147, reason: 'المخزون المحلي لازم يساوي اللي على السيرفر');

    // تشغيلة جديدة على السيرفر بعد السحب الأول — لازم تنزل في السحب التفاضلي.
    batches.add(_batch(3, 'B10', 10));
    serverTime = '2026-12-27T16:00:00Z';
    final second = await sync.pullAll();
    expect(second.error, isNull);
    local = await db.query('batches');
    expect(local.length, 3, reason: 'التشغيلة الجديدة لازم تنزل');
    final qty2 = local.fold<int>(0, (a, r) => a + (r['qty_strips'] as num).toInt());
    expect(qty2, 157);
  });
}
