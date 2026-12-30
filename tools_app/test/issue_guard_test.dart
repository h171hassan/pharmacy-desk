import 'package:flutter_test/flutter_test.dart';
import 'package:pharmadesk_tools/store.dart';

/// (v1.1.0) «مفيش مفتاح يتكرر»: السجل تراكمي، فأي مفتاح أو nonce اتسجل قبل
/// كده بيترفض قبل ما يتسجل تاني.
void main() {
  RegisterEntry entry({int serial = 1, String key = 'KEY-1', String nonce = 'n1'}) =>
      RegisterEntry(
        serial: serial,
        pharmacy: 'صيدلية النور',
        planCode: 'M',
        planLabel: 'شهري',
        price: 500,
        deviceCode: 'DC1-AAAA',
        requestCode: 'REQ2-1',
        issuedAt: '2026-12-30',
        expiresAt: '2027-01-29',
        perpetual: false,
        nonce: nonce,
        key: key,
        createdAt: '2026-12-30T00:00:00Z',
      );

  test('إصدار جديد على سجل فاضي بيعدي', () {
    expect(duplicateIssueError(Register.empty, 'KEY-NEW', 'nnew'), isNull);
  });

  test('مفتاح موجود في السجل بيترفض', () {
    final register = Register(<RegisterEntry>[entry()]);
    final error = duplicateIssueError(register, 'KEY-1', 'nnew');
    expect(error, isNotNull);
    expect(error, contains('مفتاح مطابق للسجل'));
  });

  test('nonce مستخدم قبل كده بيترفض حتى لو المفتاح جديد', () {
    final register = Register(<RegisterEntry>[entry()]);
    final error = duplicateIssueError(register, 'KEY-NEW', 'n1');
    expect(error, isNotNull);
    expect(error, contains('nonce'));
  });

  test('مفتاح ونفس الـnonce لجهاز تاني: الـnonce بيمنع التكرار', () {
    final register = Register(<RegisterEntry>[entry(serial: 7, key: 'KEY-7', nonce: 'abc123')]);
    expect(duplicateIssueError(register, 'KEY-OTHER', 'abc123'), isNotNull);
    expect(duplicateIssueError(register, 'KEY-OTHER', 'zzz999'), isNull);
  });
}
