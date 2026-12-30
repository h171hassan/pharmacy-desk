import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/local_db.dart';
import 'package:pharmacy_native/data/shift_repository.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

/// (بند ٤ v1.3.2) إجمالي المصروفات.
///
/// المصروف بيتخزن بتاريخين مختلفين: المحلي `2026-12-30T20:41:00.000` (فيه T)،
/// والمسحوب من السيرفر `2026-12-30 20:41:00` (بمسافة). المقارنة النصية
/// المباشرة كانت بتعتبر الثاني أصغر من بداية اليوم، فالإجمالي يطلع 0.00
/// والصف ظاهر في القايمة.
void main() {
  sqfliteFfiInit();
  late Database db;
  late ShiftRepository repo;

  setUp(() async {
    db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await LocalDb.createSchema(db);
    repo = ShiftRepository(db: db);
  });

  tearDown(() async => db.close());

  Future<void> insertExpense({required double amount, required String createdAt, String method = 'cash'}) async {
    await db.insert('expenses', {
      'category': 'كهرباء',
      'amount': amount,
      'method': method,
      'note': '',
      'created_at': createdAt,
    });
  }

  test('مصروف السيرفر (بمسافة) داخل في «مصروفات النهاردة»', () async {
    final now = DateTime.now();
    final today = '${now.year.toString().padLeft(4, '0')}-${now.month.toString().padLeft(2, '0')}-'
        '${now.day.toString().padLeft(2, '0')}';
    await insertExpense(amount: 8, createdAt: '$today 20:41:00');
    final total = await repo.expensesToday();
    expect(total, 8.0);
  });

  test('مصروف محلي (ISO بـT) داخل برضه', () async {
    await insertExpense(amount: 5, createdAt: DateTime.now().toIso8601String());
    final total = await repo.expensesToday();
    expect(total, 5.0);
  });

  test('الاتنين مع بعض الإجمالي 13.00 مش 5.00', () async {
    final now = DateTime.now();
    final today = '${now.year.toString().padLeft(4, '0')}-${now.month.toString().padLeft(2, '0')}-'
        '${now.day.toString().padLeft(2, '0')}';
    await insertExpense(amount: 8, createdAt: '$today 09:00:00');
    await insertExpense(amount: 5, createdAt: DateTime.now().toIso8601String());
    expect(await repo.expensesToday(), 13.0);
  });

  test('مصروف الأمس مش داخل في النهاردة', () async {
    final yesterday = DateTime.now().subtract(const Duration(days: 1));
    final y = '${yesterday.year.toString().padLeft(4, '0')}-${yesterday.month.toString().padLeft(2, '0')}-'
        '${yesterday.day.toString().padLeft(2, '0')}';
    await insertExpense(amount: 9, createdAt: '$y 12:00:00');
    expect(await repo.expensesToday(), 0.0);
  });

  test('مصروفات الكاش من بداية الوردية بتشمل شكل السيرفر', () async {
    final start = DateTime.now().subtract(const Duration(hours: 2));
    await insertExpense(amount: 8, createdAt: DateTime.now().toIso8601String());
    await insertExpense(amount: 4, createdAt: DateTime.now().toIso8601String(), method: 'card');
    final cash = await repo.cashExpensesSince(start.toIso8601String());
    expect(cash, 8.0);
  });
}
