// (بند ١ v1.2.6) السيرفر بيرجّع بعض الأرقام كنصوص («12» مش 12). الكود كان
// بيعمل `as num?` فيرمي `type 'String' is not a subtype of type 'num?'`،
// والصف مايتحفظش — فالتشغيلات المحلية تفضل ناقصة عن السيرفر (٩ مقابل ١٠٧)
// والبيع يخصم من تشغيلة مش ظاهرة.
//
// الاختبارين دول بيقفلوا الباب ده نهائيًا:
//  ١) صف بأرقام نصية بيتحفظ عادي بنفس القيم.
//  ٢) صف بيفشل فعلاً بيظهر في `batchFailed` وبسببه — مش بيختفي بصمت.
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

MockClient _server({required List<dynamic> batches}) => MockClient((req) async {
      final path = req.url.path;
      Map<String, dynamic> body;
      if (path == '/api/bootstrap') {
        body = {
          'ok': true,
          'tenant': {'slug': 'tt03'},
          'products': [
            {'id': 5, 'name': 'صنف بأرقام نصية', 'price_strip': '12.5', 'active': 1},
          ],
        };
      } else if (path == '/api/products') {
        body = {
          'ok': true,
          'rows': [
            {'id': 5, 'name': 'صنف بأرقام نصية', 'price_strip': '12.5', 'active': 1},
          ],
          'server_time': '2026-12-26T08:00:00Z',
        };
      } else if (path == '/api/batches') {
        body = {'ok': true, 'rows': batches, 'server_time': '2026-12-26T08:00:00Z'};
      } else {
        body = {'ok': true, 'rows': <dynamic>[], 'server_time': '2026-12-26T08:00:00Z'};
      }
      return http.Response(jsonEncode(body), 200,
          headers: {'content-type': 'application/json; charset=utf-8'});
    });

void main() {
  sqfliteFfiInit();
  late Database db;

  setUp(() async {
    db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await LocalDb.createSchema(db);
  });
  tearDown(() async => db.close());

  test('تشغيلة بأرقام نصية من السيرفر بتتحفظ بنفس القيم', () async {
    final client = _client(_server(batches: [
      {
        'id': '101',
        'product_id': '5',
        'batch_no': 'B-101',
        'expiry_date': '2027-05-01',
        'qty_strips': '12',
        'cost_strip': '12.5',
        'bonus_qty': '0',
        'branch_id': '1',
        'supplier_id': '3',
      },
      // وصف عادي بأرقام حقيقية جنبه — الاتنين لازم يتحفظوا.
      {
        'id': 102,
        'product_id': 5,
        'batch_no': 'B-102',
        'expiry_date': '2027-09-01',
        'qty_strips': 120,
        'cost_strip': 11.75,
        'bonus_qty': 0,
        'branch_id': 1,
        'supplier_id': 3,
      },
    ]));
    final sync = CatalogSync(api: client, db: db);
    final report = await sync.pullAll();

    expect(report.error, isNull);
    expect(report.batchFailed, 0, reason: 'مفيش صف فشل: ${report.batchError}');
    expect(report.batches, 2);

    final rows = await db.query('batches', orderBy: 'server_id');
    expect(rows.length, 2, reason: 'الصف النصي مايتشالش');

    final first = rows.first;
    expect(first['server_id'], 101);
    expect(first['qty_strips'], 12);
    expect(first['cost_strip'], 12.5);
    expect(first['branch_id'], 1);
    expect(first['supplier_id'], 3);
    expect(first['batch_no'], 'B-101');

    // الإجمالي اللي الواجهة بتقراه = 132 مش 120.
    final total = rows.fold<double>(
        0, (sum, r) => sum + ((r['qty_strips'] as num?)?.toDouble() ?? 0));
    expect(total, 132);
  });

  test('صف تشغيلة بيفشل في الحفظ بيظهر في batchFailed وبسببه', () async {
    // بنكسر جدول التشغيلات عمدًا عشان الحفظ يفشل — المهم إن الفشل مايختفيش.
    await db.execute('DROP TABLE batches');
    final sync = CatalogSync(
        api: _client(_server(batches: [
          {
            'id': 201,
            'product_id': 5,
            'batch_no': 'B-201',
            'expiry_date': '2027-05-01',
            'qty_strips': 9,
            'cost_strip': 10,
          },
        ])),
        db: db);
    final report = await sync.pullAll();

    expect(report.batchFailed, 1, reason: 'الفشل لازم يتحسب مش يتجاهل');
    expect(report.batchError.trim(), isNotEmpty, reason: 'ومعاه السبب');
    expect(report.batches, 0);
  });
}
