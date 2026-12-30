// (بند ٧ v1.2.8) اكتشاف السيرفر من جوه التطبيق على المحاكي نفسه.
//
// حسن شاف «مفيش سيرفر رد على الشبكة» على محاكي arm32 قديم (API 24) والسيرفر
// شغال والـping بيرد. الاختبار ده بيشغّل نفس كود الاكتشاف اللي شاشة الدخول
// بتستخدمه (`ServerDiscovery.findAll`) على المحاكي، وبيسجّل كل عنوان اتلقى
// وبكام ثانية — عشان نعرف السبب بعينه مش بالتخمين.
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/data/server_discovery.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('الاكتشاف بيلاقي سيرفر PharmaDesk على 10.0.2.2:8787', (tester) async {
    // ١) العناوين المعروفة بس (مضيف المحاكي + البوابة) — ده اللي اتضاف في v1.2.8.
    final sw = Stopwatch()..start();
    final knownOnly = await ServerDiscovery.findAll(
      timeout: const Duration(seconds: 4),
      scanSubnet: false,
    );
    sw.stop();
    debugPrint('DISC known-only: ${sw.elapsedMilliseconds}ms -> ${knownOnly.map((s) => s.url).toList()}');

    // ٢) الاكتشاف الكامل زي ما الشاشة بتناديه.
    final sw2 = Stopwatch()..start();
    final all = await ServerDiscovery.findAll();
    sw2.stop();
    debugPrint('DISC full: ${sw2.elapsedMilliseconds}ms -> ${all.map((s) => s.url).toList()}');

    expect(
      all.map((s) => s.url),
      contains('http://10.0.2.2:8787'),
      reason: 'الاكتشاف ما لقاش السيرفر. المعروف-بس: ${knownOnly.map((s) => s.url).toList()}',
    );
  });
}
