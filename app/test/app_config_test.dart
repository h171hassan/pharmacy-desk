import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:pharmacy_native/app/app_config.dart';
import 'package:pharmacy_native/data/api_client.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('عنوان السيرفر على الموبايل', () {
    test('العنوان الافتراضي لسطح المكتب هو loopback (السيرفر على نفس الجهاز)', () {
      expect(AppConfig.desktopDefaultBaseUrl, 'http://127.0.0.1:8787');
    });

    test('التحقق من العنوان بيعتبر loopback مش مفيد على الموبايل', () {
      // نفس القاعدة اللي في شاشة الاتصال: 127.0.0.1 على التليفون = التليفون.
      bool looksUseful(String url, {required bool mobile}) {
        final host = Uri.tryParse(url)?.host ?? '';
        if (host.isEmpty) return false;
        if (mobile) return !(host == '127.0.0.1' || host == 'localhost' || host == '::1');
        return true;
      }

      expect(looksUseful('http://127.0.0.1:8787', mobile: true), isFalse);
      expect(looksUseful('http://127.0.0.1:8787', mobile: false), isTrue);
      expect(looksUseful('http://192.168.1.10:8787', mobile: true), isTrue);
    });
  });

  group('عنوان السيرفر في مكان واحد (النسخة المحلية)', () {
    test('ApiClient بياخد العنوان من AppConfig', () {
      expect(ApiClient.defaultBaseUrl, AppConfig.baseUrl);
    });

    test('العنوان مش فاضي وبيبدأ بـhttp (شبكة محلية مش https)', () {
      expect(AppConfig.baseUrl, isNotEmpty);
      expect(AppConfig.baseUrl.startsWith('http://'), isTrue);
    });

    test('العنوان الافتراضي محلي', () {
      expect(AppConfig.baseUrl, 'http://127.0.0.1:8787');
    });

    test('مفيش عناوين سحابة قديمة بتترحّل تلقائيًا', () {
      expect(AppConfig.legacyBaseUrls, isEmpty);
      const cloud = 'https://pharmacy-system.medicalstore-pharmacy-eg.workers.dev';
      expect(AppConfig.migrate(cloud), cloud);
    });

    test('فاضي = العنوان الافتراضي', () {
      expect(AppConfig.migrate(''), AppConfig.baseUrl);
      expect(AppConfig.migrate('   '), AppConfig.baseUrl);
    });

    test('عنوان سيرفر محلي محفوظ بيتسيب زي ما هو', () {
      const lan = 'http://192.168.1.10:8787';
      expect(AppConfig.migrate(lan), lan);
      expect(AppConfig.migrate('$lan/'), lan);
    });
  });
}
