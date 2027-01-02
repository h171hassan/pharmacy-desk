// (v1.4.2) اختبارات بنود تقرير v1.4.1 اللي على التطبيق:
//   بند ١: باركود تفاصيل الصنف لما الصف المحلي نفسه فاضي (صف مكرر فيه الباركود).
//   بند ٢: طريقة رد المرتجع الافتراضية = طريقة دفع الفاتورة الأصلية.
//   بند ٣: كارت الترخيص أوفلاين في التجربة مايقولش «دائم» وبيعرض الأيام.
//   بند ٧: عنوان الإعدادات بيعرض الكود النضيف مش كود الـABI.
import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/local_db.dart';
import 'package:pharmacy_native/data/models.dart';
import 'package:pharmacy_native/data/product_models.dart';
import 'package:pharmacy_native/data/product_repository.dart';
import 'package:pharmacy_native/data/return_math.dart';
import 'package:pharmacy_native/data/update_service.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' hide Batch;

void main() {
  sqfliteFfiInit();
  late Database db;

  setUp(() async {
    db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await LocalDb.createSchema(db);
  });
  tearDown(() async => db.close());

  test('بند ١: الباركود بيتجاب من صف محلي تاني لنفس الصنف', () async {
    final repo = ProductRepository(db: db);
    // الصف اللي التفاصيل بتفتح عليه: من غير باركود (زي صف ويندوز اللي القايمة
    // بتعرض باركوده من صف تاني/من السيرفر).
    final localId = await db.insert('products', {
      'name': 'صنف مكرر',
      'server_id': 55,
      'barcode': '',
      'price_strip': 10,
      'is_active': 1,
    });
    // صف تاني لنفس الصنف (نفس server_id) وفيه الباركود.
    await db.insert('products', {
      'name': 'صنف مكرر',
      'server_id': 55,
      'barcode': '622100000041',
      'price_strip': 10,
      'is_active': 1,
    });
    final row = await repo.byId(localId);
    final res = await repo.resolveBarcode(row!);
    expect(res.barcode, '622100000041', reason: 'التفاصيل لازم تعرض نفس باركود القايمة');
    final healed = await repo.byId(localId);
    expect(healed!.barcode, '622100000041', reason: 'الباركود بيتكتب على الصف نفسه');
  });

  test('بند ٢: طريقة رد المرتجع بتتبع طريقة دفع الفاتورة', () {
    expect(initialRefundMethod('card'), 'card');
    expect(initialRefundMethod('CARD'), 'card');
    expect(initialRefundMethod('wallet'), 'wallet');
    expect(initialRefundMethod('credit'), 'credit');
    expect(initialRefundMethod('cash'), 'cash');
    expect(initialRefundMethod(''), 'cash');
    expect(initialRefundMethod('split'), 'cash', reason: 'أي حاجة غير معروفة = كاش');
  });

  test('بند ٣: كارت الترخيص أوفلاين في التجربة مايقولش «دائم»', () {
    final trial = LicenseStatus.fromJson({
      'activated': false,
      'valid': true,
      'plan': 'trial',
      'days_left': 13,
      'expires_at': '',
      'client_name': 'صيدلية النور',
    });
    expect(trial.expiryLabel, isNot(contains('دائم')));
    expect(trial.expiryLabel, contains('13'));
    expect(trial.planLabel, isNot(contains('دائم')));
    // ومع تاريخ محفوظ بيظهر التاريخ زي ما هو.
    final dated = LicenseStatus.fromJson({
      'activated': false,
      'valid': true,
      'plan': 'trial',
      'days_left': 13,
      'expires_at': '2027-01-16',
    });
    expect(dated.expiryLabel, contains('2027-01-16'));
  });

  test('بند ٧: كود النسخة النضيف في العنوان (4035 → 35)', () {
    expect(UpdateService.parseCode('4035'), 4035);
    UpdateService.currentCode = 4035;
    expect(UpdateService.headerCode, 35);
    UpdateService.currentCode = 35;
    expect(UpdateService.headerCode, 35);
    UpdateService.currentCode = 0;
  });
}
