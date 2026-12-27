import '../app/i18n.dart';

/// خطة ترخيص واحدة زي ما بتتعرض على شاشة القفل وشاشة الترخيص.
///
/// الكروت الخمسة والأسعار بتيجي من السيرفر (`/api/local/license/plans`) عشان
/// الأسعار تفضل في مكان واحد (`PLANS` في `src/license_v2.mjs`)، وفيها قائمة
/// افتراضية شغالة لو السيرفر مش راد.
class LockPlan {
  const LockPlan({
    required this.code,
    required this.label,
    required this.price,
    required this.days,
  });

  final String code;
  final String label;
  final int price;
  final int days;

  bool get perpetual => days <= 0;

  /// الخطط الافتراضية — بتتبني كل مرة عشان لو اللغة اتغيّرت الأسماء تتترجم.
  static List<LockPlan> get defaults => [
    LockPlan(code: 'M', label: tr('شهري'), price: 500, days: 30),
    LockPlan(code: 'Q', label: tr('ربع سنوي'), price: 1500, days: 90),
    LockPlan(code: 'H', label: tr('نصف سنوي'), price: 3000, days: 180),
    LockPlan(code: 'Y', label: tr('سنوي'), price: 6000, days: 365),
    LockPlan(code: 'P', label: tr('دائم'), price: 15000, days: 0),
  ];

  static LockPlan? fromJson(Map<String, dynamic> json) {
    final code = (json['code'] ?? '').toString();
    final label = (json['label'] ?? '').toString();
    if (code.isEmpty || label.isEmpty) return null;
    return LockPlan(
      code: code,
      label: label,
      price: (json['price'] as num?)?.toInt() ?? 0,
      days: (json['days'] as num?)?.toInt() ?? 0,
    );
  }

  /// بيقرا رد `/api/local/license/plans`. بيرجّع `null` لو الرد فاضي/غلط.
  static List<LockPlan>? parsePlans(Map<String, dynamic> body) {
    final list = (body['plans'] as List?) ?? const [];
    final parsed = <LockPlan>[];
    for (final item in list) {
      final plan = fromJson((item as Map).cast<String, dynamic>());
      if (plan != null) parsed.add(plan);
    }
    return parsed.isEmpty ? null : parsed;
  }

  /// اسم الخطة من مفتاحها الإنجليزي (`monthly`…) زي ما السيرفر بيرجّعه.
  static String labelForKey(String key) {
    switch (key) {
      case 'monthly':
        return tr('شهري');
      case 'quarterly':
        return tr('ربع سنوي');
      case 'half_yearly':
        return tr('نصف سنوي');
      case 'yearly':
        return tr('سنوي');
      case 'perpetual':
        return tr('دائم');
      default:
        return '';
    }
  }

  /// كود الخطة (M/Q/H/Y/P) من مفتاحها (`monthly`…) — بيستخدم في شاشة الترخيص
  /// عشان تعرف تعرض كود الاشتراك للمدة اللي شغال عليها.
  static String codeForKey(String key) {
    switch (key) {
      case 'monthly':
        return 'M';
      case 'quarterly':
        return 'Q';
      case 'half_yearly':
        return 'H';
      case 'yearly':
        return 'Y';
      case 'perpetual':
        return 'P';
      default:
        return '';
    }
  }
}
