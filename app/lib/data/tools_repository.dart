import '../app/i18n.dart';
import 'api_client.dart';

/// أدوات: بحث شامل، نسخ احتياطي، توليد باركود، المخازن.
class ToolsRepository {
  ToolsRepository({this.api});

  ApiClient? api;

  Future<ApiClient> _client() async {
    final existing = api ?? await ApiClient.fromSettings();
    api = existing;
    return existing;
  }

  List<Map<String, dynamic>> _rows(Map<String, dynamic> res) {
    final rows = res['rows'];
    if (rows is List) {
      return rows.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    }
    return const [];
  }

  /// `GET /api/search?q=` — أصناف، عملاء، فواتير، طلبات توصيل، موردون.
  Future<Map<String, dynamic>> search(String query) async {
    final client = await _client();
    return client.raw('GET', '/api/search?q=${Uri.encodeQueryComponent(query)}');
  }

  /// نسخ السيرفر. (بند ٦ v1.4.0) النسخة المحلية بتحفظ نسخها على قرص جهاز
  /// السيرفر (`/api/local/backups`)، والمسار السحابي `/api/backups` بيرجّع
  /// جدول فاضي هناك — فالقايمة كانت بتقول «مفيش نسخ محفوظة» والنسخ اليومية
  /// موجودة. بنجرّب المحلي الأول، ولو مش موجود نرجع للسحابي.
  ///
  /// الصفوف بترجع بشكل واحد للواجهة:
  /// `{id, label, kind, size, created_at, local, name}`.
  Future<List<Map<String, dynamic>>> backups() async {
    final client = await _client();
    final local = await _localBackups(client);
    if (local != null) return local;
    return _rows(await client.raw('GET', '/api/backups'));
  }

  /// `GET /api/local/backups` — بترجّع `null` لو السيرفر مش نسخة محلية.
  Future<List<Map<String, dynamic>>?> _localBackups(ApiClient client) async {
    Map<String, dynamic> res;
    try {
      res = await client.raw('GET', '/api/local/backups');
    } catch (_) {
      return null; // مسار مش موجود (نسخة سحابية) — نرجع للسحابي
    }
    final rows = res['backups'];
    if (rows is! List) return null;
    final out = <Map<String, dynamic>>[];
    var index = 0;
    for (final raw in rows.whereType<Map>()) {
      index++;
      final name = (raw['name'] ?? raw['file'] ?? '').toString().split(RegExp(r'[/\\]')).last;
      final files = raw['files'];
      final filesBytes = files is Map ? ((files['bytes'] as num?)?.toInt() ?? 0) : 0;
      out.add({
        'id': index,
        'label': name,
        'name': name,
        'kind': (raw['kind'] ?? 'auto').toString(),
        'size': ((raw['bytes'] as num?)?.toInt() ?? 0) + filesBytes,
        'created_at': (raw['at'] ?? '').toString(),
        'local': true,
      });
    }
    return out;
  }

  /// `POST /api/backups` — إنشاء نسخة يدوية، بيرجّع معرّفها.
  ///
  /// (بند ٦ v1.4.1) في النسخة المحلية بنعمل نسخة **سيرفر** حقيقية
  /// (`/api/local/backups`) الأول — زر «إنشاء نسخة» كان بينزّل JSON على
  /// الجهاز بس ومش بيعمل نسخة على السيرفر، فالمدير مايلاقيهاش في القايمة.
  Future<int?> createBackup() async {
    final client = await _client();
    final local = await createLocalBackup(client);
    if (local != null) return null; // النسخة المحلية بتظهر في القايمة باسمها
    final res = await client.raw('POST', '/api/backups', body: const {});
    final id = res['id'];
    return id is num ? id.toInt() : int.tryParse('${id ?? ''}'.trim());
  }

  /// نسخة سيرفر يدوية في النسخة المحلية. بترجّع اسم الملف، أو null لو
  /// السيرفر مش نسخة محلية.
  Future<String?> createLocalBackup([ApiClient? client]) async {
    final c = client ?? await _client();
    Map<String, dynamic> res;
    try {
      res = await c.raw('POST', '/api/local/backups', body: const {});
    } catch (_) {
      return null;
    }
    if (res['ok'] == false) {
      throw ApiException((res['error'] ?? tr('تعذر إنشاء النسخة')).toString());
    }
    final file = (res['file'] ?? '').toString();
    return file.isEmpty ? null : file.split(RegExp(r'[/\\]')).last;
  }

  /// `POST /api/local/backups/:name/restore` — استرجاع نسخة محلية.
  Future<Map<String, dynamic>> restoreLocal(String name) async {
    final client = await _client();
    return client.raw('POST',
        '/api/local/backups/${Uri.encodeComponent(name)}/restore',
        body: const {'confirm': 'RESTORE'});
  }

  /// مسار تنزيل نسخة محلية معيّنة (بيستخدمه ExportService).
  String localDownloadPath(String name) =>
      '/api/local/backups/${Uri.encodeComponent(name)}/download';

  /// `POST /api/backups/:id/restore` — تأكيد صريح بكلمة RESTORE.
  Future<Map<String, dynamic>> restore(int id) async {
    final client = await _client();
    return client.raw('POST', '/api/backups/$id/restore', body: const {'confirm': 'RESTORE'});
  }

  /// `POST /api/barcodes/generate` — بيرجّع عدد الباركودات اللي اتولّدت.
  Future<int> generateBarcodes() async {
    final client = await _client();
    final res = await client.raw('POST', '/api/barcodes/generate', body: const {});
    final generated = res['generated'];
    return generated is num ? generated.toInt() : int.tryParse('${generated ?? ''}'.trim()) ?? 0;
  }

  /// `POST /api/warehouses` — إضافة مخزن لفرع.
  Future<void> addWarehouse({required String name, required int branchId}) async {
    final client = await _client();
    await client.raw('POST', '/api/warehouses', body: {'name': name, 'branch_id': branchId});
  }

  /// رابط تنزيل نسخة — بيتفتح في المتصفح (`/api/backups/:id/download`).
  String downloadUrl(ApiClient client, int id) => '${client.baseUrl}/api/backups/$id/download';

  static String errorText(Object e) => e.toString().replaceFirst('Exception: ', '');
}
