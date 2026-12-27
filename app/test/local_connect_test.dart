import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/screens/local_connect_screen.dart';

/// عنوان السيرفر في النسخة المحلية: المستخدم بيكتب «192.168.1.10» أو
/// «192.168.1.10:9000» أو العنوان كامل — والتطبيق يكمّله.
void main() {
  group('normalize server address', () {
    test('host only gets http and the default port', () {
      expect(LocalConnectScreen.normalize('192.168.1.10'), 'http://192.168.1.10:8787');
    });
    test('host with a custom port keeps it', () {
      expect(LocalConnectScreen.normalize('192.168.1.10:9000'), 'http://192.168.1.10:9000');
    });
    test('full url stays as it is', () {
      expect(LocalConnectScreen.normalize('http://192.168.1.10:8787'), 'http://192.168.1.10:8787');
    });
    test('spaces are trimmed', () {
      expect(LocalConnectScreen.normalize('  192.168.1.10:8787 '), 'http://192.168.1.10:8787');
    });
    test('empty stays empty', () {
      expect(LocalConnectScreen.normalize('   '), '');
    });
    test('loopback on the cashier PC is a valid address', () {
      expect(LocalConnectScreen.normalize('127.0.0.1:8787'), 'http://127.0.0.1:8787');
    });
  });
}
