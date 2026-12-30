import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/party_models.dart';
import 'package:pharmacy_native/data/party_repository.dart';
import 'package:pharmacy_native/data/product_models.dart';
import 'package:pharmacy_native/data/product_repository.dart';
import 'package:pharmacy_native/data/purchase_order_repository.dart';
import 'package:pharmacy_native/features/inventory/purchase_orders_screen.dart';

/// بند ١ في تقرير v1.2.1: «حفظ أمر الشراء مش واصل».
///
/// الاختبار ده بيلامس الشاشة نفسها: بيفتح الشاشة على مقاسات الويندوز
/// (1272×686) والموبايل (720×1280 رأسي و1280×720 أفقي)، بيتأكد إن زرار الحفظ
/// **ظاهر على الشاشة وبيتضرب بجد** (مش موجود في الشجرة وخلاص)، بيدوس عليه
/// بإصبع حقيقي، وبيتأكد إن الأمر اتحفظ فعلًا وظهر في القايمة، وإن الورقة
/// بتتقفل بـ✕ من غير قتل التطبيق.
class _FakeParties extends PartyRepository {
  _FakeParties();

  @override
  Future<List<Supplier>> suppliers({String query = ''}) async =>
      const [Supplier(id: 1, serverId: 11, name: 'مورد الاختبار')];
}

class _FakeProducts extends ProductRepository {
  _FakeProducts();

  @override
  Future<List<ProductRow>> list({String query = '', ProductFilter filter = ProductFilter.all, int? branchId}) async => const [
        ProductRow(
          product: Product(id: 1, serverId: 101, name: 'باراسيتامول', priceBox: 40, priceStrip: 4),
          batches: [],
        ),
      ];
}

class _FakeOrders extends PurchaseOrderRepository {
  _FakeOrders();

  final created = <({int supplierId, List<PurchaseOrderLine> items, String note})>[];
  final rows = <PurchaseOrderRow>[];

  @override
  Future<List<PurchaseOrderRow>> list({bool refresh = true}) async => rows;

  @override
  Future<int> create({
    required int supplierId,
    required String supplierName,
    required List<PurchaseOrderLine> items,
    String note = '',
  }) async {
    created.add((supplierId: supplierId, items: items, note: note));
    final total = items.fold<double>(0, (s, i) => s + i.total);
    rows.insert(
      0,
      PurchaseOrderRow(
        id: rows.length + 1,
        serverId: rows.length + 1,
        code: 'PO-000${rows.length + 1}',
        supplierId: supplierId,
        supplierName: supplierName,
        status: 'ordered',
        total: total,
        createdAt: DateTime.now().toIso8601String(),
      ),
    );
    return rows.length;
  }
}

Future<void> _pump(WidgetTester tester, Size size, _FakeOrders orders) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(MaterialApp(
    home: PurchaseOrdersScreen(
      repository: orders,
      products: _FakeProducts(),
      parties: _FakeParties(),
    ),
  ));
  await tester.pumpAndSettle();
}

/// يفتح نموذج أمر الشراء ويضيف صنف بكمية ٤ علب.
Future<void> _draftFourBoxes(WidgetTester tester) async {
  await tester.tap(find.text('أمر شراء جديد'));
  await tester.pumpAndSettle();

  await tester.enterText(find.byType(TextField).first, 'باراسيتامول');
  await tester.pumpAndSettle();
  await tester.tap(find.text('باراسيتامول').last);
  await tester.pumpAndSettle();

  // أول خانة في سطر الصنف = عدد العلب. (بند ٨ v1.2.9) العنوان بقى Text
  // فوق الحقل مش labelText جواه، فالبحث بقى بالمفتاح.
  final qty = find.byKey(const ValueKey('po-qty-0'));
  await tester.enterText(qty, '4');
  await tester.pumpAndSettle();
}

void main() {
  final sizes = <String, Size>{
    'ويندوز 1272×686': const Size(1272, 686),
    'أندرويد 720×1280 رأسي': const Size(720, 1280),
    'أندرويد 1280×720 أفقي': const Size(1280, 720),
  };

  for (final entry in sizes.entries) {
    testWidgets('حفظ أمر شراء ٤ علب من الواجهة — ${entry.key}', (tester) async {
      final orders = _FakeOrders();
      await _pump(tester, entry.value, orders);
      await _draftFourBoxes(tester);

      // الزرار لازم يكون **ظاهر على الشاشة**، مش مجرد موجود في الشجرة.
      final save = find.byKey(const ValueKey('po-save'));
      expect(save, findsOneWidget, reason: 'زرار الحفظ موجود');
      final rect = tester.getRect(save);
      final screen = Offset.zero & entry.value;
      expect(rect.top >= 0 && rect.bottom <= screen.height && rect.height > 0, isTrue,
          reason: 'الزرار جوه الشاشة (rect=$rect screen=$screen)');
      expect(save.hitTestable(), findsOneWidget, reason: 'الزرار بيتضرب فعلًا مش مغطي');

      await tester.tap(save);
      await tester.pumpAndSettle();

      // تأكيد الإرسال.
      expect(find.text('إرسال أمر الشراء؟'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'إرسال'));
      await tester.pumpAndSettle();

      expect(orders.created.length, 1, reason: 'الأمر وصل للريبو');
      expect(orders.created.first.items.single.qtyBoxes, 4, reason: '٤ علب');
      expect(orders.created.first.supplierId, 11, reason: 'مورد السيرفر');
      // ظهر في القايمة بعد الحفظ.
      expect(find.text('PO-0001'), findsOneWidget, reason: 'الأمر ظهر في القايمة');
    });

    testWidgets('الورقة بتتقفل بـ✕ من غير قتل التطبيق — ${entry.key}', (tester) async {
      final orders = _FakeOrders();
      await _pump(tester, entry.value, orders);
      await _draftFourBoxes(tester);

      final close = find.byKey(const ValueKey('po-close'));
      expect(close, findsOneWidget);
      expect(close.hitTestable(), findsOneWidget, reason: '✕ ظاهر وبيتضرب');
      await tester.tap(close);
      await tester.pumpAndSettle();

      // مسودة موجودة → بيسأل، وبعد التأكيد بيرجع للقايمة.
      expect(find.text('تسييب أمر الشراء؟'), findsOneWidget);
      await tester.tap(find.widgetWithText(FilledButton, 'سيّب الأمر'));
      await tester.pumpAndSettle();

      expect(find.text('أوامر الشراء'), findsOneWidget, reason: 'رجعنا لقايمة الأوامر');
      expect(orders.created, isEmpty, reason: 'ما اتحفظش حاجة');
    });
  }
}
