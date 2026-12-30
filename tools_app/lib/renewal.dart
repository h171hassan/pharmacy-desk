/// (v1.1.0) التجديد المبكر: الأيام المتبقية على مفتاح ساري بتتضاف على المدة
/// الجديدة بدل ما تضيع.
///
/// القاعدة: نقطة البداية للمدة الجديدة هي **الأحدث** بين «النهاردة» و«تاريخ
/// انتهاء آخر مفتاح للجهاز ده في السجل». لو المفتاح القديم منتهي أو مفيش مفتاح،
/// البداية هي النهاردة.
library;

/// تاريخ بداية المدة الجديدة.
DateTime renewalBase({
  required DateTime now,
  DateTime? priorExpiry,
}) {
  if (priorExpiry != null && priorExpiry.isAfter(now)) return priorExpiry;
  return now;
}

/// الأيام المتبقية اللي اتضافت (٠ لو مفيش مفتاح ساري).
int carriedDays({
  required DateTime now,
  DateTime? priorExpiry,
}) {
  if (priorExpiry == null || !priorExpiry.isAfter(now)) return 0;
  final diff = priorExpiry.difference(now);
  return diff.inDays + (diff.inHours % 24 > 0 ? 1 : 0);
}

/// تاريخ انتهاء المفتاح الجديد. `planDays <= 0` معناها دائم → null.
DateTime? renewalExpiry({
  required DateTime now,
  required int planDays,
  DateTime? priorExpiry,
}) {
  if (planDays <= 0) return null;
  return renewalBase(now: now, priorExpiry: priorExpiry).add(Duration(days: planDays));
}
