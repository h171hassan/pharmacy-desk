import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/cart_math.dart';
import 'package:pharmacy_native/data/local_db.dart';
import 'package:pharmacy_native/data/pharmacy_code.dart';
import 'package:pharmacy_native/data/product_models.dart';
import 'package:pharmacy_native/data/product_repository.dart';
import 'package:pharmacy_native/data/return_math.dart';
import 'package:pharmacy_native/data/return_repository.dart';
import 'package:pharmacy_native/data/sale_repository.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' hide Batch;

/// بند ٢ من تقرير v1.2.0: مرتجع الويندوز كان بيظهر فيه بند الفاتورة مرتين
/// (×0.00 و×12.00)، وحقلين كمية مربوطين، وإجمالي 24.00 لبيع 12.00، والتأكيد
/// بيترفض «الكمية المطلوبة أكبر من المتبقي (0.0)».
///
/// السبب: سطر فاتورة مكرر/كميته صفر لنفس الصنف، والواجهة بتفتح كنترول واحد
/// لكل productId. الاختبار ده بيثبت إن السطور بتتلم في سطر واحد وإن الحساب
/// بيرجع 12.00 والتأكيد بيعدي.
void main() {
  sqfliteFfiInit();
  late Database db;

  setUp(() async {
    PharmacyCode.resetForTests();
    db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await LocalDb.createSchema(db);
  });

  tearDown(() async => db.close());

  Future<void> seed() async {
    final repo = ProductRepository(db: db);
    final id = await repo.saveProduct(
        Product(name: 'شريط', priceStrip: 12, unitsPerBox: 1, unitsPerStrip: 10, unitKind: 'قرص'));
    await repo.saveBatch(Batch(productId: id, batchNo: 'B1', expiryDate: '2027-06-01', qtyStrips: 50));
  }

  Future<InvoiceRow> sellOne() async {
    final sale = await SaleRepository(db: db).createSale(
      Cart().add(CartLine(productId: 1, name: 'شريط', unitPrice: 12, qty: 1)),
      paymentMethod: 'cash',
      paid: 12,
    );
    await db.update('sales', {'server_id': 5}, where: 'id = ?', whereArgs: [sale.saleId]);
    return (await ReturnRepository(db: db).invoices()).first;
  }

  test('سطر فاتورة مكرر بكمية صفر مايعملش حقلين ولا يضاعف الإجمالي', () async {
    await seed();
    final invoice = await sellOne();
    final original = (await db.query('sale_items', where: 'sale_id = ?', whereArgs: [invoice.id])).first;
    // السطر الوهمي اللي المزامنة سايباه: نفس الصنف بكمية صفر وإجمالي صفر.
    await db.insert('sale_items', {
      'sale_id': invoice.id,
      'product_id': original['product_id'],
      'product_name': original['product_name'],
      'qty': 0,
      'qty_strips': 0,
      'price': original['price'],
      'discount': 0,
      'total': 0,
      'unit': original['unit'],
      'unit_factor': original['unit_factor'],
    });

    final returns = ReturnRepository(db: db);
    final lines = await returns.returnableLines(invoice.id);
    expect(lines.length, 1, reason: 'سطر واحد لكل صنف — مش حقلين كمية مربوطين');
    expect(lines.first.soldStrips, 1);
    expect(lines.first.remaining, 1);

    final plan = ReturnMath.plan({1: 1}, lines);
    expect(plan.errors, isEmpty);
    expect(plan.ok, isTrue);
    expect(plan.total, 12.0, reason: 'الإجمالي 12.00 لبيع 12.00 — مش 24.00');

    // الفاتورة نفسها بتعرض البند مرة واحدة.
    expect((await returns.itemsOf(invoice.id)).length, 1);
  });

  test('سطرين حقيقيين لنفس الصنف بيتلموا في سطر واحد بالكمية الصح', () async {
    await seed();
    final invoice = await sellOne();
    final original = (await db.query('sale_items', where: 'sale_id = ?', whereArgs: [invoice.id])).first;
    // نص شريط تاني لنفس الصنف (اتقسم على تشغيلتين).
    await db.update('sale_items', {'qty_strips': 0.5, 'qty': 0.5, 'total': 6},
        where: 'id = ?', whereArgs: [original['id']]);
    await db.insert('sale_items', {
      'sale_id': invoice.id,
      'product_id': original['product_id'],
      'product_name': original['product_name'],
      'qty': 0.5,
      'qty_strips': 0.5,
      'price': original['price'],
      'discount': 0,
      'total': 6,
      'unit': original['unit'],
      'unit_factor': original['unit_factor'],
    });

    final returns = ReturnRepository(db: db);
    final lines = await returns.returnableLines(invoice.id);
    expect(lines.length, 1);
    expect(lines.first.soldStrips, 1.0);
    expect(lines.first.pricePerStrip, 12.0, reason: 'متوسط مرجّح — 12.00 للشريط');

    final plan = ReturnMath.plan({1: 1}, lines);
    expect(plan.ok, isTrue);
    expect(plan.total, 12.0);
    expect((await returns.itemsOf(invoice.id)).length, 1);
  });
}
