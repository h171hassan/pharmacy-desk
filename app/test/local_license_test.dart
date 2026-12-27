import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/local_license.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('جهاز متحقق منه امبارح يشتغل أوفلاين', () {
    final now = DateTime(2026, 12, 26, 12);
    final state = LocalLicenseState(licensed: true, verifiedAt: now.subtract(const Duration(days: 1)));
    expect(state.usableOffline(now), isTrue);
    expect(state.daysLeftOffline(now), 6);
  });

  test('يوم ٧ بالظبط يقفل', () {
    final now = DateTime(2026, 12, 26, 12);
    final state = LocalLicenseState(licensed: true, verifiedAt: now.subtract(const Duration(days: 7)));
    expect(state.usableOffline(now), isFalse);
    expect(state.daysLeftOffline(now), 0);
  });

  test('جهاز مش مرخّص مايشتغلش حتى لو لسه متحقق منه', () {
    final now = DateTime(2026, 12, 26, 12);
    final state = LocalLicenseState(licensed: false, verifiedAt: now);
    expect(state.usableOffline(now), isFalse);
  });

  test('مفيش تحقق محفوظ = ممنوع', () {
    const state = LocalLicenseState(licensed: true, verifiedAt: null);
    expect(state.usableOffline(DateTime(2026, 12, 26)), isFalse);
  });

  test('رد السيرفر بيتحفظ وبيتصفّر العدّاد', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final before = DateTime(2026, 12, 1, 9);
    await LocalLicenseCache.saveFromServer({
      'licensed': true,
      'device_code': 'DC1-ZYJ6-PN07-R9Z3-N9XQ',
      'trial': {'days_left': 11},
      'license': {'code': 'OK'},
    }, now: before, prefs: prefs);

    final saved = await LocalLicenseCache.read(prefs);
    expect(saved, isNotNull);
    expect(saved!.licensed, isTrue);
    expect(saved.deviceCode, 'DC1-ZYJ6-PN07-R9Z3-N9XQ');
    expect(saved.trialDaysLeft, 11);
    expect(saved.usableOffline(before.add(const Duration(days: 6))), isTrue);

    // اتصال جديد بعد ١٠ أيام = عدّاد جديد من الصفر
    final later = before.add(const Duration(days: 10));
    await LocalLicenseCache.saveFromServer({'licensed': true, 'device_code': 'DC1-ZYJ6-PN07-R9Z3-N9XQ'}, now: later, prefs: prefs);
    final refreshed = await LocalLicenseCache.read(prefs);
    expect(refreshed!.usableOffline(later), isTrue);
    expect(refreshed.offlineDays(later), 0);
  });

  test('ساعة الجهاز رجعت لورا → الترخيص الأوفلاين يتقفل', () {
    final seen = DateTime(2026, 12, 26, 12);
    final state = LocalLicenseState(
      licensed: true,
      verifiedAt: seen,
      seenAt: seen,
    );
    // نفس اليوم: شغال
    expect(state.usableOffline(seen), isTrue);
    // رجّع الساعة ١٠ أيام لورا: ممنوع
    final rolled = seen.subtract(const Duration(days: 10));
    expect(state.clockRolledBack(rolled), isTrue);
    expect(state.usableOffline(rolled), isFalse);
    // فرق ساعة بسيط (توقيت شبكة) مسموح
    expect(state.usableOffline(seen.subtract(const Duration(hours: 5))), isTrue);
  });

  test('touch بيقدّم أعلى وقت اتشوف ومابيرجعوش لورا', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final day1 = DateTime(2026, 12, 20, 10);
    await LocalLicenseCache.saveFromServer(
        {'licensed': true, 'device_code': 'DC1-X', 'trial': {'days_left': 5}}, now: day1, prefs: prefs);
    await LocalLicenseCache.touch(now: DateTime(2026, 12, 24, 10), prefs: prefs);
    final s1 = await LocalLicenseCache.read(prefs);
    expect(s1!.seenAt, DateTime(2026, 12, 24, 10));
    // محاولة تقديم وقت أقدم ما تنزلش العلامة
    await LocalLicenseCache.touch(now: DateTime(2026, 12, 21, 10), prefs: prefs);
    final s2 = await LocalLicenseCache.read(prefs);
    expect(s2!.seenAt, DateTime(2026, 12, 24, 10));
  });
}
