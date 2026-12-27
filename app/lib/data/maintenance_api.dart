import 'dart:convert';

import 'package:http/http.dart' as http;

import '../app/i18n.dart';

/// خطأ من مسارات الصيانة — الرسالة جاهزة للعرض بالعربي.
class MaintenanceException implements Exception {
  MaintenanceException(this.message, {this.code = '', this.retryAfter = 0, this.status = 0});

  final String message;
  final String code;
  final int retryAfter;
  final int status;

  bool get needsWait => retryAfter > 0;

  @override
  String toString() => message;
}

/// عميل حساب الصيانة ولوحة الصيانة.
///
/// مفيش اسم مستخدم ولا كلمة سر ثابتة في التطبيق: الحساب بيتعمل أول تركيب على
/// السيرفر، والتطبيق بيبعت اللي المستخدم كتبه. التوكن بيفضل في الذاكرة بس.
class MaintenanceApi {
  MaintenanceApi(this.baseUrl, {http.Client? httpClient}) : _http = httpClient ?? http.Client();

  final String baseUrl;

  /// قابل للحقن: الاختبارات واللقطات بتحقن MockClient بدل شبكة حقيقية.
  final http.Client _http;
  String? token;

  Uri _uri(String path) => Uri.parse('${baseUrl.replaceAll(RegExp(r'/$'), '')}$path');

  Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) async {
    final headers = <String, String>{'content-type': 'application/json'};
    if (token != null && token!.isNotEmpty) {
      headers['x-maintenance-token'] = token!;
    }
    late final http.Response res;
    try {
      final uri = _uri(path);
      res = method == 'GET'
          ? await _http.get(uri, headers: headers).timeout(const Duration(seconds: 20))
          : await _http
              .post(uri, headers: headers, body: jsonEncode(body ?? <String, dynamic>{}))
              .timeout(const Duration(seconds: 20));
    } catch (e) {
      throw MaintenanceException(tr('مش قادر أوصل للسيرفر — اتأكد إنه شغال وإن الجهازين على نفس الشبكة'));
    }
    Map<String, dynamic> data = <String, dynamic>{};
    if (res.body.isNotEmpty) {
      try {
        data = jsonDecode(res.body) as Map<String, dynamic>;
      } catch (_) {
        data = <String, dynamic>{};
      }
    }
    if (res.statusCode >= 200 && res.statusCode < 300 && data['ok'] != false) {
      return data;
    }
    throw MaintenanceException(
      (data['error'] as String?)?.trim().isNotEmpty == true
          ? data['error'] as String
          : trf('حصل خطأ في السيرفر ({code})', {'code': res.statusCode}),
      code: (data['code'] as String?) ?? '',
      retryAfter: (data['retry_after'] as num?)?.toInt() ?? 0,
      status: res.statusCode,
    );
  }

  Future<Map<String, dynamic>> status() => _send('GET', '/api/local/maintenance/status');

  Future<Map<String, dynamic>> setup(String username, String password) =>
      _send('POST', '/api/local/maintenance/setup', body: <String, dynamic>{'username': username, 'password': password});

  Future<Map<String, dynamic>> login(String username, String password) async {
    final out = await _send('POST', '/api/local/maintenance/login',
        body: <String, dynamic>{'username': username, 'password': password});
    token = (out['token'] as String?) ?? '';
    return out;
  }

  Future<void> logout() async {
    try {
      await _send('POST', '/api/local/maintenance/logout');
    } catch (_) {}
    token = null;
  }

  Future<Map<String, dynamic>> overview() => _send('GET', '/api/local/maintenance/overview');
  Future<Map<String, dynamic>> backup() => _send('POST', '/api/local/maintenance/backup');
  Future<Map<String, dynamic>> check() => _send('POST', '/api/local/maintenance/check');
  Future<Map<String, dynamic>> log() => _send('GET', '/api/local/maintenance/log?limit=100');
}
