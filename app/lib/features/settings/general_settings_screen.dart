import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../app/app_prefs.dart';
import '../../app/i18n.dart';
import '../../app/theme.dart';
import '../../data/account_repository.dart';
import '../../data/api_client.dart';
import '../../data/settings_repository.dart';
import '../../data/storage.dart';
import '../../widgets/common.dart';
import 'devices_screen.dart';
import '../../screens/device_role_screen.dart';
import 'app_settings_screen.dart';
import 'barcode_settings_screen.dart';
import 'printer_settings_screen.dart';
import '../../widgets/device_code_card.dart';

/// «الإعدادات العامة» — مكان واحد فيه إعدادات التطبيق والطابعة والباركود
/// وإشعارات النظام، لكل الحسابات (من السايدبار).
class GeneralSettingsScreen extends StatefulWidget {
  const GeneralSettingsScreen({
    super.key,
    required this.prefs,
    required this.settings,
    this.role = 'owner',
    this.userName = '',
    this.repository,
    this.accountRepository,
    this.api,
  });

  final AppPrefs prefs;
  final AppSettings settings;
  final String role;
  final String userName;
  final SettingsRepository? repository;
  final AccountRepository? accountRepository;

  /// لو موجود: بنعرض كود الجهاز في أول الشاشة (النسخة المحلية).
  final ApiClient? api;

  @override
  State<GeneralSettingsScreen> createState() => _GeneralSettingsScreenState();
}

class _GeneralSettingsScreenState extends State<GeneralSettingsScreen> {
  void _push(Widget screen) =>
      Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => screen));

  /// تغيير وضع الجهاز (رئيسي/فرعي) بعد أول تشغيل.
  Future<void> _changeRole() async {
    final current = widget.settings.deviceRole;
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (BuildContext ctx) => DeviceRoleScreen(
        current: current,
        onPick: (String role) async {
          await widget.settings.saveDeviceRole(role);
          if (!ctx.mounted) return;
          Navigator.of(ctx).pop();
          if (!mounted) return;
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(tr('اتغيّر الوضع — اقفل التطبيق وافتحه تاني عشان يطبّق.'))),
          );
        },
      ),
    ));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(tr('الإعدادات العامة'))),
      body: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          if (widget.api != null) _DeviceCodeSection(api: widget.api!),
          _section(tr('إعدادات التطبيق'), [
            _tile(
              icon: Icons.palette_outlined,
              title: tr('اللون واللغة والوضع'),
              subtitle: tr('غيّر لون البرنامج واللغة والوضع الفاتح/الغامق'),
              onTap: () => _push(AppSettingsScreen(
                prefs: widget.prefs,
                role: widget.role,
                repository: widget.repository,
                accountRepository: widget.accountRepository,
              )),
            ),
          ]),
          // (v1.2.7) قسم الإشعارات كان فاضي: بطاقة بعنوان ومن غير محتوى.
          _section(tr('الأجهزة'), [
            _tile(
              icon: Icons.devices_other_rounded,
              title: tr('الأجهزة المتصلة'),
              subtitle: tr('الأجهزة اللي بتتصل بالسيرفر، أسماؤها، والحد المسموح'),
              onTap: () {
                final api = widget.api;
                if (api == null) return;
                _push(DevicesScreen(api: api));
              },
            ),
            _tile(
              icon: Icons.computer_rounded,
              title: tr('وضع الجهاز'),
              subtitle: tr('الجهاز ده رئيسي (السيرفر) ولا فرعي'),
              onTap: () => _changeRole(),
            ),
          ]),
          _section(tr('الطباعة والباركود'), [
            _tile(
              icon: Icons.print_outlined,
              title: tr('إعدادات الطباعة'),
              subtitle: tr('طابعة الفواتير ومقاس الورق'),
              onTap: () => _push(PrinterSettingsScreen(
                settings: widget.settings,
                onSystemText: (text) async {
                  await Clipboard.setData(ClipboardData(text: text));
                },
              )),
            ),
            _tile(
              icon: Icons.qr_code_scanner_rounded,
              title: tr('إعدادات الباركود'),
              subtitle: tr('قارئ الباركود وطريقة القراءة'),
              onTap: () => _push(BarcodeSettingsScreen(settings: widget.settings)),
            ),
          ]),
        ],
      ),
    );
  }

  Widget _section(String title, List<Widget> children) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: PharmCard(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 6),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title,
                style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: PharmColors.mutedOf(context))),
            const SizedBox(height: 4),
            ...children,
          ],
        ),
      ),
    );
  }

  Widget _tile({
    required IconData icon,
    required String title,
    required String subtitle,
    required VoidCallback onTap,
  }) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(icon, color: PharmColors.primaryOf(context)),
      title: Text(title, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
      subtitle: Text(subtitle, style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context))),
      trailing: Icon(Icons.chevron_left, color: PharmColors.mutedOf(context)),
      onTap: onTap,
    );
  }
}


/// كود الجهاز في الإعدادات: نفس المربع اللي في شاشة القفل، عشان المالك يقدر
/// يبعته في أي وقت من غير ما يستنى قفل النسخة.
class _DeviceCodeSection extends StatefulWidget {
  const _DeviceCodeSection({required this.api});

  final ApiClient api;

  @override
  State<_DeviceCodeSection> createState() => _DeviceCodeSectionState();
}

class _DeviceCodeSectionState extends State<_DeviceCodeSection> {
  String _code = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final body = await widget.api.raw('GET', '/api/local/license');
      if (!mounted) return;
      setState(() => _code = (body['device_code'] ?? '').toString());
    } catch (_) {
      // سيرفر سحابي أو مش راد: منعرضش المربع.
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_code.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: DeviceCodeCard(
        code: _code,
        hint: tr('ابعت الكود ده للمالك عشان يطلعلك مفتاح التفعيل.'),
      ),
    );
  }
}
