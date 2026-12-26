// =====================================================================
//  PHL1 — license verification for "Pharmacy Management — Local Edition"
//  Pure Dart, no third-party packages. Works on Flutter Windows/Android.
//
//  Usage (see the end of the file for a full example):
//      final r = verifyLicense(licenseText, fingerprint: deviceFingerprint);
//      if (r.ok) { /* unlocked */ } else { /* show lock screen + device code */ }
//
//  Keep kPublicKeyB64 and the whole file identical to this reference.
// =====================================================================
import 'dart:convert';
import 'dart:typed_data';

/// Public key for key_id 1. Not secret: it ships inside the app.
const String kPublicKeyB64 = '6BAoQuR50JTGhYS9EcLOlACmX9h+fzro9pZ2y4/Ewy0=';

const int kPayloadLen = 21;
const int kSigLen = 64;
const int kLicLen = kPayloadLen + kSigLen; // 85
const int kDeviceHashLen = 10;
const int kFormatVersion = 1;
const int kFlagPerpetual = 1;
const int kFlagLocalEdition = 2;

/// Epoch used by the payload's issue date (days since 2020-01-01 UTC).
final DateTime kEpoch = DateTime.utc(2020, 1, 1);

// ---------------------------------------------------------------------
//  Result types
// ---------------------------------------------------------------------

class LicenseInfo {
  final int keyId;
  final int formatVersion;
  final int flags;
  final int serial;
  final bool perpetual;
  final bool localEdition;
  final DateTime issuedOn;
  final Uint8List deviceHash;

  const LicenseInfo({
    required this.keyId,
    required this.formatVersion,
    required this.flags,
    required this.serial,
    required this.perpetual,
    required this.localEdition,
    required this.issuedOn,
    required this.deviceHash,
  });

  /// True when the license is permanent (no expiry date) — the only kind
  /// issued for the local edition today.
  bool get hasExpiry => !perpetual;

  @override
  String toString() => 'LicenseInfo(serial=$serial, perpetual=$perpetual, '
      'issued=${issuedOn.toIso8601String().split('T').first})';
}

class LicenseCheck {
  /// true only when the signature is valid AND the license belongs to
  /// this device AND the format is understood.
  final bool ok;

  /// Machine-readable reason, 'OK' when [ok] is true.
  /// BAD_LENGTH | INVALID_CHARS | BAD_MAGIC | UNSUPPORTED_VERSION |
  /// UNKNOWN_KEY_ID | BAD_SIGNATURE | DEVICE_MISMATCH | EXPIRED | NOT_PERPETUAL
  final String reason;

  final LicenseInfo? info;

  const LicenseCheck(this.ok, this.reason, [this.info]);
}

// ---------------------------------------------------------------------
//  Public API
// ---------------------------------------------------------------------

/// Builds the fingerprint the app must produce. Change NOTHING here without
/// updating the license tool and every issued license.
///
/// Windows : 'WINDOWS|<MachineGuid>|<system volume serial>|local'
/// Android : 'ANDROID|<ANDROID_ID>|<brand>|<model>|local'
/// The fingerprint must be stable across restarts and app updates.
Uint8List deviceHashFromFingerprint(String fingerprint) {
  final digest = _sha256(Uint8List.fromList(utf8.encode(fingerprint)));
  return Uint8List.sublistView(digest, 0, kDeviceHashLen);
}

/// The short code the app shows to the pharmacy so it can be sent to the
/// license tool. Example: DC1-ZYJ6-PN07-R9Z3-N9XQ
String deviceCodeFromFingerprint(String fingerprint) {
  final h = deviceHashFromFingerprint(fingerprint);
  final s = crockfordEncode(h);
  final parts = <String>[];
  for (var i = 0; i < s.length; i += 4) {
    parts.add(s.substring(i, i + 4 > s.length ? s.length : i + 4));
  }
  return 'DC1-${parts.join('-')}';
}

/// Verifies a license string against the running device.
///
/// [licenseText] is what the pharmacy pasted (dashes/spaces/case do not matter).
/// [fingerprint] is the same string [deviceCodeFromFingerprint] was given.
LicenseCheck verifyLicense(String licenseText, {required String fingerprint}) {
  return verifyLicenseForDeviceHash(licenseText, deviceHashFromFingerprint(fingerprint));
}

LicenseCheck verifyLicenseForDeviceHash(String licenseText, Uint8List deviceHash) {
  final Uint8List bin;
  try {
    bin = crockfordDecode(licenseText);
  } on FormatException catch (e) {
    return LicenseCheck(false, e.message == 'chars' ? 'INVALID_CHARS' : 'BAD_LENGTH');
  }
  if (bin.length != kLicLen) return const LicenseCheck(false, 'BAD_LENGTH');
  if (bin[0] != 0x50 || bin[1] != 0x48 || bin[2] != 0x4C) {
    return const LicenseCheck(false, 'BAD_MAGIC');
  }
  final keyId = bin[3];
  if (keyId != 1) return const LicenseCheck(false, 'UNKNOWN_KEY_ID');
  if (bin[4] != kFormatVersion) return const LicenseCheck(false, 'UNSUPPORTED_VERSION');

  final payload = Uint8List.sublistView(bin, 0, kPayloadLen);
  final signature = Uint8List.sublistView(bin, kPayloadLen, kLicLen);
  final publicKey = base64.decode(kPublicKeyB64);

  if (!_ed25519Verify(payload, signature, publicKey)) {
    return const LicenseCheck(false, 'BAD_SIGNATURE');
  }

  final info = _readPayload(payload);
  if (!_constantTimeEquals(info.deviceHash, deviceHash)) {
    return LicenseCheck(false, 'DEVICE_MISMATCH', info);
  }
  if (info.hasExpiry) return LicenseCheck(false, 'NOT_PERPETUAL', info);
  return LicenseCheck(true, 'OK', info);
}

// ---------------------------------------------------------------------
//  Payload
// ---------------------------------------------------------------------

LicenseInfo _readPayload(Uint8List p) {
  final days = (p[6] << 8) | p[7];
  return LicenseInfo(
    keyId: p[3],
    formatVersion: p[4],
    flags: p[5],
    serial: (p[18] << 16) | (p[19] << 8) | p[20],
    perpetual: (p[5] & kFlagPerpetual) != 0,
    localEdition: (p[5] & kFlagLocalEdition) != 0,
    issuedOn: kEpoch.add(Duration(days: days)),
    deviceHash: Uint8List.sublistView(p, 8, 18),
  );
}

bool _constantTimeEquals(List<int> a, List<int> b) {
  if (a.length != b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff == 0;
}

// ---------------------------------------------------------------------
//  Crockford base32 (no I, L, O, U)
// ---------------------------------------------------------------------

const String _alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

String crockfordEncode(List<int> bytes) {
  final out = StringBuffer();
  var bits = 0, val = 0;
  for (final b in bytes) {
    val = (val << 8) | (b & 0xFF);
    bits += 8;
    while (bits >= 5) {
      out.write(_alphabet[(val >> (bits - 5)) & 31]);
      bits -= 5;
      val &= (1 << bits) - 1;
    }
  }
  if (bits > 0) out.write(_alphabet[(val << (5 - bits)) & 31]);
  return out.toString();
}

Uint8List crockfordDecode(String text) {
  final clean = <int>[];
  for (final rune in text.toUpperCase().codeUnits) {
    final c = String.fromCharCode(rune);
    if (c == '-' || c == ' ' || c == '_' || c == '.' || c == '\n' || c == '\r' || c == '\t') {
      continue;
    }
    var v = _alphabet.indexOf(c);
    if (v < 0) {
      if (c == 'I' || c == 'L') v = 1;
      else if (c == 'O') v = 0;
      else throw const FormatException('chars');
    }
    clean.add(v);
  }
  final out = <int>[];
  var bits = 0, val = 0;
  for (final v in clean) {
    val = (val << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.add((val >> (bits - 8)) & 0xFF);
      bits -= 8;
      val &= (1 << bits) - 1;
    }
  }
  if (bits >= 5) throw const FormatException('length');
  if (bits > 0 && val != 0) throw const FormatException('padding');
  return Uint8List.fromList(out);
}

// ---------------------------------------------------------------------
//  SHA-256 / SHA-512 (pure Dart, no packages)
// ---------------------------------------------------------------------

const List<int> _k256 = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

Uint8List _sha256(Uint8List msg) {
  final h = <int>[
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  final bitLen = msg.length * 8;
  final total = ((msg.length + 9 + 63) ~/ 64) * 64;
  final m = Uint8List(total)..setRange(0, msg.length, msg);
  m[msg.length] = 0x80;
  final bd = ByteData.sublistView(m);
  bd.setUint32(total - 4, bitLen & 0xFFFFFFFF);
  bd.setUint32(total - 8, (bitLen >> 32) & 0xFFFFFFFF);

  final w = List<int>.filled(64, 0);
  for (var off = 0; off < total; off += 64) {
    for (var i = 0; i < 16; i++) {
      w[i] = bd.getUint32(off + i * 4);
    }
    for (var i = 16; i < 64; i++) {
      final s0 = _rotr32(w[i - 15], 7) ^ _rotr32(w[i - 15], 18) ^ (w[i - 15] >> 3);
      final s1 = _rotr32(w[i - 2], 17) ^ _rotr32(w[i - 2], 19) ^ (w[i - 2] >> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & 0xFFFFFFFF;
    }
    var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (var i = 0; i < 64; i++) {
      final s1 = _rotr32(e, 6) ^ _rotr32(e, 11) ^ _rotr32(e, 25);
      final ch = (e & f) ^ ((~e) & g);
      final t1 = (hh + s1 + ch + _k256[i] + w[i]) & 0xFFFFFFFF;
      final s0 = _rotr32(a, 2) ^ _rotr32(a, 13) ^ _rotr32(a, 22);
      final maj = (a & b) ^ (a & c) ^ (b & c);
      final t2 = (s0 + maj) & 0xFFFFFFFF;
      hh = g; g = f; f = e; e = (d + t1) & 0xFFFFFFFF;
      d = c; c = b; b = a; a = (t1 + t2) & 0xFFFFFFFF;
    }
    h[0] = (h[0] + a) & 0xFFFFFFFF; h[1] = (h[1] + b) & 0xFFFFFFFF;
    h[2] = (h[2] + c) & 0xFFFFFFFF; h[3] = (h[3] + d) & 0xFFFFFFFF;
    h[4] = (h[4] + e) & 0xFFFFFFFF; h[5] = (h[5] + f) & 0xFFFFFFFF;
    h[6] = (h[6] + g) & 0xFFFFFFFF; h[7] = (h[7] + hh) & 0xFFFFFFFF;
  }
  final out = Uint8List(32);
  final ob = ByteData.sublistView(out);
  for (var i = 0; i < 8; i++) {
    ob.setUint32(i * 4, h[i]);
  }
  return out;
}

int _rotr32(int x, int n) => ((x >> n) | (x << (32 - n))) & 0xFFFFFFFF;

const List<int> _k512 = [
  0x428a2f98d728ae22, 0x7137449123ef65cd, 0xb5c0fbcfec4d3b2f, 0xe9b5dba58189dbbc,
  0x3956c25bf348b538, 0x59f111f1b605d019, 0x923f82a4af194f9b, 0xab1c5ed5da6d8118,
  0xd807aa98a3030242, 0x12835b0145706fbe, 0x243185be4ee4b28c, 0x550c7dc3d5ffb4e2,
  0x72be5d74f27b896f, 0x80deb1fe3b1696b1, 0x9bdc06a725c71235, 0xc19bf174cf692694,
  0xe49b69c19ef14ad2, 0xefbe4786384f25e3, 0x0fc19dc68b8cd5b5, 0x240ca1cc77ac9c65,
  0x2de92c6f592b0275, 0x4a7484aa6ea6e483, 0x5cb0a9dcbd41fbd4, 0x76f988da831153b5,
  0x983e5152ee66dfab, 0xa831c66d2db43210, 0xb00327c898fb213f, 0xbf597fc7beef0ee4,
  0xc6e00bf33da88fc2, 0xd5a79147930aa725, 0x06ca6351e003826f, 0x142929670a0e6e70,
  0x27b70a8546d22ffc, 0x2e1b21385c26c926, 0x4d2c6dfc5ac42aed, 0x53380d139d95b3df,
  0x650a73548baf63de, 0x766a0abb3c77b2a8, 0x81c2c92e47edaee6, 0x92722c851482353b,
  0xa2bfe8a14cf10364, 0xa81a664bbc423001, 0xc24b8b70d0f89791, 0xc76c51a30654be30,
  0xd192e819d6ef5218, 0xd69906245565a910, 0xf40e35855771202a, 0x106aa07032bbd1b8,
  0x19a4c116b8d2d0c8, 0x1e376c085141ab53, 0x2748774cdf8eeb99, 0x34b0bcb5e19b48a8,
  0x391c0cb3c5c95a63, 0x4ed8aa4ae3418acb, 0x5b9cca4f7763e373, 0x682e6ff3d6b2b8a3,
  0x748f82ee5defb2fc, 0x78a5636f43172f60, 0x84c87814a1f0ab72, 0x8cc702081a6439ec,
  0x90befffa23631e28, 0xa4506cebde82bde9, 0xbef9a3f7b2c67915, 0xc67178f2e372532b,
  0xca273eceea26619c, 0xd186b8c721c0c207, 0xeada7dd6cde0eb1e, 0xf57d4f7fee6ed178,
  0x06f067aa72176fba, 0x0a637dc5a2c898a6, 0x113f9804bef90dae, 0x1b710b35131c471b,
  0x28db77f523047d84, 0x32caab7b40c72493, 0x3c9ebe0a15c9bebc, 0x431d67c49c100d4c,
  0x4cc5d4becb3e42b6, 0x597f299cfc657e2a, 0x5fcb6fab3ad6faec, 0x6c44198c4a475817,
];

Uint8List _sha512(Uint8List msg) {
  final h = <int>[
    0x6a09e667f3bcc908, 0xbb67ae8584caa73b, 0x3c6ef372fe94f82b, 0xa54ff53a5f1d36f1,
    0x510e527fade682d1, 0x9b05688c2b3e6c1f, 0x1f83d9abfb41bd6b, 0x5be0cd19137e2179,
  ];
  final bitLen = msg.length * 8;
  final total = ((msg.length + 17 + 127) ~/ 128) * 128;
  final m = Uint8List(total)..setRange(0, msg.length, msg);
  m[msg.length] = 0x80;
  final bd = ByteData.sublistView(m);
  // 128-bit big-endian length; the high 64 bits stay 0 for our sizes.
  bd.setUint64(total - 8, bitLen);

  final w = List<int>.filled(80, 0);
  for (var off = 0; off < total; off += 128) {
    for (var i = 0; i < 16; i++) {
      w[i] = bd.getUint64(off + i * 8);
    }
    for (var i = 16; i < 80; i++) {
      final s0 = _rotr64(w[i - 15], 1) ^ _rotr64(w[i - 15], 8) ^ (w[i - 15] >>> 7);
      final s1 = _rotr64(w[i - 2], 19) ^ _rotr64(w[i - 2], 61) ^ (w[i - 2] >>> 6);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (var i = 0; i < 80; i++) {
      final s1 = _rotr64(e, 14) ^ _rotr64(e, 18) ^ _rotr64(e, 41);
      final ch = (e & f) ^ ((~e) & g);
      final t1 = hh + s1 + ch + _k512[i] + w[i];
      final s0 = _rotr64(a, 28) ^ _rotr64(a, 34) ^ _rotr64(a, 39);
      final maj = (a & b) ^ (a & c) ^ (b & c);
      final t2 = s0 + maj;
      hh = g; g = f; f = e; e = d + t1;
      d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d;
    h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  final out = Uint8List(64);
  final ob = ByteData.sublistView(out);
  for (var i = 0; i < 8; i++) {
    ob.setUint64(i * 8, h[i]);
  }
  return out;
}

int _rotr64(int x, int n) => (x >>> n) | (x << (64 - n));

// ---------------------------------------------------------------------
//  Ed25519 signature verification (RFC 8032), pure Dart
// ---------------------------------------------------------------------

final BigInt _p = (BigInt.one << 255) - BigInt.from(19);
final BigInt _L = (BigInt.one << 252) + BigInt.parse('27742317777372353535851937790883648493');
final BigInt _d = _mod(BigInt.from(-121665) * BigInt.from(121666).modInverse(_p));
final BigInt _sqrtM1 = BigInt.two.modPow((_p - BigInt.one) ~/ BigInt.from(4), _p);

BigInt _mod(BigInt x) {
  final r = x % _p;
  return r.isNegative ? r + _p : r;
}

class _Point {
  final BigInt x, y, z, t;
  const _Point(this.x, this.y, this.z, this.t);
}

_Point _identity() => _Point(BigInt.zero, BigInt.one, BigInt.one, BigInt.zero);

final _Point _basePoint = () {
  final bx = BigInt.parse('15112221349535400772501151409588531511454012693041857206046113283949847762202');
  final by = BigInt.parse('46316835694926478169428394003475163141307993866256225615783033603165251855960');
  return _Point(bx, by, BigInt.one, _mod(bx * by));
}();

_Point _add(_Point p, _Point q) {
  final a = _mod((p.y - p.x) * (q.y - q.x));
  final b = _mod((p.y + p.x) * (q.y + q.x));
  final c = _mod(p.t * BigInt.two * _d * q.t);
  final dd = _mod(p.z * BigInt.two * q.z);
  final e = _mod(b - a);
  final f = _mod(dd - c);
  final g = _mod(dd + c);
  final h = _mod(b + a);
  return _Point(_mod(e * f), _mod(g * h), _mod(f * g), _mod(e * h));
}

_Point _double(_Point p) {
  final a = _mod(p.x * p.x);
  final b = _mod(p.y * p.y);
  final c = _mod(BigInt.two * p.z * p.z);
  final d = _mod(-a);
  final e = _mod((p.x + p.y) * (p.x + p.y) - a - b);
  final g = _mod(d + b);
  final f = _mod(g - c);
  final h = _mod(d - b);
  return _Point(_mod(e * f), _mod(g * h), _mod(f * g), _mod(e * h));
}

_Point _scalarMult(_Point p, BigInt n) {
  var r = _identity();
  var q = p;
  var k = n;
  while (k > BigInt.zero) {
    if (k.isOdd) r = _add(r, q);
    q = _double(q);
    k = k >> 1;
  }
  return r;
}

BigInt _leToBig(List<int> bytes) {
  var r = BigInt.zero;
  for (var i = bytes.length - 1; i >= 0; i--) {
    r = (r << 8) | BigInt.from(bytes[i]);
  }
  return r;
}

_Point? _decompress(List<int> bytes) {
  if (bytes.length != 32) return null;
  final yBytes = List<int>.from(bytes);
  final sign = (yBytes[31] >> 7) & 1;
  yBytes[31] &= 0x7F;
  final y = _leToBig(yBytes);
  if (y >= _p) return null;
  final y2 = _mod(y * y);
  final u = _mod(y2 - BigInt.one);
  final v = _mod(_d * y2 + BigInt.one);
  final vInv = v.modInverse(_p);
  final x2 = _mod(u * vInv);
  var x = x2.modPow((_p + BigInt.from(3)) ~/ BigInt.from(8), _p);
  if (_mod(x * x) != x2) x = _mod(x * _sqrtM1);
  if (_mod(x * x) != x2) return null;
  if (x == BigInt.zero && sign == 1) return null;
  if ((x.isOdd ? 1 : 0) != sign) x = _mod(-x);
  return _Point(x, y, BigInt.one, _mod(x * y));
}

bool _ed25519Verify(List<int> message, List<int> signature, List<int> publicKey) {
  if (signature.length != 64 || publicKey.length != 32) return false;
  final rBytes = signature.sublist(0, 32);
  final s = _leToBig(signature.sublist(32, 64));
  if (s >= _L) return false;
  final a = _decompress(publicKey);
  if (a == null) return false;
  final r = _decompress(rBytes);
  if (r == null) return false;

  final k = _leToBig(_sha512(Uint8List.fromList([...rBytes, ...publicKey, ...message]))) % _L;

  final lhs = _scalarMult(_basePoint, s);
  final rhs = _add(r, _scalarMult(a, k));

  // compare projectively: X1/Z1 == X2/Z2 and Y1/Z1 == Y2/Z2
  final z1 = _mod(lhs.z), z2 = _mod(rhs.z);
  return _mod(lhs.x * z2) == _mod(rhs.x * z1) && _mod(lhs.y * z2) == _mod(rhs.y * z1);
}

// ---------------------------------------------------------------------
//  Flutter usage example
// ---------------------------------------------------------------------
//
//  import 'license_verifier.dart';
//
//  // once, at startup:
//  final fingerprint = Platform.isWindows
//      ? 'WINDOWS|$machineGuid|$volumeSerial|local'
//      : 'ANDROID|$androidId|$brand|$model|local';
//
//  final saved = await readLicenseFromDisk();     // whatever the app uses
//  final check = saved == null
//      ? LicenseCheck(false, 'NO_LICENSE')
//      : verifyLicense(saved, fingerprint: fingerprint);
//
//  if (!check.ok) {
//    showLockScreen(deviceCodeFromFingerprint(fingerprint)); // DC1-....
//  }
//
//  // when the pharmacy pastes a key:
//  final r = verifyLicense(pasted, fingerprint: fingerprint);
//  if (r.ok) await saveLicense(pasted);   // store the exact pasted text
//
// ---------------------------------------------------------------------
//  Test hooks — handy to confirm the build is sane on a new machine.
// ---------------------------------------------------------------------
Uint8List sha256Test(List<int> m) => _sha256(Uint8List.fromList(m));
Uint8List sha512Test(List<int> m) => _sha512(Uint8List.fromList(m));
