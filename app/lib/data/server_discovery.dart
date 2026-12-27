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
    RawDatagramSocket? socket;
    StreamSubscription<RawSocketEvent>? sub;
    Timer? timer;
    try {
      socket = await RawDatagramSocket.bind(InternetAddress.anyIPv4, 0);
      socket.broadcastEnabled = true;
      final completer = Completer<DiscoveredServer?>();

      sub = socket.listen((event) {
        if (event != RawSocketEvent.read) return;
        final datagram = socket!.receive();
        if (datagram == null) return;
        try {
          final map = jsonDecode(utf8.decode(datagram.data)) as Map<String, dynamic>;
          if (map['app'] != 'pharmadesk') return;
          final serverPort = (map['port'] as num?)?.toInt() ?? 8787;
          if (!completer.isCompleted) {
            completer.complete(DiscoveredServer(
              url: 'http://${datagram.address.address}:$serverPort',
              name: (map['name'] ?? '').toString(),
              version: (map['version'] ?? '').toString(),
            ));
          }
        } catch (_) {
          // رد مش بتاعنا — نتجاهله ونستنى غيره.
        }
      });

      final data = utf8.encode(probe);
      socket.send(data, InternetAddress('255.255.255.255'), port);

      timer = Timer(timeout, () {
        if (!completer.isCompleted) completer.complete(null);
      });

      return await completer.future;
    } catch (_) {
      return null;
    } finally {
      timer?.cancel();
      try {
        await sub?.cancel();
      } catch (_) {}
      try {
        socket?.close();
      } catch (_) {}
    }
  }
}
