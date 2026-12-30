import 'package:flutter/material.dart';

import '../../app/i18n.dart';
import '../../app/theme.dart';
import '../../data/api_client.dart';
import '../../widgets/common.dart';

/// الأجهزة المتصلة بالسيرفر (النسخة المحلية).
///
/// السيرفر بيعدّ الأجهزة (كل تثبيت = جهاز) ويرفض الزيادة عن الحد. من هنا
/// تقدر تشوف الأجهزة، تسمّي كل جهاز باسم مفهوم، توقف جهاز، أو تغيّر الحد.
/// **مفيش حذف** لأي جهاز — السجل تراكمي، والإيقاف بديل عن الحذف.
class DevicesScreen extends StatefulWidget {
  const DevicesScreen({super.key, required this.api});

  final ApiClient api;

  @override
  State<DevicesScreen> createState() => _DevicesScreenState();
}

class _DevicesScreenState extends State<DevicesScreen> {
  List<Map<String, dynamic>> _devices = <Map<String, dynamic>>[];
  int _limit = 3;
  bool _busy = true;
  String? _error;
  String _note = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final out = await widget.api.raw('GET', '/api/local/devices');
      final rows = (out['devices'] as List<dynamic>? ?? <dynamic>[])
          .map((dynamic e) => Map<String, dynamic>.from(e as Map))
          .toList();
      if (!mounted) return;
      setState(() {
        _devices = rows;
        _limit = (out['limit'] as num?)?.toInt() ?? 3;
        _busy = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.message;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = '$e';
      });
    }
  }

  Future<void> _post(String path, Map<String, dynamic> body) async {
    try {
      await widget.api.raw('POST', path, body: body);
      await _load();
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _note = e.message);
    }
  }

  Future<void> _rename(Map<String, dynamic> device) async {
    final controller = TextEditingController(text: '${device['name'] ?? ''}');
    final name = await showDialog<String>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: Text(tr('اسم الجهاز')),
        content: TextField(
          controller: controller,
          autofocus: true,
          decoration: InputDecoration(hintText: tr('مثال: كاشير الكاشير / مكتب المدير')),
        ),
        actions: <Widget>[
          TextButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('إلغاء'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, controller.text.trim()), child: Text(tr('حفظ'))),
        ],
      ),
    );
    if (name == null || name.isEmpty) return;
    await _post('/api/local/devices/rename', <String, dynamic>{'install_id': device['install_id'], 'name': name});
  }

  Future<void> _changeLimit() async {
    final controller = TextEditingController(text: '$_limit');
    final value = await showDialog<int>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: Text(tr('عدد الأجهزة المسموح')),
        content: TextField(
          controller: controller,
          keyboardType: TextInputType.number,
          decoration: InputDecoration(hintText: tr('من 1 إلى 50')),
        ),
        actions: <Widget>[
          TextButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('إلغاء'))),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, int.tryParse(controller.text.trim())),
            child: Text(tr('حفظ')),
          ),
        ],
      ),
    );
    if (value == null) return;
    await _post('/api/local/devices/limit', <String, dynamic>{'limit': value});
  }

  @override
  Widget build(BuildContext context) {
    final active = _devices.where((Map<String, dynamic> d) => (d['blocked'] as num?)?.toInt() != 1).length;
    return Scaffold(
      appBar: AppBar(
        title: Text(tr('الأجهزة المتصلة')),
        actions: <Widget>[
          IconButton(
            tooltip: tr('تحديث'),
            onPressed: _busy ? null : _load,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _busy
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(14),
              children: <Widget>[
                PharmCard(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          Icon(Icons.devices_other_rounded, color: PharmColors.primaryOf(context)),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              trf('{active} من {limit} أجهزة مستخدمة', <String, Object?>{'active': active, 'limit': _limit}),
                              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                            ),
                          ),
                          TextButton(
                            key: const ValueKey('devices-limit'),
                            onPressed: _changeLimit,
                            child: Text(tr('تغيير الحد')),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        tr('السيرفر بيعدّ كل تثبيت على إنه جهاز، ويرفض أي جهاز زيادة عن الحد. تقدر تزوّد الحد لو عندك أجهزة أكتر — مفيش حذف لأي جهاز من السجل.'),
                        style: TextStyle(fontSize: 12, height: 1.6, color: PharmColors.mutedOf(context)),
                      ),
                    ],
                  ),
                ),
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: ErrorBanner(_error!),
                  ),
                if (_note.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Text(_note, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
                  ),
                const SizedBox(height: 8),
                ..._devices.map(_deviceTile),
              ],
            ),
    );
  }

  Widget _deviceTile(Map<String, dynamic> d) {
    final blocked = (d['blocked'] as num?)?.toInt() == 1;
    final name = '${d['name'] ?? ''}'.trim();
    final installId = '${d['install_id'] ?? ''}';
    final shortId = installId.length > 10 ? installId.substring(0, 10) : installId;
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        leading: Icon(
          blocked ? Icons.block_rounded : Icons.computer_rounded,
          color: blocked ? Colors.red : PharmColors.primaryOf(context),
        ),
        title: Text(name.isEmpty ? trf('جهاز {id}', <String, Object?>{'id': shortId}) : name,
            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
        subtitle: Text(
          '${blocked ? tr('موقوف') : tr('شغّال')} • ${trf('آخر ظهور: {at}', <String, Object?>{'at': d['last_seen'] ?? '—'})}',
          style: const TextStyle(fontSize: 11.5),
        ),
        trailing: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            IconButton(
              tooltip: tr('إعادة تسمية'),
              onPressed: () => _rename(d),
              icon: const Icon(Icons.edit_outlined, size: 18),
            ),
            IconButton(
              tooltip: blocked ? tr('تشغيل') : tr('إيقاف'),
              onPressed: () => _post('/api/local/devices/block', <String, dynamic>{'install_id': installId, 'blocked': !blocked}),
              icon: Icon(blocked ? Icons.play_circle_outline : Icons.pause_circle_outline, size: 18),
            ),
          ],
        ),
      ),
    );
  }
}
