import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// (بند ٧ v1.3.3) نظام الأرقام في التطبيق لاتيني (0123) في كل الشاشات.
/// كانت فاضلة نصوص مكتوبة بأرقام عربية-هندية (٧) في الولاء ومقاسات الورق
/// و«خلال ٧ أيام» — الاختبار ده بيمنع رجوعها.
void main() {
  test('مفيش أرقام عربية-هندية في أي نص ظاهر للمستخدم', () {
    const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
    final stringLiteral = RegExp(r"'([^'\\\n]|\\.)*'");
    final offenders = <String>[];
    for (final entity in Directory('lib').listSync(recursive: true)) {
      if (entity is! File || !entity.path.endsWith('.dart')) continue;
      // i18n.dart فيه تعريف دالة التحويل القديمة (مش مستخدمة في الواجهة).
      if (entity.path.endsWith('app/i18n.dart')) continue;
      final text = entity.readAsStringSync();
      for (final m in stringLiteral.allMatches(text)) {
        final value = m.group(0)!;
        if (arabicDigits.split('').any(value.contains)) {
          final line = text.substring(0, m.start).split('\n').length;
          offenders.add('${entity.path}:$line  $value');
        }
      }
    }
    expect(offenders, isEmpty, reason: 'نصوص بأرقام عربية-هندية:\n${offenders.join('\n')}');
  });
}
