import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pharmacy_native/data/api_client.dart';
import 'package:pharmacy_native/data/invoice_sync.dart';
import 'package:pharmacy_native/data/local_db.dart';
import 'package:pharmacy_native/data/return_repository.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' hide Batch;

/// سيرفر وهمي: بيرجّع صفحات سحب الفواتير بالترتيب اللي بنحدده.
class _FakePull {
  _FakePull(this.pages);

  final List<Map<String, dynamic>> pages;
  final List<String> queries = [];

  MockClient get client => MockClient((req) async {
        if (req.url.path == '/api/local/pull/invoices') {
          queries.add(req.url.query);
          final since = req.url.queryParameters['since'] ?? '';
          final index = since.isEmpty ? 0 : int.tryParse(since.split('|').last) ?? 0;
          final page = index < pages.length ? pages[index] : <String, dynamic>{'ok': true};
          return http.Response(jsonEncode(page), 200,
              headers: {'content-type': 'application/json; charset=utf-8'});
        }
        return http.Response(jsonEncode({'ok': true}), 200,
            headers: {'content-type': 'application/json; charset=utf-8'});
      });
}

ApiClient _client(MockClient mock) => ApiClient(
      baseUrl: 'https://example.test',
      deviceId: 'device-b',
      tenantSlug: 'main',
      httpClient: mock,
    )..sessionCookie = 'x';

Map<String, dynamic> _line(int id, {double qty = 2, int productId = 7, int batchId = 9}) => {
      'id': id,
      'sale_id': 1,
      'product_id': productId,
      'batch_id': batchId,
      'qty_strips': qty,
      'unit_price': 10,
      'discount_amount': 0,
      'unit': 'strip',
      'unit_units': 2,
      'qty_units': 2,
      'unit_factor': 1,
      'product_name': 'باراسيتامول',
    };

Map<String, dynamic> _salePage({
  String status = 'completed',
  String cursor = '1',
  bool hasMore = false,
  List<Map<String, dynamic>>? items,
  List<Map<String, dynamic>> returns = const [],
  List<int> deletedReturns = const [],
}) =>
    {
      'ok': true,
      'sales': [
        {
          'id': 1,
          'code': 'MAIN-000001',
          'client_uuid': 'dev-a-1',
          'status': status,
          'subtotal': 20,
          'discount': 0,
          'total': 20,
          'paid_cash': 20,
          'paid_card': 0,
          'paid_wallet': 0,
          'paid_credit': 0,
          'customer_id': null,
          'cashier_name': 'حسن',
          'branch_id': 1,
          'created_at': '2026-12-26 11:00:00',
          'items': items ?? [_line(101), _line(102, qty: 1, productId: 8)],
        }
      ],
      'returns': returns,
      'deleted_ids': {'sales': <int>[], 'returns': deletedReturns},
      'next_since': '2026-12-26T11:00:00.000Z|sales|$cursor',
      'has_more': hasMore,
    };

void main() {
  sqfliteFfiInit();
  late Database db;

  setUp(() async {
    db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await LocalDb.createSchema(db);
    // الجهاز ب يعرف الصنف ٧ محليًا برقم ١، والتشغيلة ٩ برقم ٢.
    await db.insert('products', {
      'id': 1,
      'server_id': 7,
      'name': 'باراسيتامول',
      'price_strip': 10,
      'price_box': 100,
      'strips_per_box': 10,
    });
    await db.insert('products', {
      'id': 3,
      'server_id': 8,
      'name': 'أموكسيسيلين',
      'price_strip': 12,
      'price_box': 120,
      'strips_per_box': 10,
    });
    await db.insert('batches', {
      'id': 2,
      'server_id': 9,
      'product_id': 1,
      'batch_no': 'B-9',
      'expiry_date': '2029-01-31',
      'qty_strips': 10,
      'cost_strip': 6,
    });
  });
  tearDown(() async => db.close());

  test('فاتورة من جهاز تاني بتنزل بسطورها من غير ما تلمس المخزون', () async {
    final fake = _FakePull([_salePage()]);
    final report = await InvoiceSync(api: _client(fake.client), db: db).pull();
    expect(report.error, isNull);
    expect(report.sales, 1);

    final sales = await db.query('sales');
    expect(sales.length, 1);
    expect((sales.first['server_id'] as num).toInt(), 1);
    expect(sales.first['invoice_no'], 'MAIN-000001');
    expect(sales.first['status'], 'completed');

    final items = await db.query('sale_items', orderBy: 'id');
    expect(items.length, 2);
    // معرّفات الأصناف اتحوّلت للمعرّف المحلي، وسطر السيرفر محفوظ للمرتجع.
    expect((items.first['product_id'] as num).toInt(), 1);
    expect((items.first['server_id'] as num).toInt(), 101);
    expect((items.first['batch_id'] as num).toInt(), 2);
    expect((items.last['product_id'] as num).toInt(), 3);

    // الأهم: السحب ماخصمش مخزون تاني.
    final batch = await db.query('batches', where: 'id = ?', whereArgs: [2]);
    expect((batch.first['qty_strips'] as num).toDouble(), 10);

    final repo = ReturnRepository(db: db);
    final list = await repo.invoices();
    expect(list.length, 1);
    expect(list.first.canReturn, isTrue);
    expect(await repo.invoicesTotal(), 20);
  });

  test('إعادة نفس الصفحة مابتكررش الفاتورة', () async {
    final fake = _FakePull([_salePage()]);
    await InvoiceSync(api: _client(fake.client), db: db).pull();
    // نفس المؤشر تاني (زي ما بيحصل لو الرد اتكرر).
    await db.delete('app_meta', where: "key LIKE 'sync_since_invoices%'");
    await InvoiceSync(api: _client(fake.client), db: db).pull();
    expect((await db.query('sales')).length, 1);
    expect((await db.query('sale_items')).length, 2);
  });

  test('مرتجع من جهاز تاني بيظهر على الفاتورة', () async {
    final ret = {
      'id': 55,
      'sale_id': 1,
      'sale_code': 'MAIN-000001',
      'total': 10,
      'reason': 'علبة مفتوحة',
      'created_by_name': 'منى',
      'refund_method': 'cash',
      'created_at': '2026-12-26 12:00:00',
      'items': [
        {'id': 77, 'return_id': 55, 'sale_item_id': 101, 'product_id': 7, 'batch_id': 9, 'qty_strips': 1, 'amount': 10}
      ],
    };
    final fake = _FakePull([
      _salePage(),
      {
        'ok': true,
        'sales': <dynamic>[],
        'returns': [ret],
        'deleted_ids': {'sales': <int>[], 'returns': <int>[]},
        'next_since': '2026-12-26T12:00:00.000Z|returns|55',
        'has_more': false,
      },
    ]);
    final api = _client(fake.client);
    final sync = InvoiceSync(api: api, db: db);
    await sync.pull();
    final second = await sync.pull();
    expect(second.returns, 1);

    final rows = await db.query('returns');
    expect(rows.length, 1);
    expect((rows.first['server_id'] as num).toInt(), 55);
    expect((rows.first['sale_id'] as num).toInt(), (await db.query('sales')).first['id']);

    final retItems = await db.query('return_items');
    expect(retItems.length, 1);
    expect((retItems.first['product_id'] as num).toInt(), 1);
    expect((retItems.first['total'] as num).toDouble(), 10);

    final repo = ReturnRepository(db: db);
    final list = await repo.invoices();
    expect(list.first.returnsCount, 1);
    expect(list.first.returnedTotal, 10);
    expect(list.first.hasReturns, isTrue);
  });

  test('إلغاء فاتورة على جهاز تاني بيوصل للجهاز', () async {
    final fake = _FakePull([
      _salePage(),
      _salePage(status: 'cancelled', cursor: '2'),
    ]);
    final sync = InvoiceSync(api: _client(fake.client), db: db);
    await sync.pull();
    await sync.pull();
    final sales = await db.query('sales');
    expect(sales.length, 1);
    expect(sales.first['status'], 'cancelled');
  });

  test('صنف مش موجود على الجهاز: الفاتورة بتنزل والاسم بيفضل ظاهر', () async {
    final fake = _FakePull([
      _salePage(items: [_line(101, productId: 999)]),
    ]);
    await InvoiceSync(api: _client(fake.client), db: db).pull();
    final items = await db.query('sale_items');
    expect(items.length, 1);
    expect((items.first['product_id'] as num).toInt(), 999);
    expect(items.first['product_name'], 'باراسيتامول');
  });
}
