import 'i18n.dart';

/// عزل اتجاهي: بيلف نص لاتيني (رقم، تاريخ، معرّف) عشان ما يتقلبش وسط كلام
/// عربي. U+2066 (LRI) في الأول وU+2069 (PDI) في الآخر.
String bidiLtr(String value) => '\u2066$value\u2069';

/// مبلغ بالجنيه المصري: الرقم معزول LTR والعملة عربي — «0.00 ج.م» بتفضل
/// مقروءة صح في أي مكان.
String moneyText(num value) => trf('{amount} ج.م', {'amount': bidiLtr(value.toStringAsFixed(2))});

/// نطاق تواريخ بالاتجاه الصح (التاريخين LTR والفاصل بينهم).
/// فاصل نصي («إلى») بدل سهم: خط Tajawal مافيهوش سهم U+2190 فكان بيطلع شرطتين.
String dateRange(String from, String to) =>
    from == to ? bidiLtr(from) : bidiLtr('$from ${tr('إلى')} $to');
