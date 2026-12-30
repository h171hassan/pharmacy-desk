import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// سيرفر اتلقى على الشبكة المحلية.
class DiscoveredServer {
  const DiscoveredServer({required this.url, this.name = '', this.version = ''});

  final String url;
  final String name;
  final String version;

  @override
  String toString() => name.isEmpty ? url : '$name ($url)';
}

/// اكتشاف سيرفر PharmaDesk على نفس شبكة الواي فاي.
///
/// السيرفر بيسمع على UDP 47801 وبيرد على نص [probe] بمعلوماته، فالتطبيق
/// مش محتاج المستخدم يعرف عنوان IP.
class ServerDiscovery {
  const ServerDiscovery._();

  static const int port = 47801;
  static const String probe = 'PHARMADESK_DISCOVER_V1';

  static Future<DiscoveredServer?> find({
    Duration timeout = const Duration(seconds: 3),
  }) async {
    final all = await findAll(timeout: timeout);
    return all.isEmpty ? null : all.first;
  }

  /// كل السيرفرات اللي ردت على الشبكة.
  ///
  /// على أندرويد البث المباشر (255.255.255.255) بيتوه كتير، فبنجرّب كمان بث
  /// الشبكة الفرعية لكل واجهة شبكة (زي 192.168.1.255)، وبعدها — لو مفيش رد —
  /// بنمسح النطاق نفسه بنداء سريع على `/health` لكل عنوان.
  static Future<List<DiscoveredServer>> findAll({
    Duration timeout = const Duration(seconds: 4),
    bool scanSubnet = true,
  }) async {
    final found = <String, DiscoveredServer>{};
    // (بند ٧ v1.2.8) عناوين معروفة بنجرّبها الأول قبل البث: مضيف المحاكي
    // (10.0.2.2) والبوابة. على محاكي قديم بطيء البث UDP بيضيع والمهلة
    // القصيرة بتخلي المسح ما يلاقي حاجة، فالتجربة المباشرة دي بتنجّي الحالة.
    await _probeKnown(found);
    if (found.isEmpty) await _broadcast(found, timeout: timeout);
    if (found.isEmpty && scanSubnet) {
      await _scanSubnet(found);
    }
    return found.values.toList();
  }

  /// تجربة عناوين معروفة على طول (مضيف المحاكي + البوابة).
  static Future<void> _probeKnown(Map<String, DiscoveredServer> found) async {
    final client = HttpClient()..connectionTimeout = const Duration(milliseconds: 1500);
    try {
      final hosts = <String>{'10.0.2.2'};
      try {
        for (final iface in await NetworkInterface.list(type: InternetAddressType.IPv4, includeLoopback: false)) {
          for (final addr in iface.addresses) {
            final p = addr.address.split('.');
            if (p.length == 4) hosts.add('${p[0]}.${p[1]}.${p[2]}.1');
          }
        }
      } catch (_) {}
      await Future.wait([for (final h in hosts) _probeHost(client, h, found)]);
    } finally {
      client.close(force: true);
    }
  }

  /// بث UDP على كل العناوين الممكنة، وبيجمع كل الردود لحد انتهاء المدة.
  static Future<void> _broadcast(Map<String, DiscoveredServer> found, {required Duration timeout}) async {
    RawDatagramSocket? socket;
    StreamSubscription<RawSocketEvent>? sub;
    try {
      socket = await RawDatagramSocket.bind(InternetAddress.anyIPv4, 0);
      socket.broadcastEnabled = true;
      sub = socket.listen((event) {
        if (event != RawSocketEvent.read) return;
        final datagram = socket!.receive();
        if (datagram == null) return;
        try {
          final map = jsonDecode(utf8.decode(datagram.data)) as Map<String, dynamic>;
          if (map['app'] != 'pharmadesk') return;
          final serverPort = (map['port'] as num?)?.toInt() ?? 8787;
          final url = 'http://${datagram.address.address}:$serverPort';
          found[url] = DiscoveredServer(
            url: url,
            name: (map['name'] ?? '').toString(),
            version: (map['version'] ?? '').toString(),
          );
        } catch (_) {}
      });

      final targets = <String>{'255.255.255.255'};
      try {
        for (final iface in await NetworkInterface.list(type: InternetAddressType.IPv4, includeLoopback: false)) {
          for (final addr in iface.addresses) {
            targets.add(addr.address);
            targets.add(_broadcastOf(addr.address));
          }
        }
      } catch (_) {}
      // ٣ محاولات موزّعة على المدة — أول بث بيتوه لو الواي فاي لسه صاحي.
      final data = utf8.encode(probe);
      for (var i = 0; i < 3; i++) {
        for (final t in targets) {
          try {
            socket.send(data, InternetAddress(t), port);
          } catch (_) {}
        }
        await Future<void>.delayed(timeout ~/ 3);
      }
    } catch (_) {
      // الشبكة مش متاحة (طيران/إذن مرفوض) — المسح الاحتياطي بيتولى.
    } finally {
      try {
        await sub?.cancel();
      } catch (_) {}
      try {
        socket?.close();
      } catch (_) {}
    }
  }

  /// بث الشبكة الفرعية من عنوان الجهاز (192.168.1.37 → 192.168.1.255).
  static String _broadcastOf(String ip) {
    final parts = ip.split('.');
    if (parts.length != 4) return '255.255.255.255';
    return '${parts[0]}.${parts[1]}.${parts[2]}.255';
  }

  /// مسح سريع للنطاق: كل عنوان في /24 بيتسأل على `/health`.
  static Future<void> _scanSubnet(Map<String, DiscoveredServer> found) async {
    final prefixes = <String>{};
    try {
      for (final iface in await NetworkInterface.list(type: InternetAddressType.IPv4, includeLoopback: false)) {
        for (final addr in iface.addresses) {
          final parts = addr.address.split('.');
          if (parts.length == 4) prefixes.add('${parts[0]}.${parts[1]}.${parts[2]}');
        }
      }
    } catch (_) {}
    if (prefixes.isEmpty) return;
    // (بند ٧ v1.2.8) ٤٠٠ مللي كانت قصيرة على محاكي/جهاز قديم: الطلب بيتأخر
    // فالسيرفر الشغال ما بيتلقاش. وسّعناها وبقى التوازي ٦٤.
    final client = HttpClient()..connectionTimeout = const Duration(milliseconds: 1500);
    try {
      for (final prefix in prefixes) {
        final pending = <Future<void>>[];
        for (var host = 1; host <= 254; host++) {
          pending.add(_probeHost(client, '$prefix.$host', found));
          if (pending.length >= 64) {
            await Future.wait(pending);
            pending.clear();
            if (found.isNotEmpty) return;
          }
        }
        if (pending.isNotEmpty) await Future.wait(pending);
        if (found.isNotEmpty) return;
      }
    } finally {
      client.close(force: true);
    }
  }

  static Future<void> _probeHost(HttpClient client, String host, Map<String, DiscoveredServer> found) async {
    try {
      final req = await client
          .getUrl(Uri.parse('http://$host:8787/health'))
          .timeout(const Duration(milliseconds: 2500));
      final res = await req.close().timeout(const Duration(milliseconds: 3000));
      final body = await res.transform(utf8.decoder).join().timeout(const Duration(milliseconds: 3000));
      if (res.statusCode == 200 && body.contains('pharmadesk')) {
        final url = 'http://$host:8787';
        found[url] = DiscoveredServer(url: url, name: '', version: '');
      }
    } catch (_) {}
  }
}
