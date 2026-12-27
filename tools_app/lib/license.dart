// منطق التراخيص في أداة الموبايل — **نسخة مطابقة** لـsrc/license_v2.mjs
// وsrc/license.mjs في السيرفر. أي تغيير في الفورمات لازم يتعمل في الاتنين.
//
// الفورمات (٩٣ بايت: ٢٩ payload + ٦٤ توقيع Ed25519):
//   [0..2] 'PHL' | [3] key_id=1 | [4] version=2 | [5] flags(1=دائم)
//   [6] كود الخطة | [7..9] serial | [10..13] nonce | [14..15] الإصدار
//   [16..18] الانتهاء | [19..28] هاش الجهاز | [29..92] التوقيع
//
// كود الاشتراك (REQ2) = هاش الجهاز (١٠ بايت) + كود الخطة + checksum = ١٢ بايت
// = ٢٠ حرف. مفيش nonce جواه: الكود ثابت لنفس (الجهاز + الخطة).
import 'dart:convert';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart';
import 'package:pointycastle/export.dart' as pc;

/// أبجدية Crockford base32 — نفس اللي في السيرفر بالحرف.
const String crockfordAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

class Plan {
  const Plan(this.code, this.key, this.label, this.days, this.price);

  final String code;
  final String key;
  final String label;
  final int days;
  final int price;

  bool get perpetual => days <= 0;
}

const Map<String, Plan> plans = <String, Plan>{
  'M': Plan('M', 'monthly', 'شهري', 30, 500),
  'Q': Plan('Q', 'quarterly', 'ربع سنوي', 90, 1500),
  'H': Plan('H', 'half_yearly', 'نصف سنوي', 180, 3000),
  'Y': Plan('Y', 'yearly', 'سنوي', 365, 6000),
  'P': Plan('P', 'perpetual', 'دائم', 0, 15000),
};

const int v2PayloadLen = 29;
const int v2SigLen = 64;
const int v2TotalLen = v2PayloadLen + v2SigLen;
const int v2Version = 2;
const int dayMs = 86400000;
const int reqBytes = 12;
const int legacyReqBytes = 14;

/// 2020-01-01 UTC — نفس EPOCH_MS في السيرفر.
final int epochMs = DateTime.utc(2020, 1, 1).millisecondsSinceEpoch;

class LicenseException implements Exception {
  const LicenseException(this.message);

  final String message;

  @override
  String toString() => message;
}

String normalizeKey(String text) => text
    .replaceAll(RegExp(r'[-_.\s]'), '')
    .toUpperCase()
    .replaceAll('I', '1')
    .replaceAll('L', '1')
    .replaceAll('O', '0');

String crockfordEncode(List<int> bytes) {
  var bits = 0;
  var val = 0;
  final out = StringBuffer();
  for (final b in bytes) {
    val = ((val << 8) | (b & 0xff)) & 0xffffffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out.write(crockfordAlphabet[(val >> bits) & 31]);
    }
  }
  if (bits > 0) out.write(crockfordAlphabet[(val << (5 - bits)) & 31]);
  return out.toString();
}

Uint8List? crockfordDecode(String text) {
  final t = normalizeKey(text);
  var bits = 0;
  var val = 0;
  final out = <int>[];
  for (final ch in t.split('')) {
    final i = crockfordAlphabet.indexOf(ch);
    if (i < 0) return null;
    val = ((val << 5) | i) & 0xffffffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.add((val >> bits) & 0xff);
    }
  }
  return Uint8List.fromList(out);
}

int reqChecksum(Uint8List bytes, int length) =>
    pc.SHA256Digest().process(Uint8List.sublistView(bytes, 0, length - 1))[0];

String deviceCodeOf(List<int> hashBytes) {
  final text = crockfordEncode(hashBytes);
  final groups = <String>[];
  for (var i = 0; i < text.length; i += 4) {
    groups.add(text.substring(i, i + 4 > text.length ? text.length : i + 4));
  }
  return 'DC1-${groups.join('-')}';
}

/// بصمة خام → ١٠ بايت (نفس deviceHash في السيرفر).
Uint8List deviceHashOf(String fingerprint) => Uint8List.sublistView(
      pc.SHA256Digest().process(Uint8List.fromList(utf8.encode(fingerprint))),
      0,
      10,
    );

/// كود اشتراك (REQ2) من هاش جهاز + خطة — للتجربة والفحص الذاتي.
String buildRequest(List<int> deviceHashBytes, String planCode) {
  if (!plans.containsKey(planCode)) {
    throw LicenseException('خطة غير معروفة: $planCode');
  }
  final raw = Uint8List(reqBytes);
  raw.setRange(0, 10, deviceHashBytes);
  raw[10] = planCode.codeUnitAt(0);
  raw[11] = reqChecksum(raw, reqBytes);
  final text = crockfordEncode(raw);
  final groups = <String>[];
  for (var i = 0; i < text.length; i += 4) {
    groups.add(text.substring(i, i + 4 > text.length ? text.length : i + 4));
  }
  return 'REQ2-${groups.join('-')}';
}

class RequestInfo {
  const RequestInfo({
    required this.deviceHash,
    required this.plan,
    required this.legacy,
    required this.code,
  });

  final Uint8List deviceHash;
  final Plan plan;
  final bool legacy;
  final String code;

  String get deviceCode => deviceCodeOf(deviceHash);
}

RequestInfo parseRequest(String text) {
  final source = text.toUpperCase().trim();
  final legacy = source.startsWith('REQ1');
  final length = legacy ? legacyReqBytes : reqBytes;
  final body = source
      .replaceFirst(RegExp(r'^REQ[12]-?'), '')
      .replaceAll(RegExp(r'[-\s]'), '');
  final raw = crockfordDecode(body);
  if (raw == null || raw.length < length) {
    throw const LicenseException('كود الاشتراك مش مكتمل');
  }
  final bytes = Uint8List.sublistView(raw, 0, length);
  if (reqChecksum(bytes, length) != bytes[length - 1]) {
    throw const LicenseException('كود الاشتراك فيه غلط — اتأكد من الحروف');
  }
  final plan = plans[String.fromCharCode(bytes[10])];
  if (plan == null) {
    throw const LicenseException('الخطة اللي في الكود مش معروفة');
  }
  return RequestInfo(
    deviceHash: Uint8List.fromList(bytes.sublist(0, 10)),
    plan: plan,
    legacy: legacy,
    code: source,
  );
}

int dayIndex(int ms) => ((ms - epochMs) / dayMs).floor();

String dayToIso(int idx) =>
    DateTime.fromMillisecondsSinceEpoch(epochMs + idx * dayMs, isUtc: true)
        .toIso8601String()
        .substring(0, 10);

/// الـpayload بالبايت — نفس buildPayload في السيرفر.
Uint8List buildPayload({
  required List<int> deviceHashBytes,
  required String planCode,
  required int serial,
  required List<int> nonce,
  required int issuedAtMs,
  int? expiresAtMs,
}) {
  final payload = Uint8List(v2PayloadLen);
  payload[0] = 0x50; // P
  payload[1] = 0x48; // H
  payload[2] = 0x4c; // L
  payload[3] = 1;
  payload[4] = v2Version;
  payload[5] = planCode == 'P' ? 1 : 0;
  payload[6] = planCode.codeUnitAt(0);
  payload[7] = (serial >> 16) & 0xff;
  payload[8] = (serial >> 8) & 0xff;
  payload[9] = serial & 0xff;
  payload.setRange(10, 14, nonce);
  final iss = dayIndex(issuedAtMs);
  payload[14] = (iss >> 8) & 0xff;
  payload[15] = iss & 0xff;
  final exp = expiresAtMs == null ? 0xffffff : dayIndex(expiresAtMs);
  payload[16] = (exp >> 16) & 0xff;
  payload[17] = (exp >> 8) & 0xff;
  payload[18] = exp & 0xff;
  payload.setRange(19, 29, deviceHashBytes);
  return payload;
}

/// المفتاح الخاص (بذرة Ed25519) في الذاكرة بس — مش بيتحفظ على الجهاز.
class LicenseSigner {
  LicenseSigner({required List<int> seed, required this.publicKeyB64})
      : seed = Uint8List.fromList(seed) {
    if (this.seed.length != 32) {
      throw const LicenseException('بذرة المفتاح لازم تكون ٣٢ بايت');
    }
  }

  final Uint8List seed;
  final String publicKeyB64;

  Future<Uint8List> publicKeyBytes() async {
    final kp = await Ed25519().newKeyPairFromSeed(seed);
    final data = await kp.extract();
    return Uint8List.fromList(data.publicKey.bytes);
  }

  /// بيتأكد إن البذرة دي بتاعة المفتاح العام المدموج في التطبيق.
  Future<bool> matchesPublicKey() async {
    final pub = await publicKeyBytes();
    return base64.encode(pub) == publicKeyB64.trim();
  }

  /// بصمة قصيرة للمفتاح العام (أول ٤ بايت من SHA-256 بصيغة hex).
  ///
  /// بتظهر في رسالة الخطأ عشان نعرف الملف المشفّر بتاع أي زوج مفاتيح من غير
  /// ما حد يبعت العبارة السرية ولا المفتاح نفسه (المفتاح العام مش سر).
  static String fingerprintOf(List<int> publicKeyBytes) {
    final digest = pc.SHA256Digest().process(Uint8List.fromList(publicKeyBytes));
    return digest
        .sublist(0, 4)
        .map((int b) => b.toRadixString(16).padLeft(2, '0'))
        .join()
        .toUpperCase();
  }

  Future<String> publicKeyFingerprint() async =>
      fingerprintOf(await publicKeyBytes());

  static String fingerprintOfB64(String publicKeyB64) =>
      fingerprintOf(base64.decode(publicKeyB64.trim()));

  Future<String> issue({
    required List<int> deviceHashBytes,
    required String planCode,
    required int serial,
    required List<int> nonce,
    required int issuedAtMs,
    int? expiresAtMs,
  }) async {
    final payload = buildPayload(
      deviceHashBytes: deviceHashBytes,
      planCode: planCode,
      serial: serial,
      nonce: nonce,
      issuedAtMs: issuedAtMs,
      expiresAtMs: expiresAtMs,
    );
    final algo = Ed25519();
    final kp = await algo.newKeyPairFromSeed(seed);
    final sig = await algo.sign(payload, keyPair: kp);
    if (sig.bytes.length != v2SigLen) {
      throw const LicenseException('طول التوقيع غلط');
    }
    final raw = Uint8List(v2TotalLen)
      ..setRange(0, v2PayloadLen, payload)
      ..setRange(v2PayloadLen, v2TotalLen, sig.bytes);
    final text = crockfordEncode(raw);
    // فحص ذاتي قبل ما المفتاح يظهر على الشاشة.
    final data = await kp.extract();
    final ok = await algo.verify(
      payload,
      signature: Signature(sig.bytes, publicKey: data.publicKey),
    );
    if (!ok) throw const LicenseException('فحص التوقيع فشل — المفتاح مش هيتعرض');
    return text;
  }
}

/// فك تشفير ملف المفتاح الخاص (secrets/license-key.enc) بالعبارة السرية.
///
/// AES-256-GCM + scrypt — نفس صيغة scripts/encrypt-license-key.mjs.
class KeyBox {
  static Uint8List decrypt(String jsonText, String passphrase) {
    final Map<String, dynamic> box;
    try {
      box = jsonDecode(jsonText) as Map<String, dynamic>;
    } catch (_) {
      throw const LicenseException('ملف المفتاح مش مقروء');
    }
    if (box['kdf'] != 'scrypt' || box['cipher'] != 'aes-256-gcm') {
      throw const LicenseException('صيغة الملف المشفّر مش معروفة');
    }
    final salt = Uint8List.fromList(base64.decode(box['salt'] as String));
    final iv = Uint8List.fromList(base64.decode(box['iv'] as String));
    final tag = Uint8List.fromList(base64.decode(box['tag'] as String));
    final data = Uint8List.fromList(base64.decode(box['data'] as String));

    final scrypt = pc.Scrypt()
      ..init(pc.ScryptParameters(
        box['N'] as int,
        box['r'] as int,
        box['p'] as int,
        32,
        salt,
      ));
    final key = scrypt.process(Uint8List.fromList(utf8.encode(passphrase)));

    final gcm = pc.GCMBlockCipher(pc.AESEngine())
      ..init(
        false,
        pc.AEADParameters(pc.KeyParameter(key), 128, iv, Uint8List(0)),
      );
    final Uint8List plain;
    try {
      plain = gcm.process(Uint8List.fromList(<int>[...data, ...tag]));
    } catch (_) {
      throw const LicenseException('العبارة السرية غلط');
    }
    final text = utf8.decode(plain).trim();
    final Uint8List seed;
    try {
      seed = Uint8List.fromList(base64.decode(text));
    } catch (_) {
      throw const LicenseException('المفتاح اللي طلع مش مقروء');
    }
    if (seed.length != 32) {
      throw const LicenseException('المفتاح اللي طلع مش ٣٢ بايت');
    }
    return seed;
  }
}

/// المفتاح مقروء على شكل مجموعات ٨ حروف — أسهل في النقل والمراجعة.
String prettyKey(String text) {
  final groups = <String>[];
  for (var i = 0; i < text.length; i += 8) {
    groups.add(text.substring(i, i + 8 > text.length ? text.length : i + 8));
  }
  return groups.join('-');
}
