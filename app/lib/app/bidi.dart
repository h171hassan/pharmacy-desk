import 'i18n.dart';

/// عزل اتجاهي: بيلف نص لاتيني (رقم، تاريخ، معرّف) عشان ما يتقلبش وسط كلام
/// عربي. U+2066 (LRI) في الأول وU+2069 (PDI) في الآخر.
String bidiLtr(String value) => '\u2066$value\u2069';

/// عزل اتجاهي للعربي: U+2067 (RLI) في الأول وU+2069 (PDI) في الآخر.
String bidiRtl(String value) => '\u2067$value\u2069';

/// مبلغ بالجنيه المصري: الرقم معزول LTR والعملة عربي — «0.00 ج.م» بتفضل
/// مقروءة صح في أي مكان.
String moneyText(num value) =>
    '${bidiLtr(value.toStringAsFixed(2))} ${bidiRtl('ج.م')}';

/// نطاق تواريخ بالاتجاه الصح (التاريخين LTR والفاصل بينهم).
/// فاصل نصي («إلى») بدل سهم: خط Tajawal مافيهوش سهم U+2190 فكان بيطلع شرطتين.
String dateRange(String from, String to) =>
    from == to ? bidiLtr(from) : bidiLtr('$from ${tr('إلى')} $to');

/// (بند ٩ v1.2.4) نسبة مئوية بالاتجاه الصح: في العربي علامة ٪ بتتقلب لو
/// اتكتبت «10%» جوه نص عربي — بنعزل الرقم والعلامة مع بعض LTR.
String percentText(num value, {int decimals = 0}) =>
    bidiLtr('${value.toStringAsFixed(decimals)}%');

/// (بند ٩ v1.2.4) تاريخ للعرض بصيغة يوم/شهر/سنة معزولة LTR — الشاشات كانت
/// بتعرض YYYY-MM-DD فيبقى ترتيبها ملخبط على العربي.
String dateText(String iso) {
  final t = iso.trim();
  if (t.isEmpty) return '';
  final datePart = t.split('T').first;
  final parts = datePart.split('-');
  if (parts.length != 3) return bidiLtr(t);
  final y = parts[0], m = parts[1], d = parts[2];
  return bidiLtr('$d/$m/$y');
}

/// (بند ٩ v1.2.4) تاريخ ووقت للعرض: «28/12/2026 14:49» معزول LTR.
String dateTimeText(String iso) {
  final t = iso.trim();
  if (t.isEmpty) return '';
  final parts = t.split('T');
  final d = dateText(parts.first);
  if (parts.length < 2) return d;
  final time = parts[1].split('.').first.split('+').first;
  return bidiLtr('${parts.first.split('-').reversed.join('/')} $time');
}
