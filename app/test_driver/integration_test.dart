// الـdriver بتاع integration_test: بيحفظ لقطات الشاشة اللي الاختبار بياخدها
// على جهاز الرانر (مجلد screenshots/ جوه app/).
import 'dart:io';

import 'package:integration_test/integration_test_driver_extended.dart';

Future<void> main() async {
  await integrationDriver(
    onScreenshot: (String name, List<int> bytes, [Map<String, Object?>? args]) async {
      final dir = Directory('screenshots')..createSync(recursive: true);
      final file = File('${dir.path}/$name.png')..writeAsBytesSync(bytes);
      // ignore: avoid_print
      print('screenshot: ${file.path} (${bytes.length} bytes)');
      return true;
    },
  );
}
