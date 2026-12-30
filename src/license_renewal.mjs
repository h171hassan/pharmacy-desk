// (v1.1.0) التجديد المبكر — قاعدة واحدة بيستخدمها البرنامج والأداة:
// لو الجهاز ده ليه مفتاح ساري في السجل، المدة الجديدة بتبدأ من تاريخ انتهاء
// المفتاح القديم، فالأيام المتبقية بتتضاف بدل ما تضيع. مفتاح منتهي أو مفيش
// مفتاح → المدة بتبدأ من «النهاردة».
//
// كل الدوال نقية (بتاخد أرقام وبترجّع أرقام) عشان تتختبر من غير ساعة النظام.

export const DAY_MS = 86400000;

/// آخر انتهاء ساري لجهاز معيّن في السجل، أو null.
/// `entries` هي مصفوفة `licenses/licenses.json` (أو سجل الموبايل بنفس الأسماء).
/// المطابقة بـ`deviceHash` (hex) وبترجع لـ`deviceCode` للسجلات القديمة.
/// المفاتيح الدائمة مش بتدخل الحساب.
export function priorExpiryMs(entries, deviceHashHex, atMs) {
  const want = String(deviceHashHex || '').toLowerCase();
  let latest = null;
  for (const e of entries || []) {
    if (!e || e.perpetual) continue;
    let exp = null;
    if (Number.isFinite(e.expiresAtMs)) exp = Number(e.expiresAtMs);
    else if (e.expiresAt) {
      // السجلات القديمة مخزّنة تاريخ بس (UTC) — بناخده من أول اليوم، مش آخره،
      // عشان التجديد ما يدّيش أيام زيادة عن المدفوع.
      const t = Date.parse(String(e.expiresAt).slice(0, 10) + 'T00:00:00.000Z');
      if (Number.isFinite(t)) exp = t;
    }
    if (exp == null) continue;
    const sameDevice = want
      ? String(e.deviceHash || '').toLowerCase() === want
      : String(e.deviceCode || '').trim() !== '';
    if (!sameDevice) continue;
    if (!(exp > atMs)) continue;
    if (latest == null || exp > latest) latest = exp;
  }
  return latest;
}

/// نقطة بداية المدة الجديدة.
export function renewalBaseMs(atMs, priorMs) {
  return priorMs != null && priorMs > atMs ? priorMs : atMs;
}

/// الأيام المتبقية اللي اتضافت (٠ لو مفيش مفتاح ساري).
export function carriedDays(atMs, priorMs) {
  if (priorMs == null || !(priorMs > atMs)) return 0;
  return Math.ceil((priorMs - atMs) / DAY_MS);
}

/// تاريخ انتهاء المفتاح الجديد بالمللي ثانية، أو null للمفتاح الدائم.
export function renewalExpiryMs(atMs, planDays, priorMs) {
  if (!planDays) return null;
  return renewalBaseMs(atMs, priorMs) + planDays * DAY_MS;
}
