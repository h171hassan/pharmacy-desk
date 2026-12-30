import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/local_db.dart';
import 'package:pharmacy_native/data/return_repository.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

/// (بند ١ v1.3.3) الفاتورة المرتجعة كانت بتتسحب من السيرفر وتتخزن، بس قايمة
/// الفواتير كانت بتفلتر على `completed` و`partial_return` بس — فالصف بحالة
/// `returned` عمره ما كان بيظهر لأي دور، وده اللي المستخدم شافه بعد تبديل
/// السيرفر (الفاتورة المكتملة بتنزل، والمرتجعة لأ).
void main() {
  sqfliteFfiInit();
  late Database db;

  setUp(() async {
    db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await LocalDb.createSchema(db);
  });

  tearDown(() async => db.close());

  Future<int> insertSale({
    required String no,
    required String status,
    int serverId = 1,
    String uuid = '',
  }) {
    return db.insert('sales', {
      'invoice_no': no,
      'client_uuid': uuid,
      'status': status,
      'payment_method': 'cash',
      'subtotal': 12.0,
      'discount': 1.2,
      'total': 10.8,
      'paid': 10.8,
      'paid_cash': 10.8,
      'created_at': DateTime(2026, 12, 30, 10).toIso8601String(),
      'server_id': serverId,
      'user_name': 'كاشير',
    });
  }

  test('الفاتورة المرتجعة بالكامل ظاهرة في القايمة مع مرتجعها', () async {
    final saleId = await insertSale(no: 'PH01-000001', status: 'returned', serverId: 1);
    await db.insert('returns', {
      'server_id': 1,
      'sale_id': saleId,
      'invoice_no': 'PH01-000001',
      'total': 10.8,
      'reason': 'مرتجع كامل',
      'user_name': 'كاشير',
      'refund_method': 'cash',
      'created_at': DateTime(2026, 12, 30, 11).toIso8601String(),
    });
    await insertSale(no: 'PH01-000002', status: 'completed', serverId: 2);

    final rows = await ReturnRepository(db: db).invoices();
    final numbers = rows.map((r) => (r.row['invoice_no'] ?? '').toString()).toList();
    expect(numbers, contains('PH01-000001'), reason: 'الفاتورة المرتجعة لازم تظهر');
    expect(numbers, contains('PH01-000002'));
    expect(numbers.length, 2, reason: 'كل فاتورة تظهر مرة واحدة');

    final returned = rows.firstWhere((r) => (r.row['invoice_no'] ?? '') == 'PH01-000001');
    expect(returned.hasReturns, isTrue);
    expect(returned.returnsCount, 1);
    expect(returned.returnedTotal, closeTo(10.8, 0.001));
  });

  test('إجمالي القايمة بيحسب الفاتورة المرتجعة كمان', () async {
    await insertSale(no: 'PH01-000001', status: 'returned', serverId: 1);
    await insertSale(no: 'PH01-000002', status: 'completed', serverId: 2);
    final total = await ReturnRepository(db: db).invoicesTotal();
    expect(total, closeTo(21.6, 0.001));
  });
}
