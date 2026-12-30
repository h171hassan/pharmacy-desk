import 'package:flutter_test/flutter_test.dart';
import 'package:pharmadesk_tools/renewal.dart';
import 'package:pharmadesk_tools/store.dart';

/// (v1.1.0) التجديد المبكر: الأيام المتبقية على مفتاح ساري بتتضاف على المدة
/// الجديدة بدل ما تضيع، والمنتهي بيبدأ من النهاردة.
void main() {
  final now = DateTime(2026, 12, 30, 10);

  test('مفيش مفتاح سابق: المدة بتبدأ من النهاردة', () {
    final exp = renewalExpiry(now: now, planDays: 30);
    expect(exp, DateTime(2027, 1, 29, 10));
    expect(carriedDays(now: now), 0);
  });

  test('مفتاح ساري: البداية من تاريخ انتهائه (الأيام المتبقية بتتضاف)', () {
    final prior = now.add(const Duration(days: 10));
    final exp = renewalExpiry(now: now, planDays: 30, priorExpiry: prior);
    expect(exp, prior.add(const Duration(days: 30)));
    expect(carriedDays(now: now, priorExpiry: prior), 10);
  });

  test('مفتاح منتهي: البداية من النهاردة (مفيش أيام تتضاف)', () {
    final prior = now.subtract(const Duration(days: 5));
    final exp = renewalExpiry(now: now, planDays: 90, priorExpiry: prior);
    expect(exp, now.add(const Duration(days: 90)));
    expect(carriedDays(now: now, priorExpiry: prior), 0);
  });

  test('دائم: مفيش تاريخ انتهاء مهما كان اللي قبله', () {
    expect(renewalExpiry(now: now, planDays: 0, priorExpiry: now.add(const Duration(days: 9))), isNull);
  });

  test('الأيام المتبقية بتتقرب لفوق لو أقل من يوم', () {
    final prior = now.add(const Duration(hours: 5));
    expect(carriedDays(now: now, priorExpiry: prior), 1);
  });

  test('السجل بيرجّع آخر انتهاء للجهاز نفسه بس', () {
    final register = Register(<RegisterEntry>[
      RegisterEntry(
        serial: 1, pharmacy: 'أ', planCode: 'M', planLabel: 'شهري', price: 500,
        deviceCode: 'DC1-AAAA', requestCode: 'REQ2-1', issuedAt: '2026-12-01',
        expiresAt: '2027-01-15', perpetual: false, nonce: 'n1', key: 'k1',
        createdAt: '2026-12-01T00:00:00Z',
      ),
      RegisterEntry(
        serial: 2, pharmacy: 'ب', planCode: 'M', planLabel: 'شهري', price: 500,
        deviceCode: 'DC1-AAAA', requestCode: 'REQ2-2', issuedAt: '2026-12-20',
        expiresAt: '2027-02-10', perpetual: false, nonce: 'n2', key: 'k2',
        createdAt: '2026-12-20T00:00:00Z',
      ),
      RegisterEntry(
        serial: 3, pharmacy: 'ج', planCode: 'M', planLabel: 'شهري', price: 500,
        deviceCode: 'DC1-BBBB', requestCode: 'REQ2-3', issuedAt: '2026-12-25',
        expiresAt: '2027-03-01', perpetual: false, nonce: 'n3', key: 'k3',
        createdAt: '2026-12-25T00:00:00Z',
      ),
    ]);
    // سجل حديث فيه expiresAtMs: الدقة بالمللي ثانية بتغلب التاريخ.
    final precise = Register(<RegisterEntry>[
      ...register.entries,
      RegisterEntry(
        serial: 4, pharmacy: 'د', planCode: 'M', planLabel: 'شهري', price: 500,
        deviceCode: 'DC1-AAAA', requestCode: 'REQ2-4', issuedAt: '2026-12-28',
        expiresAt: '2027-01-28', expiresAtMs: DateTime(2027, 1, 28, 18, 30).millisecondsSinceEpoch,
        perpetual: false, nonce: 'n4', key: 'k4', createdAt: '2026-12-28T00:00:00Z',
      ),
    ]);
    expect(precise.latestExpiryFor('DC1-AAAA'), DateTime(2027, 1, 28, 18, 30));
    expect(register.latestExpiryFor('DC1-AAAA'), DateTime(2027, 2, 10));
    expect(register.latestExpiryFor('DC1-BBBB'), DateTime(2027, 3, 1));
    expect(register.latestExpiryFor('DC1-CCCC'), isNull);
  });
}
