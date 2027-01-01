import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/app/startup_router.dart';

/// (v1.3.7) بند ١/١١: التشغيل البارد أوفلاين بجلسة محفوظة لازم يفتح وضع
/// أوفلاين، مش شاشة الاتصال.
///
/// السبب اللي اتصلح: التفعيل المحلي كان بيتحسب من `licenseJson` (مسار
/// التفعيل السحابي) بس. النسخة المحلية بتحفظ الترخيص في LocalLicenseCache،
/// والجهاز اللي على تجربة `licensed` فيه false — فكان بيتعامل كأنه «مش مفعّل».
void main() {
  group('التفعيل المحلي', () {
    test('licenseJson موجود = مفعّل', () {
      expect(
        StartupRouter.hasOfflineActivation(hasLicenseJson: true, hasCachedLicense: false),
        isTrue,
      );
    });

    test('ترخيص محفوظ في الكاش (حتى تجربة) = مفعّل', () {
      expect(
        StartupRouter.hasOfflineActivation(hasLicenseJson: false, hasCachedLicense: true),
        isTrue,
      );
    });

    test('مفيش أي ترخيص = مش مفعّل', () {
      expect(
        StartupRouter.hasOfflineActivation(hasLicenseJson: false, hasCachedLicense: false),
        isFalse,
      );
    });
  });

  group('قرار أول شاشة أوفلاين', () {
    test('أوفلاين + جلسة محفوظة = الرئيسية', () {
      expect(
        StartupRouter.decide(
          hasLocalActivation: true,
          hasSession: true,
          license: null,
          serverReachable: false,
        ),
        StartupScreen.home,
      );
    });

    test('أوفلاين + مفيش جلسة = الدخول (مش الاتصال)', () {
      expect(
        StartupRouter.decide(
          hasLocalActivation: true,
          hasSession: false,
          license: null,
          serverReachable: false,
        ),
        StartupScreen.login,
      );
    });

    test('مفيش تفعيل أصلاً = التفعيل', () {
      expect(
        StartupRouter.decide(
          hasLocalActivation: false,
          hasSession: true,
          license: null,
          serverReachable: false,
        ),
        StartupScreen.activation,
      );
    });
  });
}
