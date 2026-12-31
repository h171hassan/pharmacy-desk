import 'dart:convert';

import 'package:sqflite/sqflite.dart' hide Batch;

import '../app/i18n.dart';
import 'api_client.dart';
import 'update_service.dart';

/// معلومات النسخة اللي السيرفر بيقولها للأجهزة عند الفتح.
class ServerVersionInfo {
  const ServerVersionInfo({
    required this.currentVersion,
    required this.latestVersion,
    required this.minVersion,
    required this.settingsVersion,
    this.downloadUrl = '',
    this.downloadName = '',
  });

  /// إصدار السيرفر نفسه.
  final String currentVersion;

  /// أحدث نسخة لازم كل الأجهزة تكون عليها.
  final String latestVersion;

  /// أقل نسخة مسموح تشتغل (الوضع الإجباري).
  final String minVersion;

  /// رقم شكل الإعدادات والكاش.
  final int settingsVersion;

  final String downloadUrl;
  final String downloadName;

  static ServerVersionInfo? fromJson(Map<String, dynamic> res) {
    final latest = '${res['latest_version'] ?? res['current'] ?? ''}'.trim();
    if (latest.isEmpty || latest == 'null') return null;
    return ServerVersionInfo(
      currentVersion: '${res['current'] ?? latest}'.trim(),
      latestVersion: latest,
      minVersion: '${res['min_version'] ?? latest}'.trim(),
      settingsVersion: int.tryParse('${res['settings_version'] ?? 0}') ?? 0,
      downloadUrl: '${res['download_url'] ?? ''}'.trim(),
      downloadName: '${res['download_name'] ?? ''}'.trim(),
    );
  }
}

/// الوضع الإجباري على آخر نسخة + مسح الكاش والضبط القديم.
///
/// القاعدتان:
/// 1) التطبيق بيقارن نسخته بنسخة السيرفر عند الفتح. لو أقل من `min_version`
///    بيقف على شاشة إجبارية (مفيش استخدام قبل التحديث).
/// 2) لو `settings_version` على السيرفر أعلى من اللي الجهاز شافه، الكاش
///    والإعدادات المحلية القديمة بتتمسح والوضع الحالي بيتجاب من السيرفر.
///    **بيانات المستخدم الحقيقية (فواتير، مرتجعات، مصروفات، ورديات، عملاء،
///    مخزون) مبتتمسحش خالص** — المسح على مفاتيح الكاش في `app_meta` بس.
class ForcedUpdate {
  ForcedUpdate._();

  /// مفتاح آخر `settings_version` اتطبق على الجهاز.
  static const settingsVersionKey = 'settings_version_seen';

  /// مفاتيح `app_meta` اللي بتتمسح: إعدادات وكاش جايين من السيرفر.
  /// أي حاجة مش في القايمة دي (زي `invoice_seq_*` ترقيم الفواتير،
  /// `local_license_state` الترخيص، `att_cookie` جلسة الحضور،
  /// `active_branch_id` الفرع الحالي) مبتتمسحش.
  static const purgeableKeys = <String>{
    'settings_cache',
    'invoice_settings',
    'pricing_settings',
    'branch_names_cache',
    'branch_stock_cache_v2',
    'pharmacy_code',
    'barcode_prefix',
  };

  /// الكاش بيتعرف كمان من اسمه: أي مفتاح آخره `_cache` أو `_cache_v2`.
  static final _cachePattern = RegExp(r'_cache(_v\d+)?$');

  static bool isPurgeableKey(String key) {
    if (purgeableKeys.contains(key)) return true;
    if (key.startsWith('invoice_seq_')) return false;
    return _cachePattern.hasMatch(key);
  }

  /// هل النسخة الحالية أقدم من المطلوب؟
  static bool needsUpdate(String current, String latest) {
    if (latest.trim().isEmpty) return false;
    if (current.trim().isEmpty) return false;
    return UpdateService.isNewer(latest, current);
  }

  /// هل محتاج مسح كاش؟ (السيرفر بيعلن شكل إعدادات أحدث من اللي الجهاز شافه)
  static bool settingsChanged(int serverVersion, int? seenVersion) {
    if (serverVersion <= 0) return false;
    return serverVersion > (seenVersion ?? 0);
  }

  /// بيقرا نسخة السيرفر. بيرجّع `null` لو السيرفر مش راد (أوفلاين) — عشان
  /// التطبيق ما يقفش على شاشة إجبارية بسبب الشبكة.
  static Future<ServerVersionInfo?> check(ApiClient api) async {
    try {
      final res = await api.raw('GET', '/api/local/update');
      return ServerVersionInfo.fromJson(res);
    } catch (_) {
      return null;
    }
  }

  /// بينفّذ المسح لو السيرفر أعلن شكل إعدادات أحدث. بيرجّع `true` لو مسح حاجة.
  static Future<bool> applySettingsVersion(Database? db, ServerVersionInfo info) async {
    if (db == null || info.settingsVersion <= 0) return false;
    int? seen;
    try {
      final rows = await db.query('app_meta',
          columns: ['value'], where: 'key = ?', whereArgs: [settingsVersionKey], limit: 1);
      if (rows.isNotEmpty) seen = int.tryParse('${rows.first['value']}');
    } catch (_) {
      return false;
    }
    if (!settingsChanged(info.settingsVersion, seen)) return false;
    await purgeCache(db);
    await db.insert(
      'app_meta',
      {
        'key': settingsVersionKey,
        'value': '${info.settingsVersion}',
        'updated_at': DateTime.now().toIso8601String(),
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
    return true;
  }

  /// بيمسح مفاتيح الكاش/الضبط القديم بس. بيرجّع عدد المفاتيح اللي اتشالت.
  static Future<int> purgeCache(Database db) async {
    var removed = 0;
    try {
      final rows = await db.query('app_meta', columns: ['key']);
      final doomed = rows
          .map((r) => '${r['key']}')
          .where((k) => k.isNotEmpty && isPurgeableKey(k))
          .toList();
      for (final key in doomed) {
        removed += await db.delete('app_meta', where: 'key = ?', whereArgs: [key]);
      }
    } catch (_) {
      // القاعدة مش مفتوحة أو الجدول مش موجود — مفيش حاجة تتعمل.
    }
    return removed;
  }

  /// لينك التحديث كامل: المسار النسبي بيتحوّل لعنوان السيرفر.
  static String downloadLink(ServerVersionInfo info, String baseUrl) {
    final url = info.downloadUrl;
    if (url.isEmpty) return '';
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    final base = baseUrl.replaceAll(RegExp(r'/+$'), '');
    return '$base${url.startsWith('/') ? '' : '/'}$url';
  }

  /// رسالة الشاشة الإجبارية.
  static String message(ServerVersionInfo info, String current) => trf(
        'النسخة اللي عندك {current} ومحتاج تحدّث لـ{latest}. التطبيق واقف لحد ما تحدّث.',
        {'current': current, 'latest': info.latestVersion},
      );

  /// للاختبارات والتشخيص: نص مختصر للحالة.
  static String describe(ServerVersionInfo info, String current) =>
      jsonEncode({'current': current, 'latest': info.latestVersion, 'settings': info.settingsVersion});
}
