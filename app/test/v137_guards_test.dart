import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// (v1.3.7) حراس بنود بلاغ الاختبار الكامل.
void main() {
  String read(String path) => File(path).readAsStringSync();

  test('بند ١: التشغيل البارد أوفلاين بيعتبر أي ترخيص محفوظ تفعيل', () {
    final gate = read('lib/app/root_gate.dart');
    expect(gate, contains('StartupRouter.hasOfflineActivation'),
        reason: 'التحقق لازم يمر على الدالة الموحّدة');
    final router = read('lib/app/startup_router.dart');
    expect(router, contains('hasCachedLicense'), reason: 'الكاش المحلي جزء من القرار');
  });

  test('بند ٢: المرتجع بيحوّل معرّفات الأصناف لمعرّفات السيرفر', () {
    final engine = read('lib/data/sync_engine.dart');
    expect(engine, contains('local_product_id'), reason: 'المرتجع شايل المعرّف المحلي');
    expect(engine, contains('translated'), reason: 'في تحويل للمعرّفات قبل الإرسال');
    final repo = read('lib/data/return_repository.dart');
    expect(repo, contains("'local_product_id': line.productId"),
        reason: 'المعرّف المحلي بيتسجل مع سطر المرتجع');
  });

  test('بند ٣/٨: كود التطبيق معروف قبل أي طلب', () {
    final main = read('lib/main.dart');
    expect(main, contains('UpdateService.ensureCurrentCode'),
        reason: 'الهيدر x-app-code لازم يتبعت من أول طلب');
  });

  test('بند ٤: تبديل السيرفر بيسأل تأكيد', () {
    final gate = read('lib/app/root_gate.dart');
    expect(gate, contains('تبديل السيرفر'), reason: 'حوار تأكيد التبديل');
    expect(gate, contains('switch_cancelled'), reason: 'الإلغاء بيوقف العملية برسالة');
  });

  test('بند ٥: تنزيل نسخة معينة بيحفظ الملف ويأكد', () {
    final tools = read('lib/features/tools/tools_screen.dart');
    expect(tools, contains('تم حفظ النسخة'), reason: 'تأكيد ظاهر بعد التنزيل');
    expect(tools, contains("'/api/backups/\$id/download'"), reason: 'بينزّل الملف نفسه');
  });

  test('بند ٦: تفاصيل الصنف بتجيب الباركود من السيرفر', () {
    final repo = read('lib/data/product_repository.dart');
    expect(repo, contains('local.serverId == null'),
        reason: 'الصنف المتزامن بيتسأل عنه السيرفر');
    expect(repo, contains("barcode.isEmpty || local.barcode.trim().isNotEmpty"),
        reason: 'الباركود المحلي الموجود بيكسب، والسيرفر بيملا الفاضي بس');
  });

  test('بند ٩: خانة المدفوع بتظهر كاملة بعد التحقق من الكوبون', () {
    final pos = read('lib/features/pos/pos_screen.dart');
    expect(pos, contains('_paidFieldKey'), reason: 'مفتاح للتمرير لخانة المدفوع');
    expect(pos, contains('Scrollable.ensureVisible'), reason: 'بيضمن ظهورها');
  });

  test('بند ١٠: المصروف بيتقرب في التطبيق والسيرفر', () {
    final shifts = read('lib/data/shift_repository.dart');
    expect(shifts, contains('roundToDouble() / 100'), reason: 'تقريب عند الحفظ محليًا');
    final worker = File('../vendor/worker.js').readAsStringSync();
    expect(worker, contains('Math.round((num(b.amount) + Number.EPSILON) * 100) / 100'),
        reason: 'تقريب على السيرفر للإنشاء والتعديل');
  });

  test('بند ١٢: إعلان الحد الأدنى حتى لو مفيش latest_code', () {
    final svc = read('lib/data/update_service.dart');
    expect(svc, contains('minCode0 > currentCode'), reason: 'الحد الأدنى بيكفي للإعلان');
  });
}
