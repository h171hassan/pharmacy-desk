import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/report_models.dart';

/// (بند ٧ v1.4.0) إجمالي المبيعات في التقارير بعد مرتجع جزئي.
///
/// السيرفر بيرجّع `summary.total` **صافي** و`summary.returns` في حقل لوحده
/// (v1.3.8). الشاشة لازم تقرا `total` زي ما هو — مش تحسبه ولا تقرا
/// `returns` بدل منه (اللي كان بيطلع 1.20 بدل 12.00).
void main() {
  Map<String, dynamic> payload() => {
        'ok': true,
        'summary': {
          'n': 1,
          'total': 12.0,
          'subtotal': 13.2,
          'returns': 1.2,
          'discount': 0,
          'tax': 0,
          'rounding': 0,
          'offers': 0,
          'cash': 13.2,
          'card': 0,
          'wallet': 0,
          'credit': 0,
          'insurance': 0,
        },
        'profit': {'p': 6.0, 'cogs': 6.0},
        'top': [],
      };

  test('الإجمالي المعروض = صافي السيرفر 12.00 مش 1.20', () {
    final data = ReportData.fromJson(payload());
    expect(data.summary.total, 12.0);
    expect(data.summary.subtotal, 13.2);
    // المرتجع في حقله، ومش بديل للإجمالي.
    expect(data.summary.total, isNot(1.2));
  });

  test('الكاش (toJson → fromJson) بيحفظ نفس الصافي', () {
    final first = ReportData.fromJson(payload());
    final cached = jsonDecode(jsonEncode(first.toJson())) as Map<String, dynamic>;
    final again = ReportData.fromJson(cached);
    expect(again.summary.total, 12.0);
    expect(again.summary.subtotal, 13.2);
  });

  test('فاتورة من غير مرتجع: الإجمالي = الإجمالي الفرعي', () {
    final p = payload();
    (p['summary'] as Map<String, dynamic>)['total'] = 13.2;
    (p['summary'] as Map<String, dynamic>)['returns'] = 0;
    expect(ReportData.fromJson(p).summary.total, 13.2);
  });
}
