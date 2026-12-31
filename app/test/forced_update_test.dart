// (v1.3.5) الوضع الإجباري على آخر نسخة + مسح الكاش القديم.
//   - مقارنة النسخ: أقدم من السيرفر = لازم تحديث.
//   - قايمة مفاتيح الكاش اللي بتتمسح: إعدادات وكاش بس، مش ترقيم الفواتير
//     ولا الترخيص ولا الجلسة.
//   - المسح الفعلي على قاعدة حقيقية (in-memory): بيانات المستخدم بتفضل.
import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/forced_update.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  sqfliteFfiInit();

  group('مقارنة النسخ', () {
    test('نسخة أقدم من السيرفر = محتاج تحديث', () {
      expect(ForcedUpdate.needsUpdate('1.3.4', '1.3.5'), isTrue);
      expect(ForcedUpdate.needsUpdate('1.2.9', '1.3.0'), isTrue);
    });

    test('نفس النسخة أو أحدث = مفيش تحديث إجباري', () {
      expect(ForcedUpdate.needsUpdate('1.3.5', '1.3.5'), isFalse);
      expect(ForcedUpdate.needsUpdate('1.3.6', '1.3.5'), isFalse);
    });

    test('نسخة فاضية (مش معروفة) مابتقفلش التطبيق', () {
      expect(ForcedUpdate.needsUpdate('', '1.3.5'), isFalse);
      expect(ForcedUpdate.needsUpdate('1.3.5', ''), isFalse);
    });
  });

  group('شكل الإعدادات', () {
    test('أول مرة: السيرفر عنده رقم → مسح', () {
      expect(ForcedUpdate.settingsChanged(2, null), isTrue);
    });
    test('نفس الرقم → مفيش مسح', () {
      expect(ForcedUpdate.settingsChanged(2, 2), isFalse);
    });
    test('السيرفر أقدم من اللي شفناه → مفيش مسح', () {
      expect(ForcedUpdate.settingsChanged(2, 3), isFalse);
    });
    test('رقم صفر/مش معروف → مفيش مسح', () {
      expect(ForcedUpdate.settingsChanged(0, null), isFalse);
    });
  });

  group('مفاتيح المسح', () {
    test('كاش وإعدادات السيرفر بتتمسح', () {
      for (final k in [
        'settings_cache',
        'invoice_settings',
        'pricing_settings',
        'branch_names_cache',
        'branch_stock_cache_v2',
        'pharmacy_code',
        'barcode_prefix',
      ]) {
        expect(ForcedUpdate.isPurgeableKey(k), isTrue, reason: k);
      }
    });

    test('ترقيم الفواتير والترخيص والجلسة مابيتلمسوش', () {
      for (final k in [
        'invoice_seq_MAIN',
        'local_license_state',
        'att_cookie',
        'active_branch_id',
        'settings_version_seen',
      ]) {
        expect(ForcedUpdate.isPurgeableKey(k), isFalse, reason: k);
      }
    });
  });

  group('المسح على قاعدة حقيقية', () {
    late Database db;

    setUp(() async {
      db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
      await db.execute('CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)');
      // بيانات مستخدم حقيقية — لازم تفضل زي ما هي.
      await db.execute('CREATE TABLE sales (id INTEGER PRIMARY KEY, total REAL)');
      await db.insert('sales', {'id': 1, 'total': 42.5});
      for (final k in [
        'settings_cache',
        'invoice_settings',
        'invoice_seq_MAIN',
        'local_license_state',
        'att_cookie',
      ]) {
        await db.insert('app_meta', {'key': k, 'value': 'v', 'updated_at': 'now'});
      }
    });

    tearDown(() async => db.close());

    test('المسح بيشيل الكاش وبيسيب الترقيم والترخيص والجلسة', () async {
      final removed = await ForcedUpdate.purgeCache(db);
      expect(removed, 2);
      final keys = (await db.query('app_meta')).map((r) => '${r['key']}').toSet();
      expect(keys, {'invoice_seq_MAIN', 'local_license_state', 'att_cookie'});
      final sales = await db.query('sales');
      expect(sales.length, 1, reason: 'بيانات المستخدم الحقيقية مابتتمسحش');
      expect(sales.first['total'], 42.5);
    });

    test('applySettingsVersion بيمسح مرة واحدة وبيسجّل الرقم', () async {
      const info = ServerVersionInfo(
        currentVersion: '1.3.5',
        latestVersion: '1.3.5',
        minVersion: '1.3.5',
        settingsVersion: 2,
      );
      expect(await ForcedUpdate.applySettingsVersion(db, info), isTrue);
      final seen = await db.query('app_meta',
          where: 'key = ?', whereArgs: [ForcedUpdate.settingsVersionKey]);
      expect(seen.first['value'], '2');
      // تاني مرة: نفس الرقم → مفيش مسح
      expect(await ForcedUpdate.applySettingsVersion(db, info), isFalse);
    });
  });

  group('شكل رد السيرفر', () {
    test('الرد الكامل بيتقرا صح', () {
      final info = ServerVersionInfo.fromJson({
        'current': '1.3.5',
        'latest_version': '1.3.6',
        'min_version': '1.3.6',
        'settings_version': 3,
        'download_url': '/api/local/update/file',
        'download_name': 'PharmaDesk-Setup-1.3.6.exe',
      });
      expect(info, isNotNull);
      expect(info!.latestVersion, '1.3.6');
      expect(info.settingsVersion, 3);
      expect(info.downloadName, 'PharmaDesk-Setup-1.3.6.exe');
    });

    test('رد من غير نسخة = مفيش إجبار (fail silent)', () {
      expect(ServerVersionInfo.fromJson({'ok': true}), isNull);
    });

    test('لينك نسبي بيتحوّل لعنوان السيرفر', () {
      const info = ServerVersionInfo(
        currentVersion: '1.3.5',
        latestVersion: '1.3.6',
        minVersion: '1.3.6',
        settingsVersion: 1,
        downloadUrl: '/api/local/update/file',
      );
      expect(ForcedUpdate.downloadLink(info, 'http://192.168.1.5:8080/'),
          'http://192.168.1.5:8080/api/local/update/file');
    });
  });
}
