import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pharmacy_native/data/api_client.dart';
import 'package:pharmacy_native/data/local_db.dart';
import 'package:pharmacy_native/data/product_repository.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' hide Batch;

/// (بند ٧ v1.3.2) باركود تفاصيل الصنف.
///
/// القايمة بتعرض الباركود اللي جاي من السيرفر، والتفاصيل كانت بتقرا الصف
/// المحلي بس فتقول «لسه ما اتولّدش». الفالباك كان بيقرا الرد كأنه
/// `{product: {...}}` والسيرفر بيرجّع `{rows: [...]}` — فالباركود يفضل فاضي.
void main() {
  sqfliteFfiInit();
  late Database db;

  setUp(() async {
    db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await LocalDb.createSchema(db);
    await db.insert('products', {
      'id': 1,
      'server_id': 42,
      'name': 'باراسيتامول',
      'price_strip': 10,
      'price_box': 100,
      'barcode': '',
    });
  });

  tearDown(() async => db.close());

  ApiClient clientReturning(Map<String, dynamic> body) => ApiClient(
        baseUrl: 'https://example.test',
        deviceId: 'dev-1',
        tenantSlug: 'main',
        httpClient: MockClient((req) async => http.Response(
              jsonEncode(body),
              200,
              headers: {'content-type': 'application/json; charset=utf-8'},
            )),
      )..sessionCookie = 'x';

  test('الباركود بييجي من rows لما المحلي فاضي', () async {
    final api = clientReturning({
      'ok': true,
      'rows': [
        {'id': 42, 'name': 'باراسيتامول', 'barcode': '6221234567890'},
      ],
    });
    final repo = ProductRepository(db: db, api: api);
    final product = await repo.byId(1);
    expect(product, isNotNull);
    expect(product!.barcode, '6221234567890');
    // واتحفظ محليًا كمان
    final row = (await db.query('products', where: 'id = ?', whereArgs: [1])).first;
    expect(row['barcode'], '6221234567890');
  });

  test('لو السيرفر رجّع product واحد بنفس الشكل برضه بيشتغل', () async {
    final api = clientReturning({
      'ok': true,
      'product': {'id': 42, 'barcode': '622999'},
    });
    final repo = ProductRepository(db: db, api: api);
    final product = await repo.byId(1);
    expect(product!.barcode, '622999');
  });

  test('بند ٢ v1.3.4: صف محلي مالوش serverId بيتطابق مع السيرفر بالاسم', () async {
    await db.update('products', {'server_id': null, 'barcode': ''},
        where: 'id = ?', whereArgs: [1]);
    final api = clientReturning({
      'ok': true,
      'rows': [
        {'id': 77, 'name': 'باراسيتامول', 'barcode': '6220001112223'},
      ],
    });
    final repo = ProductRepository(db: db, api: api);
    final product = await repo.byId(1);
    expect(product, isNotNull);
    expect(product!.barcode, '6220001112223',
        reason: 'المطابقة بالاسم هي اللي بتخلي الباركود يظهر في التفاصيل');
  });

  test('الباركود المحلي الموجود مابيتغيرش', () async {
    await db.update('products', {'barcode': '111'}, where: 'id = ?', whereArgs: [1]);
    final api = clientReturning({
      'ok': true,
      'rows': [
        {'id': 42, 'barcode': '222'},
      ],
    });
    final repo = ProductRepository(db: db, api: api);
    final product = await repo.byId(1);
    expect(product!.barcode, '111');
  });
}
