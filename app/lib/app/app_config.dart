/// إعدادات ثابتة على مستوى التطبيق — النسخة المحلية.
///
/// السيرفر على الشبكة المحلية، مش على النت. عنوانه في مكان واحد بس:
///   flutter build apk --release --dart-define=SERVER_URL=http://192.168.1.10:8787
/// أو من شاشة التفعيل (بحث على الشبكة أو إدخال يدوي).
import 'dart:io';

class AppConfig {
  const AppConfig._();

  /// العنوان الافتراضي على الأجهزة اللي السيرفر ممكن يبقى عليها فعلًا
  /// (ويندوز/لينكس: السيرفر المحلي شغال على نفس الجهاز).
  static const String _desktopDefaultBaseUrl = 'http://127.0.0.1:8787';

  /// العنوان اللي جاي من `--dart-define=SERVER_URL` (لو موجود).
  static const String _envBaseUrl = String.fromEnvironment('SERVER_URL');

  /// عنوان السيرفر الفعلي.
  ///
  /// **على الموبايل مفيش عنوان افتراضي**: 127.0.0.1 على التليفون معناها
  /// التليفون نفسه، فمستحيل يلاقي السيرفر — والخانة بتفضل فاضية والمستخدم
  /// بيكتب عنوان الكاشير أو بيختار من نتيجة البحث على الشبكة.
  static String get baseUrl {
    if (_envBaseUrl.isNotEmpty) return _envBaseUrl;
    if (Platform.isAndroid || Platform.isIOS) return '';
    return _desktopDefaultBaseUrl;
  }

  /// العنوان الافتراضي للعرض/الاختبار (بغض النظر عن نوع الجهاز).
  static const String desktopDefaultBaseUrl = _desktopDefaultBaseUrl;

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
