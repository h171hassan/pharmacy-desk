import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

/// حالة الترخيص المحفوظة على الجهاز.
///
/// القاعدة (قرار حسن): الجهاز يقدر يشتغل من غير السيرفر **٧ أيام كحد أقصى**
/// من آخر تحقق ناجح. أول ما يشوف السيرفر تاني، العدّاد يتصفّر.
class LocalLicenseState {
  const LocalLicenseState({
    required this.licensed,
    required this.verifiedAt,
    this.deviceCode = '',
    this.trialDaysLeft = 0,
    this.keyPrefix = '',
    this.requestCodes = const {},
    this.seenAt,
  });

  final bool licensed;
  final DateTime? verifiedAt;

  /// كود الجهاز (DC1) — **داخلي**: مش بيتعرض في أي شاشة، بيتحفظ للسجل بس.
  final String deviceCode;
  final int trialDaysLeft;
  final String keyPrefix;

  /// أعلى وقت اتشوف على الجهاز (high-water mark). لو ساعة الجهاز رجعت
  /// لورا بعد كده، ده تلاعب — والترخيص الأوفلاين بيتقفل بدل ما يفضل شغال.
  final DateTime? seenAt;

  /// سماحية فروق الساعة الصغيرة (توقيت الشبكة، السفر) — يومين.
  static const int clockToleranceDays = 2;

  /// هل ساعة الجهاز رجعت لورا بشكل مريب؟
  bool clockRolledBack(DateTime now) {
    final at = seenAt;
    if (at == null) return false;
    return now.isBefore(at.subtract(const Duration(days: clockToleranceDays)));
  }

  /// كود الاشتراك لكل مدة (`M`/`Q`/`H`/`Y`/`P` → REQ2-…).
  /// الكود ثابت لنفس (الجهاز + المدة)، فبيتحفظ عشان يفضل ظاهر لو الشبكة قطعت.
  final Map<String, String> requestCodes;

  static const int maxOfflineDays = 7;

  /// عدد الأيام اللي فاتت من آخر تحقق.
  int offlineDays(DateTime now) {
    final at = verifiedAt;
    if (at == null) return maxOfflineDays + 1;
    final diff = now.difference(at).inDays;
    return diff < 0 ? 0 : diff;
  }

  /// هل يسمح له يشتغل من غير سيرفر؟
  bool usableOffline(DateTime now) =>
      licensed &&
      verifiedAt != null &&
      !clockRolledBack(now) &&
      offlineDays(now) < maxOfflineDays;

  /// الأيام المتبقية قبل ما يقفل.
  int daysLeftOffline(DateTime now) {
    final left = maxOfflineDays - offlineDays(now);
    return left < 0 ? 0 : left;
  }

  Map<String, dynamic> toJson() => {
        'licensed': licensed,
        'verified_at': verifiedAt?.toIso8601String(),
        'device_code': deviceCode,
        'trial_days_left': trialDaysLeft,
        'key_prefix': keyPrefix,
        'request_codes': requestCodes,
        'seen_at': seenAt?.toIso8601String(),
      };

  static LocalLicenseState fromJson(Map<String, dynamic> json) => LocalLicenseState(
        licensed: json['licensed'] == true,
        verifiedAt: DateTime.tryParse((json['verified_at'] ?? '').toString()),
        deviceCode: (json['device_code'] ?? '').toString(),
        trialDaysLeft: (json['trial_days_left'] as num?)?.toInt() ?? 0,
        keyPrefix: (json['key_prefix'] ?? '').toString(),
        seenAt: DateTime.tryParse((json['seen_at'] ?? '').toString()),
        requestCodes: {
          for (final e in ((json['request_codes'] as Map?) ?? const {}).entries)
            e.key.toString(): e.value.toString(),
        },
      );
}

class LocalLicenseCache {
  const LocalLicenseCache._();

  static const String _key = 'local_license_state';

  static Future<LocalLicenseState?> read([SharedPreferences? prefs]) async {
    final p = prefs ?? await SharedPreferences.getInstance();
    final raw = p.getString(_key);
    if (raw == null || raw.isEmpty) return null;
    try {
      return LocalLicenseState.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return null;
    }
  }

  static Future<void> save(LocalLicenseState state, [SharedPreferences? prefs]) async {
    final p = prefs ?? await SharedPreferences.getInstance();
    await p.setString(_key, jsonEncode(state.toJson()));
  }

  /// بيتندّه بعد كل رد ناجح من `/api/local/license`.
  static Future<void> saveFromServer(
    Map<String, dynamic> body, {
    DateTime? now,
    SharedPreferences? prefs,
  }) async {
    final license = (body['license'] as Map?)?.cast<String, dynamic>();
    final trial = (body['trial'] as Map?)?.cast<String, dynamic>();
    final key = (license?['code'] ?? '').toString();
    // أكواد الاشتراك المحفوظة بتفضل زي ما هي — الرد ده مش بيجيبها.
    final previous = await read(prefs);
    await save(
      LocalLicenseState(
        licensed: body['licensed'] == true,
        verifiedAt: now ?? DateTime.now(),
        deviceCode: (body['device_code'] ?? '').toString(),
        trialDaysLeft: (trial?['days_left'] as num?)?.toInt() ?? 0,
        keyPrefix: key.isEmpty ? '' : (key.length > 12 ? key.substring(0, 12) : key),
        requestCodes: previous?.requestCodes ?? const {},
        seenAt: _maxTime(previous?.seenAt, now ?? DateTime.now()),
      ),
      prefs,
    );
  }

  static DateTime _maxTime(DateTime? a, DateTime b) => a == null || b.isAfter(a) ? b : a;

  /// بيندا كل مرة التطبيق يفتح: بيقدّم «أعلى وقت اتشوف» — عشان أي رجوع
  /// للساعة بعد كده يبان.
  static Future<void> touch({DateTime? now, SharedPreferences? prefs}) async {
    final current = await read(prefs);
    if (current == null) return;
    final at = now ?? DateTime.now();
    final next = _maxTime(current.seenAt, at);
    if (current.seenAt != null && next.isAtSameMomentAs(current.seenAt!)) return;
    await save(
      LocalLicenseState(
        licensed: current.licensed,
        verifiedAt: current.verifiedAt,
        deviceCode: current.deviceCode,
        trialDaysLeft: current.trialDaysLeft,
        keyPrefix: current.keyPrefix,
        requestCodes: current.requestCodes,
        seenAt: next,
      ),
      prefs,
    );
  }

  /// بيحفظ كود الاشتراك لمدة معيّنة عشان يفضل ظاهر من غير سيرفر.
  static Future<void> rememberRequestCode(
    String planCode,
    String code, [
    SharedPreferences? prefs,
  ]) async {
    if (planCode.isEmpty || code.isEmpty) return;
    final current = await read(prefs);
    final codes = <String, String>{...(current?.requestCodes ?? const {})};
    codes[planCode] = code;
    await save(
      LocalLicenseState(
        licensed: current?.licensed ?? false,
        verifiedAt: current?.verifiedAt,
        deviceCode: current?.deviceCode ?? '',
        trialDaysLeft: current?.trialDaysLeft ?? 0,
        keyPrefix: current?.keyPrefix ?? '',
        requestCodes: codes,
        seenAt: current?.seenAt,
      ),
      prefs,
    );
  }

  static Future<void> clear([SharedPreferences? prefs]) async {
    final p = prefs ?? await SharedPreferences.getInstance();
    await p.remove(_key);
  }
}
