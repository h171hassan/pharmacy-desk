// سجل المفاتيح على الموبايل: تراكمي، مفيش حذف ولا تعديل لمفتاح اتطلع.
// نفس أعمدة licenses/licenses.json في الأداة على الكمبيوتر.
import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

class RegisterEntry {
  const RegisterEntry({
    required this.serial,
    required this.pharmacy,
    required this.planCode,
    required this.planLabel,
    required this.price,
    required this.deviceCode,
    required this.requestCode,
    required this.issuedAt,
    required this.expiresAt,
    required this.perpetual,
    required this.nonce,
    required this.key,
    required this.createdAt,
    this.expiresAtMs,
    this.note = '',
  });

  final int serial;
  final String pharmacy;
  final String planCode;
  final String planLabel;
  final int price;
  final String deviceCode;
  final String requestCode;
  final String issuedAt;
  final String? expiresAt;
  final bool perpetual;
  final String nonce;
  final String key;
  final String createdAt;

  /// (v1.1.0) الانتهاء بالمللي ثانية — أساس التجديد المبكر بدقة.
  /// اختياري: السجلات القديمة عندها `expiresAt` تاريخ بس.
  final int? expiresAtMs;
  final String note;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'serial': serial,
        'pharmacy': pharmacy,
        'planCode': planCode,
        'planLabel': planLabel,
        'price': price,
        'deviceCode': deviceCode,
        'requestCode': requestCode,
        'issuedAt': issuedAt,
        'expiresAt': expiresAt,
        'perpetual': perpetual,
        'nonce': nonce,
        'key': key,
        'createdAt': createdAt,
        'expiresAtMs': expiresAtMs,
        'note': note,
      };

  static RegisterEntry fromJson(Map<String, dynamic> json) => RegisterEntry(
        serial: (json['serial'] as num).toInt(),
        pharmacy: (json['pharmacy'] ?? '') as String,
        planCode: (json['planCode'] ?? '') as String,
        planLabel: (json['planLabel'] ?? '') as String,
        price: (json['price'] as num?)?.toInt() ?? 0,
        deviceCode: (json['deviceCode'] ?? '') as String,
        requestCode: (json['requestCode'] ?? '') as String,
        issuedAt: (json['issuedAt'] ?? '') as String,
        expiresAt: json['expiresAt'] as String?,
        perpetual: json['perpetual'] == true,
        nonce: (json['nonce'] ?? '') as String,
        key: (json['key'] ?? '') as String,
        createdAt: (json['createdAt'] ?? '') as String,
        expiresAtMs: (json['expiresAtMs'] as num?)?.toInt(),
        note: (json['note'] ?? '') as String,
      );
}

class Register {
  Register(List<RegisterEntry> entries)
      : entries = List<RegisterEntry>.unmodifiable(
          List<RegisterEntry>.from(entries)
            ..sort((a, b) => b.serial.compareTo(a.serial)),
        );

  final List<RegisterEntry> entries;

  static final Register empty = Register(<RegisterEntry>[]);

  int get nextSerial =>
      entries.fold<int>(0, (m, e) => e.serial > m ? e.serial : m) + 1;

  int get totalPrice => entries.fold<int>(0, (s, e) => s + e.price);

  bool hasSerial(int serial) => entries.any((e) => e.serial == serial);

  /// (v1.1.0) آخر تاريخ انتهاء مسجّل للجهاز ده — أساس التجديد المبكر.
  /// بترجع null لو مفيش مفتاح سابق للجهاز أو كل مفاتيحه دائمة.
  DateTime? latestExpiryFor(String deviceCode) {
    final code = deviceCode.trim();
    if (code.isEmpty) return null;
    DateTime? latest;
    for (final e in entries) {
      if (e.deviceCode.trim() != code) continue;
      if (e.perpetual) continue;
      DateTime? at;
      final ms = e.expiresAtMs;
      if (ms != null) at = DateTime.fromMillisecondsSinceEpoch(ms);
      final raw = (e.expiresAt ?? '').trim();
      if (at == null && raw.isNotEmpty) at = DateTime.tryParse(raw);
      if (at == null) continue;
      if (latest == null || at.isAfter(latest)) latest = at;
    }
    return latest;
  }

  bool hasKey(String key) => entries.any((e) => e.key == key);

  bool hasNonce(String nonce) => entries.any((e) => e.nonce == nonce);

  List<RegisterEntry> search(String query) {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return entries;
    return entries
        .where((e) => <String>[
              e.pharmacy,
              e.deviceCode,
              e.requestCode,
              e.planLabel,
              e.key,
              e.serial.toString(),
              e.expiresAt ?? '',
            ].any((v) => v.toLowerCase().contains(q)))
        .toList();
  }

  Register withEntry(RegisterEntry entry) =>
      Register(<RegisterEntry>[...entries, entry]);
}

/// (v1.1.0) بوابة «مفيش مفتاح يتكرر»: بترجّع رسالة رفض أو null لو الإصدار سليم.
///
/// السجل تراكمي ومفيش حذف، فأي مفتاح أو nonce اتسجل قبل كده بيترفض — ولو
/// المفتاح نفسه اتولد تاني (نفس المدخلات) بيترفض بدل ما يتسجل مرتين.
String? duplicateIssueError(Register register, String key, String nonceHex) {
  if (register.hasKey(key)) {
    return 'اتولد مفتاح مطابق للسجل — مش هيتسجل. جرّب تاني.';
  }
  if (register.hasNonce(nonceHex)) {
    return 'اتولد نفس الـnonce قبل كده — جرّب تاني بدون ما تحدده.';
  }
  return null;
}

const List<String> csvHeaders = <String>[
  'المسلسل',
  'الصيدلية',
  'الخطة',
  'السعر',
  'كود الجهاز',
  'كود الاشتراك',
  'معرّف التثبيت',
  'تاريخ الإصدار',
  'تاريخ الانتهاء',
  'دائم',
  'nonce',
  'المفتاح',
];

String _csvCell(String value) =>
    RegExp(r'[",\n]').hasMatch(value) ? '"${value.replaceAll('"', '""')}"' : value;

String registerToCsv(Register register) {
  final lines = <String>[csvHeaders.join(',')];
  for (final e in register.entries.reversed) {
    lines.add(<String>[
      e.serial.toString(),
      e.pharmacy,
      e.planLabel,
      e.price.toString(),
      e.deviceCode,
      e.requestCode,
      '',
      e.issuedAt,
      e.perpetual ? 'دائم' : (e.expiresAt ?? ''),
      e.perpetual ? 'نعم' : 'لا',
      e.nonce,
      e.key,
    ].map(_csvCell).join(','));
  }
  return '\uFEFF${lines.join('\r\n')}\r\n';
}

class RegisterStore {
  static const String _prefsKey = 'pd_tools_register_v1';

  static Future<Register> load() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_prefsKey);
    if (raw == null || raw.isEmpty) return Register.empty;
    try {
      final list = (jsonDecode(raw) as List<dynamic>)
          .map((e) => RegisterEntry.fromJson(e as Map<String, dynamic>))
          .toList();
      return Register(list);
    } catch (_) {
      return Register.empty;
    }
  }

  static Future<void> save(Register register) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
      _prefsKey,
      jsonEncode(register.entries.map((e) => e.toJson()).toList()),
    );
  }
}
