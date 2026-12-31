import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// (v1.3.4) حراس البنود اللي بتتصلح في الدارت — الاختبار بيقرأ المصدر ويتأكد
/// إن الإصلاح لسه موجود، عشان مايرجعش في تعديل جاي.
void main() {
  String read(String path) => File(path).readAsStringSync();

  test('بند ١: المصروفات بقت جزء من هوية السيرفر — بتتفضى عند تغيير الفرع', () {
    final identity = read('lib/data/server_identity.dart');
    final tableList = RegExp(r'_serverTables\s*=\s*[^;]+;', dotAll: true)
        .firstMatch(identity)
        ?.group(0) ??
        '';
    expect(tableList, contains("'expenses'"),
        reason: 'جدول expenses لازم يبقى في _serverTables عشان يتفضى مع تغيير السيرفر');
    expect(identity, contains('delete pending expense outbox'),
        reason: 'طابور المصروفات المعلّقة لازم يتشال مع تفريغ البيانات');
    expect(identity, contains("'expense'"),
        reason: 'سطور المصروفات المعلّقة في الـoutbox لازم تتفلتر');
  });

  test('بند ١: مزامنة المصروفات مابتكررش صف محلي معلّق', () {
    final shift = read('lib/data/shift_repository.dart');
    expect(shift, contains('_pullExpenses'), reason: 'دالة _pullExpenses لازم تفضل موجودة');
    final start = shift.indexOf('_pullExpenses');
    final pull = shift.substring(start, (start + 4000).clamp(0, shift.length));
    expect(pull, contains('client_uuid'),
        reason: 'المطابقة بالـclient_uuid هي اللي بتمنع الصف المكرر');
    expect(pull, contains('server_id IS NULL'),
        reason: 'الدالة لازم تشوف الصف المحلي المعلّق قبل ما تضيف صف جديد');
  });

  test('بند ٥: إجمالي قايمة الفواتير صافي بعد المرتجعات', () {
    final repo = read('lib/data/return_repository.dart');
    final at = repo.indexOf('Future<double> invoicesTotal');
    expect(at, greaterThan(-1), reason: 'دالة invoicesTotal لازم تفضل موجودة');
    final body = repo.substring(at, (at + 2500).clamp(0, repo.length));
    expect(body, contains('SUM(r.total)'),
        reason: 'إجمالي القايمة لازم يطرح المرتجعات من إجمالي الفاتورة');
  });

  test('بند ٨أ: المرتجع بيستنى الفاتورة بدل ما يتعلم «فشل»', () {
    final engine = read('lib/data/sync_engine.dart');
    expect(engine, contains('sale_not_synced'),
        reason: 'كود السيرفر sale_not_synced لازم يتعامل كـ«استنى» مش فشل نهائي');
    expect(engine, contains('local_sale_id'),
        reason: 'المرتجع لازم يشيل معرّف الفاتورة المحلي عشان يتحوّل بعد المزامنة');
  });

  test('بند ٤: شارة «الباقي» بره منطقة التمرير', () {
    final pos = read('lib/features/pos/pos_screen.dart');
    expect(pos, isNot(contains('if (false)')),
        reason: 'مفيش كود ميت مسيّب في الشاشة');
    final badgeCount = RegExp(r'InfoPill\(').allMatches(pos).length;
    expect(badgeCount, 1, reason: 'شارة واحدة بس للباقي/المتبقي');
  });

  test('بند ٨و: تسمية «مين يشوف الربح» مابتقولش «المالك بس» والمدير شايفه', () {
    final settings = read('lib/features/settings/settings_screen.dart');
    expect(settings, contains('المالك والمدير'),
        reason: 'المدير بيشوف الربح، فالتسمية لازم تقول كده');
  });

  test('بند ٣: المدير بياخد نسخة JSON كاملة زي المالك', () {
    final tools = read('lib/features/tools/tools_screen.dart');
    expect(tools, contains("role == 'manager'"),
        reason: 'شاشة الأدوات لازم تعتبر المدير زي المالك في النسخ الاحتياطي');
  });

  test('بند ٢: الباركود بيتخزن مع الصف المعلّق وبيتقرا من السيرفر بالاسم', () {
    final catalog = read('lib/data/catalog_sync.dart');
    expect(catalog, contains("'barcode'"),
        reason: 'الصف المعلّق لازم يشيل الباركود');
    final product = read('lib/data/product_repository.dart');
    expect(product, contains('sameName'),
        reason: 'لو الصف مالوش serverId، بيتطابق مع السيرفر بالاسم');
  });
}
