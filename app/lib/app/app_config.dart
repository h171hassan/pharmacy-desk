/// إعدادات ثابتة على مستوى التطبيق — النسخة المحلية.
///
/// السيرفر على الشبكة المحلية، مش على النت. عنوانه في مكان واحد بس:
///   flutter build apk --release --dart-define=SERVER_URL=http://192.168.1.10:8787
/// أو من شاشة التفعيل (بحث على الشبكة أو إدخال يدوي).
class AppConfig {
  const AppConfig._();

  /// القيمة الافتراضية لو مفيش `--dart-define=SERVER_URL`.
  static const String _defaultBaseUrl = 'http://127.0.0.1:8787';

  /// عنوان السيرفر الفعلي (من الـdart-define أو الافتراضي).
  static const String baseUrl =
      String.fromEnvironment('SERVER_URL', defaultValue: _defaultBaseUrl);

  /// عناوين قديمة اتخزنت على أجهزة قبل كده.
  ///
  /// لو الجهاز محفوظ عليه واحد منها، بنحدّثه للعنوان الحالي تلقائيًا عند التشغيل؛
  /// أي عنوان تاني (سيرفر خاص بالعميل مثلًا) بنسيبه زي ما هو.
  static const List<String> legacyBaseUrls = [];

  /// هل العنوان ده قديم ومحتاج تحديث؟
  static bool isLegacy(String url) {
    final value = url.trim().replaceAll(RegExp(r'/+$'), '');
    if (value.isEmpty) return true;
    for (final old in legacyBaseUrls) {
      if (value == old.replaceAll(RegExp(r'/+$'), '')) return true;
    }
    return false;
  }

  /// العنوان اللي التطبيق يستخدمه بدل العنوان المحفوظ (لو قديم).
  static String migrate(String savedUrl) {
    final value = savedUrl.trim();
    if (value.isEmpty || isLegacy(value)) return baseUrl;
    // عنوان السيرفر من غير شرطة في الآخر، عشان المسارات ماتبقاش //api/...
    return value.replaceAll(RegExp(r'/+$'), '');
  }
}
