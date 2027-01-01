import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// (v1.3.6) حراس بنود بلاغ الاختبار الكامل اللي بتتصلح في الدارت.
void main() {
  String read(String path) => File(path).readAsStringSync();

  test('P1-2: التشغيل البارد أوفلاين بيعتبر الترخيص المحلي تفعيل', () {
    final gate = read('lib/app/root_gate.dart');
    expect(gate, contains('LocalLicenseCache.read()'),
        reason: 'التفعيل المحلي لازم يتقري من الكاش مش من licenseJson بس');
    // (v1.3.7) القرار بقى في StartupRouter.hasOfflineActivation — أي حالة
    // ترخيص محفوظة (حتى تجربة) كفاية.
    expect(gate, contains('StartupRouter.hasOfflineActivation'),
        reason: 'الترخيص المحلي المحفوظ لازم يعدّي من شاشة الاتصال أوفلاين');
  });

  test('P2-4: تفاصيل الصنف بتاخد الباركود اللي القايمة عارضاه', () {
    final detail = read('lib/features/products/product_detail_screen.dart');
    expect(detail, contains('knownBarcode'),
        reason: 'البااركود بيتمرر من القايمة للتفاصيل');
    expect(detail, contains("'-'"),
        reason: 'صنف من غير باركود بيعرض «-» مش رسالة طويلة');
    final list = read('lib/features/products/products_screen.dart');
    expect(list, contains('knownBarcode: row.product.barcode'),
        reason: 'القايمة بتمرر الباركود للسيرفر-سايد');
  });

  test('P2-5: المرتجع قبل مزامنة الفاتورة بيتسجل ويستنى (مفيش Bad state)', () {
    final repo = read('lib/data/return_repository.dart');
    expect(repo, isNot(contains("throw StateError(tr('الفاتورة لسه ما اتزامنتش")),
        reason: 'مافيش رفض للمرتجع بسبب فاتورة لسه ما اتزامنتش');
    expect(repo, contains('queued'), reason: 'المرتجع بيرجّع حالة «مستني المزامنة»');
    final ui = read('lib/features/invoices/invoices_screen.dart');
    expect(ui, contains('e is StateError'),
        reason: 'رسالة StateError بتتعرض عربي من غير «Bad state:»');
  });

  test('P2-6: وقت آخر سحب مقروء ومعزول LTR', () {
    final diag = read('lib/features/tools/diagnostics_screen.dart');
    expect(diag, contains('_readableAt'),
        reason: 'وقت ISO بيتحوّل لصيغة مقروءة');
    expect(diag, contains('bidiLtr(_readableAt('),
        reason: 'الوقت معزول LTR جوه النص العربي');
    expect(diag, contains('إصدار السيرفر'),
        reason: 'إصدار السيرفر لازم يبان في التشخيص');
  });

  test('P3-8: شيت الدفع بيرجع لأوله بعد التحقق من الكوبون', () {
    final pos = read('lib/features/pos/pos_screen.dart');
    expect(pos, contains('_sheetScroll'), reason: 'الشيت ليه ScrollController');
    expect(pos, contains('_backToTop()'),
        reason: 'بعد التحقق من الكوبون التمرير بيرجع لأول الشيت');
    expect(pos, contains("'pharmacy_name_offline'"),
        reason: 'اسم الصيدلية محفوظ للاحتياطي أوفلاين');
  });

  test('P3-8: بنود أمر الشراء بتيجي من السيرفر', () {
    final repo = read('lib/data/purchase_order_repository.dart');
    expect(repo, contains('serverLines'),
        reason: 'لازم مسار بيجيب بنود أمر الشراء من السيرفر');
    final screen = read('lib/features/inventory/purchase_orders_screen.dart');
    expect(screen, contains('serverLines('),
        reason: 'شيت التفاصيل بيستخدمه لو مفيش بنود محلية');
  });

  test('v1.3.5 لسه شغال: الوضع الإجباري ومسح الكاش', () {
    final forced = read('lib/data/forced_update.dart');
    expect(forced, contains('needsUpdate'));
    expect(forced, contains('purgeCache'));
    expect(forced, contains('invoice_seq_'),
        reason: 'ترقيم الفواتير مستثنى من المسح');
    final gate = read('lib/app/root_gate.dart');
    expect(gate, contains('_checkForcedUpdate'));
    expect(gate, contains('_Stage.forcedUpdate'));
  });
}
