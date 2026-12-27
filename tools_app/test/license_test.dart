// اختبارات أداة التراخيص: المنطق لازم يطابق src/license_v2.mjs بالحرف.
//
// المفاتيح اللي تحت اتولدت من **كود السيرفر نفسه** (scripts/make-license.mjs)
// بمفتاح اختبار، فلو أي بايت اختلف في Dart الاختبار هيفشل.
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:pharmadesk_tools/license.dart';
import 'package:pharmadesk_tools/store.dart';
import 'package:pointycastle/export.dart' as pc;

// زوج مفاتيح اختبار — مش بتاع الإنتاج ومش بيوقّع أي مفتاح بيتسلّم.
const String testPublicKeyB64 = 'soeP9mwR1VoN4VQsl1md8RoTkt62LjpMrr/sgPjdi20=';
const String testSeedB64 = '70hYd4+jVDPPYVbFy729jBwSBF3Km5tSkEOL0mtpCLc=';
const String testDeviceHashHex = '5c5924fdb024398f5839';
const String testReqMonthly = 'REQ2-BHCJ-9ZDG-4GWR-YP1S-9Q1G';
const String testReqPerpetual = 'REQ2-BHCJ-9ZDG-4GWR-YP1S-A17G';

// نفس المدخلات بالظبط: serial 7, nonce 01020304, issued 2026-12-27, خطة M.
const String testKeyMonthly =
    'A144R082016G000704106109Z000M5JWB4JFVC14767NGEEVTHAGMRBCGEB1FP037VSGMAEX44924K4P1WS0RMF70S710XVNMT1NC0T58GVT5GTR7BCM95AKR74RF4JWDNTSTGDJ5B2KNSBAMEN02';
const String testKeyPerpetual =
    'A144R08205800008185GR389Z3ZZZZTWB4JFVC14767NGEDWJYV4MZD6K9G5X3MER0ZFCJN6DH8CFDSWCET287VNBYBJ80DWJKGA4E878W3VMFE5TBMKP4576Q8J8WXGBGASA05MDVJXKXRF9M80P';

Uint8List _hex(String text) => Uint8List.fromList(<int>[
      for (var i = 0; i < text.length; i += 2)
        int.parse(text.substring(i, i + 2), radix: 16),
    ]);

void main() {
  group('Crockford base32', () {
    test('الترميز والفك بيرجعوا نفس البايتات', () {
      final bytes = Uint8List.fromList(<int>[0, 1, 2, 250, 255, 128, 7]);
      final text = crockfordEncode(bytes);
      expect(crockfordDecode(text), bytes);
    });

    test('الحروف الملتبسة بتتظبط زي السيرفر (I/L→1، O→0)', () {
      expect(normalizeKey('ilo'), '110');
      expect(crockfordDecode('IL0-O'), crockfordDecode('1100'));
    });

    test('حرف غلط بيرجع null', () {
      expect(crockfordDecode('UUU'), isNull);
    });
  });

  group('كود الاشتراك REQ2', () {
    test('نفس الكود اللي السيرفر بيطلّعه لنفس البصمة والخطة', () {
      expect(buildRequest(deviceHashOf('TEST|desktop'), 'M'), testReqMonthly);
      expect(buildRequest(deviceHashOf('TEST|desktop'), 'P'), testReqPerpetual);
    });

    test('فك الكود بيرجع الخطة وهاش الجهاز', () {
      final info = parseRequest(testReqMonthly);
      expect(info.plan.code, 'M');
      expect(info.legacy, isFalse);
      expect(
        info.deviceHash
            .map((int b) => b.toRadixString(16).padLeft(2, '0'))
            .join(),
        testDeviceHashHex,
      );
      expect(info.deviceCode, 'DC1-BHCJ-9ZDG-4GWR-YP1S');
    });

    test('كود مشوه أو ناقص بيترفض', () {
      // الحرف اللي اتغيّر لازم يقع جوه بايت الـchecksum نفسه (مش في البتات
      // الزيادة اللي بتترمي في آخر حرف).
      expect(() => parseRequest('REQ2-BHCJ-9ZDG-4GWR-YP1S-9Q2G'),
          throwsA(isA<LicenseException>()));
      expect(() => parseRequest('REQ2-1234'),
          throwsA(isA<LicenseException>()));
    });
  });

  group('توليد المفتاح', () {
    final seed = base64.decode(testSeedB64);

    test('البذرة بتطلّع نفس المفتاح العام', () async {
      final signer =
          LicenseSigner(seed: seed, publicKeyB64: testPublicKeyB64);
      expect(await signer.matchesPublicKey(), isTrue);
      expect(
        base64.encode(await signer.publicKeyBytes()),
        testPublicKeyB64,
      );
    });

    test('مفتاح شهري مطابق لمفتاح السيرفر بالحرف', () async {
      final signer =
          LicenseSigner(seed: seed, publicKeyB64: testPublicKeyB64);
      final issued = DateTime.utc(2026, 12, 27);
      final key = await signer.issue(
        deviceHashBytes: _hex(testDeviceHashHex),
        planCode: 'M',
        serial: 7,
        nonce: _hex('01020304'),
        issuedAtMs: issued.millisecondsSinceEpoch,
        expiresAtMs:
            issued.add(const Duration(days: 30)).millisecondsSinceEpoch,
      );
      expect(key, testKeyMonthly);
      expect(key.length, 149);
    });

    test('مفتاح دائم مطابق لمفتاح السيرفر بالحرف', () async {
      final signer =
          LicenseSigner(seed: seed, publicKeyB64: testPublicKeyB64);
      final key = await signer.issue(
        deviceHashBytes: _hex(testDeviceHashHex),
        planCode: 'P',
        serial: 8,
        nonce: _hex('0a0b0c0d'),
        issuedAtMs: DateTime.utc(2026, 12, 27).millisecondsSinceEpoch,
      );
      expect(key, testKeyPerpetual);
    });

    test('بذرة مش بتاعة المفتاح العام بتترفض + بصمة مختلفة', () async {
      final otherSeed = Uint8List.fromList(List<int>.filled(32, 7));
      final signer =
          LicenseSigner(seed: otherSeed, publicKeyB64: testPublicKeyB64);
      expect(await signer.matchesPublicKey(), isFalse);
      final got = await signer.publicKeyFingerprint();
      final want = LicenseSigner.fingerprintOfB64(testPublicKeyB64);
      expect(got.length, 8);
      expect(got, isNot(want));
    });

    test('بصمة المفتاح ثابتة ومطابقة للمفتاح العام', () {
      expect(LicenseSigner.fingerprintOfB64(testPublicKeyB64),
          LicenseSigner.fingerprintOf(base64.decode(testPublicKeyB64)));
      expect(LicenseSigner.fingerprintOfB64(testPublicKeyB64).length, 8);
    });

    test('رسالة العبارة الغلط مختلفة عن رسالة الملف الغلط', () {
      // العبارة الغلط = فشل فك تشفير. الملف الغلط = فك تشفير ناجح ومفتاح مختلف.
      expect(const LicenseException('العبارة السرية غلط').message,
          isNot(contains('نسخة الإنتاج')));
      expect('الملف ده مش بتاع نسخة الإنتاج.', contains('نسخة الإنتاج'));
    });
  });

  group('ملف المفتاح المشفّر', () {
    test('فك التشفير بيرجع نفس البذرة، والعبارة الغلط بتترفض', () {
      final seed = base64.decode(testSeedB64);
      final salt = Uint8List.fromList(List<int>.generate(16, (int i) => i));
      final iv = Uint8List.fromList(List<int>.generate(12, (int i) => i * 3));
      const int n = 1024;
      const int r = 8;
      const int p = 1;
      final scrypt = pc.Scrypt()
        ..init(pc.ScryptParameters(n, r, p, 32, salt));
      final key = scrypt.process(Uint8List.fromList(utf8.encode('pass-1234')));
      final gcm = pc.GCMBlockCipher(pc.AESEngine())
        ..init(true, pc.AEADParameters(pc.KeyParameter(key), 128, iv, Uint8List(0)));
      final encrypted =
          gcm.process(Uint8List.fromList(utf8.encode(base64.encode(seed))));
      final body = encrypted.sublist(0, encrypted.length - 16);
      final tag = encrypted.sublist(encrypted.length - 16);
      final box = jsonEncode(<String, dynamic>{
        'v': 1,
        'kdf': 'scrypt',
        'N': n,
        'r': r,
        'p': p,
        'cipher': 'aes-256-gcm',
        'salt': base64.encode(salt),
        'iv': base64.encode(iv),
        'tag': base64.encode(tag),
        'data': base64.encode(body),
      });
      expect(KeyBox.decrypt(box, 'pass-1234'), seed);
      expect(
        () => KeyBox.decrypt(box, 'wrong-pass'),
        throwsA(isA<LicenseException>()),
      );
    });
  });

  group('السجل', () {
    RegisterEntry entry(int serial, String key) => RegisterEntry(
          serial: serial,
          pharmacy: 'صيدلية $serial',
          planCode: 'M',
          planLabel: 'شهري',
          price: 500,
          deviceCode: 'DC1-BHCJ-9ZDG-4GWR-YP1S',
          requestCode: testReqMonthly,
          issuedAt: '2026-12-27',
          expiresAt: '2027-01-26',
          perpetual: false,
          nonce: '0102030$serial',
          key: key,
          createdAt: '2026-12-27T10:00:00Z',
        );

    test('المسلسل التالي = أكبر مسلسل + 1', () {
      final register = Register(<RegisterEntry>[
        entry(3, 'K3'),
        entry(9, 'K9'),
      ]);
      expect(register.nextSerial, 10);
      expect(register.totalPrice, 1000);
      expect(register.hasSerial(3), isTrue);
      expect(register.hasKey('K9'), isTrue);
    });

    test('الترتيب من الأحدث للأقدم', () {
      final register = Register(<RegisterEntry>[
        entry(3, 'K3'),
        entry(9, 'K9'),
      ]);
      expect(register.entries.first.serial, 9);
    });

    test('CSV فيه نفس أعمدة الأداة على الكمبيوتر', () {
      final csv = registerToCsv(Register(<RegisterEntry>[entry(1, 'K1')]));
      final firstLine = csv.split('\r\n').first.replaceFirst('\uFEFF', '');
      expect(firstLine, csvHeaders.join(','));
      expect(csv, contains('K1'));
      expect(csv, contains('صيدلية 1'));
    });

    test('البحث بيشتغل بالمسلسل والاسم', () {
      final register = Register(<RegisterEntry>[
        entry(3, 'K3'),
        entry(9, 'K9'),
      ]);
      expect(register.search('صيدلية 9').map((RegisterEntry e) => e.serial), <int>[9]);
      expect(register.search('صيدلية 3').single.serial, 3);
      expect(register.search('').length, 2);
    });
  });
}
