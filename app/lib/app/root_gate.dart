import 'dart:async';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';

import '../data/update_service.dart';

import '../data/account_repository.dart';
import '../data/active_branch.dart';
import '../data/api_client.dart';
import '../data/platform_owner_repository.dart';
import '../data/pharmacy_code.dart';
import '../data/server_identity.dart';

import 'dart:io';

import '../data/auto_sync.dart';
import '../data/backup_service.dart';
import 'authenticated_landing.dart';
import 'app_prefs.dart';
import 'bidi.dart';
import 'i18n.dart';
import '../data/catalog_sync.dart';
import '../data/forced_update.dart';
import '../screens/forced_update_screen.dart';
import '../data/local_db.dart';
import '../data/local_license.dart';
import '../data/login_guard.dart';
import 'startup_router.dart';
import '../data/models.dart';
import '../data/storage.dart';
import 'app_config.dart';
import '../data/sync_engine.dart';
import '../screens/activation_screen.dart'; // ignore: unused_import
import '../screens/device_role_screen.dart';
import '../screens/maintenance_screens.dart';
import '../data/maintenance_api.dart';
import '../screens/local_connect_screen.dart';
import '../screens/local_lock_screen.dart';
import '../screens/local_setup_screen.dart';
import '../screens/login_screen.dart';
import '../widgets/common.dart';
import 'theme.dart';

enum _Stage { roleChoice, boot, bootError, setup, maintenanceSetup, connect, localLock, subLocked, login, home, forcedUpdate }

/// بيتحكم في مسار التطبيق: فحص الترخيص ← التفعيل ← الدخول ← الرئيسية.
class RootGate extends StatefulWidget {
  const RootGate({super.key, required this.prefs});

  final AppPrefs prefs;

  /// إشارة عامة: أي شاشة مسحت التفعيل (إعادة التفعيل/تغيير الصيدلية) بتزوّدها،
  /// والمسار هنا بيرجع يقرا الإعدادات من جديد ويقرر: تفعيل ← دخول ← رئيسية.
  static final ValueNotifier<int> restartSignal = ValueNotifier<int>(0);

  @override
  State<RootGate> createState() => _RootGateState();
}

class _RootGateState extends State<RootGate> with WidgetsBindingObserver {
  /// آخر دخول كان دخول مالك عام — بيتصفّر مع الخروج عشان الصفحة ترجع لدخول صيدلية.
  bool _ownerMode = false;
  late AppSettings _settings;
  late ApiClient _api;
  _Stage _stage = _Stage.boot;
  LicenseStatus? _license;
  PullReport? _lastPull;
  SessionUser? _user;
  List<String> _bootstrapKeys = const [];
  String? _gateMessage;
  String? _bootError;
  String? _offlineNote;
  bool _ready = false;

  /// الجلسة انتهت فعلًا (مش أول تشغيل) — الشاشة بتقول كده للمستخدم.
  bool _sessionExpired = false;
  String _versionLabel = '—';
  /// (v1.3.5) السيرفر قال إن نسختنا قديمة — الشاشة الإجبارية.
  ServerVersionInfo? _forcedUpdate;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    RootGate.restartSignal.addListener(_onRestartSignal);
    super.initState();
    // بنقدّم «أعلى وقت اتشوف» كل مرة التطبيق يفتح — أي رجوع للساعة بعد كده
    // بيبان وبيقفل الترخيص الأوفلاين (ثغرة التلاعب بالساعة).
    LocalLicenseCache.touch().catchError((_) {});
    _start();
  }

  /// الرجوع للتطبيق = مزامنة فورية في الاتجاهين (تعديلات الموقع تظهر على طول).
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed &&
        _user != null &&
        !_user!.isSuper) {
      AutoSync.instance.syncNow();
    }
  }

  /// إعادة التفعيل من داخل التطبيق: بنقرا الإعدادات تاني (الترخيص اتمسح)
  /// والمسار بيرجع لشاشة التفعيل بدل ما يفضل على شاشة قديمة.
  Future<void> _onRestartSignal() async {
    _user = null;
    _bootstrapKeys = const [];
    _lastPull = null;
    _sessionExpired = false;
    _settings = await AppSettings.load();
    _rebuildApi();
    if (!mounted) return;
    await _checkLicense();
  }

  @override
  void dispose() {
    RootGate.restartSignal.removeListener(_onRestartSignal);
    WidgetsBinding.instance.removeObserver(this);
    AutoSync.instance.stop();
    super.dispose();
  }

  Future<void> _start() async {
    try {
      final info = await PackageInfo.fromPlatform();
      // (بند ٧ v1.4.2) أندرويد بيرجّع buildNumber مضروب في معمارية الجهاز
      // (4034 لكود 34)، فالعنوان كان بيعرض «1.4.1 (4034)». بنعرض الكود النضيف.
      await UpdateService.ensureCurrentCode();
      final code = UpdateService.headerCode;
      final label = code > 0 ? '${info.version} ($code)' : info.version;
      // عزل اتجاهي: «1.0.6 (6)» كان بيطلع مقلوب في واجهة عربي.
      _versionLabel = bidiLtr(label);
    } catch (_) {
      _versionLabel = '—';
    }
    _settings = await AppSettings.load();
    _user = _settings.userJson == null
        ? null
        : SessionUser.fromUserJson(_settings.userJson!);
    _rebuildApi();
    _ready = true;
    await _checkLicense();
  }

  /// بيرجّع `true` لو التطبيق اتقفل على شاشة التحديث الإجباري.
  Future<bool> _checkForcedUpdate() async {
    final info = await ForcedUpdate.check(_api);
    if (info == null) {
      // السيرفر مش راد (أوفلاين) — مفيش مقارنة، وبنكمل عادي.
      if (_forcedUpdate != null) setState(() => _forcedUpdate = null);
      return false;
    }
    final current = await _appVersionName();
    final needs = ForcedUpdate.needsUpdate(current, info.minVersion);
    if (!needs) {
      // نسختنا تمام — بنطبّق شكل الإعدادات الجديد لو السيرفر أعلن واحد أعلى.
      try {
        final db = await LocalDb.instance();
        await ForcedUpdate.applySettingsVersion(db, info);
      } catch (_) {}
      if (_forcedUpdate != null) setState(() => _forcedUpdate = null);
      return false;
    }
    if (!mounted) return true;
    setState(() {
      _forcedUpdate = info;
      _stage = _Stage.forcedUpdate;
    });
    return true;
  }

  /// اسم نسخة التطبيق المثبّت (بدون رقم البناء).
  Future<String> _appVersionName() async {
    try {
      final info = await PackageInfo.fromPlatform();
      if (info.version.trim().isNotEmpty) return info.version.trim();
    } catch (_) {}
    return '';
  }

  void _rebuildApi() {
    _api = ApiClient(
      baseUrl: _settings.serverUrl,
      deviceId: _settings.installId,
      tenantSlug: _settings.tenantSlug,
      // النسخة المحلية: التفعيل بمفتاح PHL1 على السيرفر المحلي.
      localEdition: true,
    )..sessionCookie = _settings.sessionCookie;
    // السيرفر بيجدّد الجلسة ٣٠ يوم مع أي استخدام — بنخزن النسخة المحدثة.
    _api.onSessionCookie = (cookie) {
      _settings.saveCookie(cookie);
    };
  }

  /// بيقرا كود الصيدلية وبادئة الباركود من السيرفر ويخزنهم محليًا.
  Future<void> _captureContext() async {
    try {
      // (بند ١/٢/٣ v1.3.1) قبل أي شاشة: لو السيرفر اتغير، الكاش القديم بيتشال
      // وكود الصيدلية بيتسحب من السيرفر الجديد — الإيصالات ما تطلعش بكود قديم.
      final db = await LocalDb.instance();
      if (db != null) await ServerIdentity.ensure(db, _api);
      final ctx = await _api.raw('GET', '/api/context');
      await PharmacyCode.saveContext(ctx);
    } catch (_) {
      // السيرفر مش راجع context — بنكمل بالكود المحفوظ أو الاحتياطي.
    }
  }

  /// أول تشغيل: الصيدلية لسه مش متظبطة على السيرفر المحلي.
  /// فتح لوحة الصيانة من شاشة الدخول (اسم مستخدم وكلمة سر، مفيش حاجة ثابتة).
  Future<void> _openMaintenance() async {
    await Navigator.of(context).push(MaterialPageRoute<void>(
      builder: (_) => MaintenanceLoginScreen(api: MaintenanceApi(_api.baseUrl)),
    ));
    if (!mounted) return;
    await _checkLicense();
  }

  /// هل السيرفر لسه من غير حساب صيانة؟ (بيترجع false لو السيرفر مش راد)
  Future<bool> _maintenanceNeeded() async {
    try {
      final state = await _api.raw('GET', '/api/local/maintenance/status');
      return state['exists'] == false;
    } catch (_) {
      return false;
    }
  }

  Future<bool> _needsLocalSetup() async {
    try {
      final state = await _api.raw('GET', '/api/local/setup');
      return state['needed'] == true;
    } catch (_) {
      // مسار مش موجود (سيرفر سحابي) أو السيرفر مش راد — بنكمل عادي.
      return false;
    }
  }

  /// بعد ما نتأكد إن السيرفر بيرد: بنحفظ عنوانه ونكمل من أول.
  ///
  /// العنوان بيتصلّح الأول: «127.0.0.1:8787» من غير `http://` كانت بتتحفظ زي ما
  /// هي وكل الطلبات تفشل في صمت (بند ٨ في تقرير حسن). دلوقتي بتتحوّل لعنوان
  /// كامل، ولو مش صالح بنرمي رسالة واضحة للشاشة.
  Future<void> _connectToServer(String url) async {
    final normalized = LocalConnectScreen.normalize(url);
    if (normalized.isEmpty) {
      throw ApiException(tr('عنوان السيرفر غير صحيح. اكتبه زي 192.168.1.10:8787'), code: 'bad_server_url');
    }
    // (بند ٤ v1.3.7) تبديل السيرفر كان بيعلّق بصمت: العنوان بيتحفظ والكاش
    // القديم بيتشال من غير ما المستخدم يعرف. بقى فيه تأكيد صريح الأول.
    final current = _settings.serverUrl.trim().replaceAll(RegExp(r'/+$'), '');
    if (current.isNotEmpty && current != normalized && mounted) {
      final go = await showDialog<bool>(
        context: context,
        builder: (ctx) => Directionality(
          textDirection: TextDirection.rtl,
          child: AlertDialog(
            title: Text(tr('تبديل السيرفر')),
            content: Text(trf(
              'هتتوصل بسيرفر تاني ({url}). هوية الجهاز والكاش اللي جاي من السيرفر القديم هيتشالوا، والبيانات اللي لسه ما اتزامنتش بتفضل على الجهاز. متأكد؟',
              {'url': bidiLtr(normalized)},
            )),
            actions: [
              TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: Text(tr('إلغاء'))),
              FilledButton(onPressed: () => Navigator.of(ctx).pop(true), child: Text(tr('تبديل'))),
            ],
          ),
        ),
      );
      if (go != true) {
        throw ApiException(tr('التبديل اتلغى — الجهاز لسه على السيرفر الحالي.'), code: 'switch_cancelled');
      }
    }
    // **ممنوع نحفظ عنوان مش متأكدين إنه بيرد**: العنوان الغلط المحفوظ كان
    // بيقفل التطبيق على كل فتح لحد ما المستخدم يمسح بياناته (بند ٧).
    // الفحص بمهلة ٥ ثواني صلبة، وبعد النجاح بس بنحفظ.
    try {
      final res = await http
          .get(Uri.parse('$normalized/health'))
          .timeout(const Duration(seconds: 5));
      if (res.statusCode != 200 || !res.body.contains('pharmadesk')) {
        throw ApiException(tr('العنوان ده مش سيرفر PharmaDesk. راجع عنوان جهاز الكاشير.'), code: 'bad_server');
      }
    } on ApiException {
      rethrow;
    } catch (_) {
      throw ApiException(
        tr('مفيش رد من العنوان ده في 5 ثواني. اتأكد إن جهاز الكاشير شغال والجهازين على نفس الشبكة.'),
        code: 'server_unreachable',
      );
    }
    await _settings.saveServer(url: normalized);
    _rebuildApi();
    await _checkLicense();
  }

  /// الجهاز فرعي؟ (بياخد الترخيص من السيرفر، مفيش عليه كود اشتراك ولا شاشة قفل)
  bool get _isSub => _settings.deviceRole == 'sub';

  /// أول تشغيل: بنسأل «الجهاز ده إيه؟» قبل أي حاجة تانية.
  Future<void> _chooseRole(String role) async {
    await _settings.saveDeviceRole(role);
    // التليفون مايشغّلش سيرفر: لو اختار «رئيسي» على الموبايل، بنوديه على شاشة
    // عنوان السيرفر على طول بدل ما يدوّر على سيرفر مش موجود.
    // بس لو مفيش عنوان سيرفر معروف أصلًا (بناء عادي على التليفون). لو البناء
    // جاي بعنوان (SERVER_URL) أو الجهاز عليه عنوان محفوظ، بنكمل عادي.
    if (role == 'main' &&
        (Platform.isAndroid || Platform.isIOS) &&
        AppConfig.baseUrl.isEmpty &&
        _settings.serverUrl.trim().isEmpty) {
      if (!mounted) return;
      setState(() => _stage = _Stage.connect);
      return;
    }
    await _checkLicense();
  }

  Future<void> _checkLicense() async {
    setState(() {
      _stage = _Stage.boot;
      _bootError = null;
      _offlineNote = null;
    });
    // (v1.3.5) الوضع الإجباري: قبل أي شاشة تانية بنسأل السيرفر عن آخر نسخة.
    // لو نسختنا أقدم، مفيش استخدام خالص لحد ما تتحدّث.
    if (await _checkForcedUpdate()) return;
    // وضع الجهاز (رئيسي/فرعي) قبل أي حاجة — القرار بيتحفظ وميتسألش تاني.
    if (_settings.deviceRole.isEmpty) {
      if (!mounted) return;
      setState(() => _stage = _Stage.roleChoice);
      return;
    }
    // الجهاز الفرعي مابيعملش إعداد صيدلية محلي — الإعداد على السيرفر بس.
    if (!_isSub && await _needsLocalSetup()) {
      if (!mounted) return;
      setState(() {
        _gateMessage = null;
        _offlineNote = null;
        _stage = _Stage.setup;
      });
      return;
    }
    // حساب الصيانة: بيتعمل مرة واحدة على السيرفر (الجهاز الرئيسي بس).
    // الفرعي مابيسألش ومابيعملش حساب — الحساب واحد على السيرفر.
    if (!_isSub) {
      final maintenance = await _maintenanceNeeded();
      if (maintenance) {
        if (!mounted) return;
        setState(() => _stage = _Stage.maintenanceSetup);
        return;
      }
    }
    // (v1.3.6) النسخة المحلية بتحفظ الترخيص في LocalLicenseCache مش في
    // licenseJson، فالتشغيل البارد أوفلاين كان بيعتبر الجهاز مش مفعّل ويروح
    // لشاشة الاتصال. بقى أي واحد فيهم كفاية.
    final offlineLicense = await LocalLicenseCache.read();
    // (بند ١/١١ v1.3.7) أي حالة ترخيص محفوظة (حتى تجربة) = الجهاز اتظبط قبل
    // كده، فالتشغيل البارد أوفلاين بيفتح وضع أوفلاين مش شاشة الاتصال.
    final hasLocalActivation = StartupRouter.hasOfflineActivation(
      hasLicenseJson: _settings.licenseJson != null,
      hasCachedLicense: offlineLicense != null,
    );
    // جهاز مش مفعّل ومفيش صيدلية محددة: مفيش أي حاجة نسأل السيرفر عنها —
    // شاشة التفعيل على طول. (كان بيبعت /api/license/status من غير t=slug
    // ومن غير جلسة، فالسيرفر يرد 401 والتطبيق يقع على شاشة خطأ بدل التفعيل.)
    if (!hasLocalActivation && _settings.tenantSlug.isEmpty) {
      // النسخة المحلية: مفيش تفعيل سحابي ولا مفتاح PHARM2. التجربة ١٤ يوم
      // شغالة على السيرفر المحلي نفسه، فبنسأله عن حالتها وبعدها على طول
      // شاشة الدخول (أو شاشة القفل لو التجربة خلصت).
      try {
        final lic = await _api.licenseStatus();
        _license = lic;
        if (!mounted) return;
        setState(() {
          _gateMessage = lic.gateReason;
          _offlineNote = null;
          _stage = lic.trialEnded
              ? (_isSub ? _Stage.subLocked : _Stage.localLock)
              : _Stage.login;
        });
      } on ApiException catch (e) {
        if (!mounted) return;
        setState(() {
          _offlineNote = null;
          _bootError = null;
          // (بند ١٠) سيرفر لسه ما اتعملوش إعداد: الفرعي كان بيقفل على «السيستم
          // غير مفعّل» من غير أي مدخل. دلوقتي بيشوف شاشة فيها زرار يفتح الإعداد
          // على الجهاز ده (يبقى رئيسي) + «حاول تاني».
          if (e.status == 402) {
            _gateMessage = e.message;
            _stage = _Stage.subLocked;
          } else {
            _gateMessage = null;
            _bootError = tr('مش لاقي سيرفر الصيدلية على الشبكة. اتأكد إن جهاز الكاشير شغال وإن الجهازين على نفس الشبكة.');
            _stage = _isSub ? _Stage.connect : _Stage.bootError;
          }
        });
      } catch (_) {
        if (!mounted) return;
        setState(() {
          _gateMessage = null;
          _offlineNote = null;
          _bootError = tr('مش لاقي سيرفر الصيدلية على الشبكة. اتأكد إن جهاز الكاشير شغال وإن الجهازين على نفس الشبكة.');
          _stage = _isSub ? _Stage.connect : _Stage.bootError;
        });
      }
      return;
    }
    try {
      final lic = await _api.licenseStatus();
      _license = lic;
      // (بند ٣ v1.4.2) حالة الترخيص كانت بتتحفظ على الجهاز وقت التفعيل بس،
      // فالكارت أوفلاين كان بيفضل فاضي (اسم عام وشرطات و«دائم»). بنحفظ آخر
      // حالة ناجحة من السيرفر — الاسم والخطة وتاريخ الانتهاء — عشان تتعرض أوفلاين.
      unawaited(_settings.saveLicense(lic).catchError((_) {}));
      final decision = StartupRouter.decide(
        hasLocalActivation: hasLocalActivation,
        hasSession: _settings.sessionCookie?.isNotEmpty == true,
        license: lic,
        serverReachable: true,
      );
      if (decision == StartupScreen.activation) {
        // النسخة المحلية: التجربة خلصت أو المفتاح مش مطابق → شاشة القفل بكود
        // الجهاز وزرار النسخ، مش شاشة التفعيل السحابية.
        // الفرعي: مفيش كود اشتراك ولا مفتاح عليه — بيقول للسيرفر يفعّل نفسه.
        setState(() {
          _gateMessage = lic.gateReason;
          _stage = _isSub
              ? _Stage.subLocked
              : (lic.trialEnded ? _Stage.localLock : _Stage.connect);
        });
        return;
      }
      if (_settings.sessionCookie != null &&
          _settings.sessionCookie!.isNotEmpty) {
        try {
          final boot = await _api.bootstrap();
          final restoredUser = SessionUser.fromBootstrap(boot);
          if (!restoredUser.isSuper &&
              !LoginGuard.matchesTenant(
                LoginGuard.tenantSlugFromBootstrap(boot),
                _settings.tenantSlug,
              )) {
            await _api.logout();
            await _settings.clearSession();
            _user = null;
            _sessionExpired = false;
            setState(() {
              _offlineNote = LoginGuard.tenantMismatchMessage;
              _stage = _Stage.login;
            });
            return;
          }
          _user = restoredUser;
          if (restoredUser.isSuper) {
            _lastPull = null;
            AutoSync.instance.stop();
          } else {
            await ActiveBranch.save(restoredUser.branchId);
            if (_settings.tenantSlug.isNotEmpty) unawaited(_captureContext());
            // (بند ٧ v1.4.1) المزامنة التلقائية ماكانتش بتشتغل خالص لما
            // التطبيق يفتح بجلسة محفوظة (المسار ده مش بيعدي على _login) —
            // فالمعلّق كان بيستنى تدخّل المستخدم والواجهتين كانوا صفر طلبات.
            _startAutoSync();
          }
          _bootstrapKeys = boot.keys.where((k) => k != 'ok').toList();
          setState(() => _stage = _Stage.home);
          return;
        } on ApiException catch (e) {
          if (e.needsDeviceActivation) {
            _license = e.license ?? _license;
            setState(() {
              _gateMessage = e.message;
              _stage = _Stage.connect;
            });
            return;
          }
          // الجلسة انتهت فعلًا (السيرفر بيرفضها) — شاشة دخول بالبريد مليان.
          // مفيش refresh token: الجلسة بتتجدد من نفسها طول ما بتُستخدم.
          await _settings.clearSession();
          _sessionExpired = true;
        }
      }
      setState(() {
        _gateMessage = null;
        _stage = _Stage.login;
      });
    } on ApiException catch (e) {
      final cached = _settings.licenseJson;
      // الجهاز مش مفعّل على السيرفر: شاشة التفعيل مش شاشة خطأ.
      if (e.needsDeviceActivation) {
        _license =
            e.license ??
            (cached != null ? LicenseStatus.fromJson(cached) : null);
        setState(() {
          _gateMessage = e.message;
          _stage = _Stage.connect;
        });
        return;
      }
      if (e.isNetwork) {
        // النسخة المحلية: الجهاز يشتغل من غير السيرفر ٧ أيام كحد أقصى.
        final nowOffline = DateTime.now();
        // ساعة الجهاز رجعت لورا؟ ده تلاعب — بنقفل بدل ما نصدّق التاريخ.
        if (offlineLicense != null && offlineLicense.clockRolledBack(nowOffline)) {
          setState(() {
            _gateMessage = tr(
              'ساعة الجهاز اتغيّرت لورا. وصّل الجهاز بالسيرفر عشان نتحقق من الترخيص من جديد.',
            );
            _stage = _Stage.localLock;
          });
          return;
        }
        if (offlineLicense != null &&
            offlineLicense.licensed &&
            !offlineLicense.usableOffline(nowOffline)) {
          setState(() {
            _gateMessage = trf(
              'الجهاز مش متصل بالسيرفر من {days} يوم. لازم يتصل تاني عشان يفضل شغال.',
              {'days': offlineLicense.offlineDays(nowOffline).toString()},
            );
            _stage = _Stage.localLock;
          });
          return;
        }
        final decision = StartupRouter.decide(
          hasLocalActivation: hasLocalActivation,
          hasSession: _settings.sessionCookie?.isNotEmpty == true,
          license: cached != null ? LicenseStatus.fromJson(cached) : null,
          serverReachable: false,
        );
        if (decision == StartupScreen.activation) {
          setState(() {
            _gateMessage = tr(
              'مفيش اتصال بالخادم. محتاج نت عشان تفعّل الجهاز أول مرة.',
            );
            _stage = _Stage.connect;
          });
          return;
        }
        // (بند ٨ v1.4.1) أوفلاين: الحالة بتتبني من الكاش المحلي (مرخّص/أيام
        // التجربة) مش من JSON قديم كان بيطلّع «مقفل» وشرطات للتجربة.
        _license = _licenseFromCache(offlineLicense, cached);
        // (بند ٧ v1.4.1) تشغيل بارد أوفلاين: المزامنة التلقائية كانت بتتقفل
        // تمامًا، فبيع ومرتجع أوفلاين ماكانوش بيتزامنوا لما الشبكة ترجع.
        // بنشغّلها هنا كمان عشان فحص رجوع الشبكة يشتغل من أول لحظة.
        if (decision == StartupScreen.home) _startAutoSync();
        setState(() {
          _offlineNote = tr(
            'مفيش اتصال بالخادم دلوقتي. الدخول هيتحقق أول ما الشبكة ترجع.',
          );
          _stage = decision == StartupScreen.home ? _Stage.home : _Stage.login;
        });
        return;
      }
      // مش مفعّل: أي خطأ من السيرفر (401 محتاج رابط الصيدلية مثلًا) مش سبب
      // لشاشة خطأ — التفعيل هو المخرج الوحيد، ورسالة السيرفر بتظهر جوه الشاشة.
      if (StartupRouter.decideOnError(hasLocalActivation: hasLocalActivation) ==
          StartupScreen.activation) {
        setState(() {
          _gateMessage = e.message;
          _offlineNote = null;
          _stage = _Stage.connect;
        });
        return;
      }
      setState(() {
        _bootError = e.message;
        // الفرعي مالوش شاشة خطأ: بيروح لشاشة الاتصال (بحث + عنوان يدوي).
        _stage = _isSub ? _Stage.connect : _Stage.bootError;
      });
    } catch (e) {
      if (StartupRouter.decideOnError(hasLocalActivation: hasLocalActivation) ==
          StartupScreen.activation) {
        setState(() {
          _gateMessage = trf('حصل خطأ غير متوقع: {error}', {'error': e});
          _stage = _Stage.connect;
        });
        return;
      }
      setState(() {
        _bootError = trf('حصل خطأ غير متوقع: {error}', {'error': e});
        _stage = _isSub ? _Stage.connect : _Stage.bootError;
      });
    }
  }

  // ignore: unused_element
  Future<LicenseStatus> _activate({
    required String licenseKey,
    required String deviceName,
    required String serverUrl,
    required String tenantSlug,
    required bool ownerLicense,
  }) async {
    // الصيدلية بتتحدد مرة واحدة بس: مسارها بيتخزن مع التفعيل وبيستخدم بعد كده.
    await _settings.saveServer(
      url: serverUrl,
      tenant: ownerLicense ? '' : tenantSlug,
      device: deviceName,
    );
    _rebuildApi();
    final lic = await _api.activate(
      licenseKey: licenseKey,
      deviceName: deviceName,
    );
    await _settings.saveLicense(lic);
    final returnedSlug = lic.slug.isNotEmpty
        ? lic.slug
        : (ownerLicense ? '' : tenantSlug);
    if (returnedSlug.isNotEmpty) {
      await _settings.saveServer(tenant: returnedSlug);
      _rebuildApi();
    }
    _license = lic;
    if (mounted) {
      Future.delayed(const Duration(milliseconds: 900), () {
        if (!mounted) return;
        setState(() {
          _gateMessage = null;
          _offlineNote = null;
          _stage = _Stage.login;
        });
      });
    }
    return lic;
  }

  /// «مالك عام»: مفيش مفتاح ترخيص — بنحفظ عنوان السيرفر، ونسجّل حالة الترخيص
  /// اللي السيرفر بيرجّعها (owner/grandfathered)، وبعدها شاشة الدخول.
  // ignore: unused_element
  Future<void> _ownerContinue({
    required String serverUrl,
    required String deviceName,
  }) async {
    await _settings.saveServer(url: serverUrl, tenant: '', device: deviceName);
    _rebuildApi();
    final lic = await _api.licenseStatus();
    if (!lic.deviceReady) {
      // السيرفر مش بيعتبر النشر owner — منسجّلش حاجة ونقول للمستخدم السبب.
      throw ApiException(
        lic.gateReason.isEmpty
            ? tr('التفعيل محتاج مفتاح ترخيص.')
            : lic.gateReason,
        code: 'owner_not_ready',
      );
    }
    _license = lic;
    await _settings.saveLicense(lic);
    if (!mounted) return;
    setState(() {
      _gateMessage = null;
      _offlineNote = null;
      _stage = _Stage.login;
    });
  }

  Future<void> _login({
    required String email,
    required String password,
    required String pin,
  }) async {
    try {
      if (pin.isNotEmpty) {
        await _api.loginPin(email: email, pin: pin);
      } else {
        await _api.loginPassword(email: email, password: password);
      }
    } on ApiException catch (e) {
      if (e.status == 401) {
        // رسالة واضحة: غالبًا الحساب مش تابع للصيدلية المفعّلة على الجهاز.
        throw ApiException(
          LoginGuard.unauthorizedMessage(_settings.tenantSlug),
          code: e.code,
          status: e.status,
          data: e.data,
        );
      }
      rethrow;
    }
    await _settings.saveLastEmail(email);
    await _settings.saveSession(_api.sessionCookie, null);
    try {
      final boot = await _api.bootstrap();
      final user = SessionUser.fromBootstrap(boot);
      // حساب المالك العام لا يتبع صيدلية؛ كل الحسابات العادية تظل مربوطة بترخيص الجهاز.
      final bootSlug = LoginGuard.tenantSlugFromBootstrap(boot);
      if (!user.isSuper &&
          !LoginGuard.matchesTenant(bootSlug, _settings.tenantSlug)) {
        await _api.logout();
        await _settings.clearSession();
        throw ApiException(
          LoginGuard.tenantMismatchMessage,
          code: 'tenant_mismatch',
          status: 403,
        );
      }
      _bootstrapKeys = boot.keys.where((k) => k != 'ok').toList();
      await _settings.saveSession(_api.sessionCookie, user);
      _user = user;
      if (user.isSuper) {
        // المالك العام يدخل على المنصة فقط، ولا يقرأ قاعدة صيدلية محلية.
        _lastPull = null;
        AutoSync.instance.stop();
      } else {
        await LocalDb.logSession(user);
        if (_settings.tenantSlug.isNotEmpty) unawaited(_captureContext());
        await _pullCatalog();
        await ActiveBranch.save(user.branchId);
        _startAutoSync();
      }
      if (mounted) setState(() {});
      if (!mounted) return;
      setState(() {
        _offlineNote = null;
        _stage = _Stage.home;
      });
    } on ApiException catch (e) {
      if (e.needsDeviceActivation) {
        _license = e.license ?? _license;
        if (!mounted) return;
        setState(() {
          _gateMessage = e.message;
          _stage = _Stage.connect;
        });
        return;
      }
      rethrow;
    }
  }

  /// (بند ٨ v1.4.1) حالة ترخيص للعرض أوفلاين من الكاش المحلي.
  /// الكاش عنده «مرخّص؟» و«أيام التجربة»، والـJSON القديم عنده الاسم والانتهاء.
  LicenseStatus? _licenseFromCache(LocalLicenseState? state, Map<String, dynamic>? cached) {
    if (state == null) return cached != null ? LicenseStatus.fromJson(cached) : null;
    final trial = !state.licensed;
    // (بند ٣ v1.4.2) الكارت أوفلاين كان بيعرض اسم عام وشرطات و«دائم» لأن
    // الخطة والتاريخ والاسم مكانوا محفوظين. بقوا بيتاخدوا من آخر حالة محفوظة
    // من السيرفر، وبنرجع للحالة المحلية بس لو مفيش كاش.
    final cachedPlan = (cached?['plan'] ?? '').toString().trim();
    final plan = cachedPlan.isNotEmpty
        ? cachedPlan
        : (trial ? 'trial' : (state.licensed ? 'local' : 'trial'));
    return LicenseStatus.fromJson({
      ...?cached,
      'activated': state.licensed,
      'valid': state.licensed || state.trialDaysLeft > 0,
      'trial_ended': trial && state.trialDaysLeft <= 0,
      'expired': false,
      'plan': plan,
      'days_left': state.trialDaysLeft,
      'expires_at': (cached?['expires_at'] ?? '').toString(),
      'client_name': (cached?['client_name'] ?? '').toString(),
      'message': '',
    });
  }

  /// (بند ٧ v1.4.1) تشغيل المزامنة التلقائية مرة واحدة من أي مسار بيوصل
  /// للرئيسية — مش من مسار الدخول بس.
  void _startAutoSync() {
    if (_user == null || _user!.isSuper) return;
    AutoSync.instance.start(_api);
    unawaited(_cacheLicenseState());
    _autoBackup();
  }

  /// بيحفظ حالة الترخيص وآخر تحقق على الجهاز (مهلة ٧ أيام بدون سيرفر).
  Future<void> _cacheLicenseState() async {
    try {
      final body = await _api.raw('GET', '/api/local/license');
      await LocalLicenseCache.saveFromServer(body);
    } catch (_) {
      // السيرفر مش متاح أو المسار مش موجود — بنكمل بالحالة المحفوظة.
    }
  }

  /// نسخة احتياطية تلقائية يومية (مرة واحدة في اليوم، بتحتفظ بآخر ٧).
  Future<void> _autoBackup() async {
    try {
      final dbPath = await LocalDb.databasePathForPlatform();
      final service = BackupService(
        databasePath: dbPath,
        backupDir:
            '${File(dbPath).parent.path}${Platform.pathSeparator}backups',
      );
      await service.autoDailyIfNeeded();
    } catch (_) {
      // النسخة التلقائية مش حرجة — لو فشلت المستخدم يقدر يعملها يدويًا.
    }
  }

  /// سحب بيانات النظام (أصناف/تشغيلات/عملاء/موردين) للقاعدة المحلية.
  /// سحب + مصالحة: بيضيف الناقص ويصحح الأرقام من غير ما يمسح الطابور.
  Future<PullReport?> _pullCatalog() async {
    try {
      final reconciled = await CatalogSync(api: _api).reconcile();
      final report = PullReport(
        products: reconciled.products,
        batches: reconciled.batches,
        error: reconciled.ok ? null : reconciled.error,
      );
      _lastPull = report;
      return report;
    } catch (e) {
      _lastPull = PullReport(error: e.toString());
      return _lastPull;
    }
  }

  /// مزامنة: رفع العمليات المعلّقة ثم سحب بيانات النظام.
  Future<String> _sync() async {
    final report = await SyncEngine(api: _api).push();
    final pulled = await _pullCatalog();
    if (pulled != null && pulled.error == null) {
      return '${report.summary} · ${pulled.summary}';
    }
    return report.summary;
  }

  void _onProfileUpdated(AccountProfile profile) {
    final current = _user;
    if (current == null ||
        current.id != profile.id ||
        current.isSuper != profile.isSuper) {
      return;
    }
    final updated = current.copyWithProfile(
      name: profile.name,
      email: profile.email,
      phone: profile.phone,
      avatar: profile.avatar,
    );
    _user = updated;
    unawaited(_settings.saveSession(_api.sessionCookie, updated));
    if (mounted) setState(() {});
  }

  /// دخول المالك العام من صفحة الدخول: عنوان السيرفر + بريد + كلمة مرور.
  /// من غير مفتاح ترخيص ومن غير جهاز مفعّل، ومن غير ربط بصيدلية.
  Future<void> _ownerLogin({
    required String serverUrl,
    required String email,
    required String password,
  }) async {
    final url = LocalConnectScreen.normalize(serverUrl);
    if (url.isEmpty) {
      throw ApiException(tr('أدخل عنوان السيرفر'), code: 'server_url_required');
    }
    await _settings.saveServer(url: url, tenant: '', device: _settings.deviceName);
    _rebuildApi();
    try {
      await _api.loginPassword(email: email, password: password);
    } on ApiException catch (e) {
      if (e.status == 401) {
        throw ApiException(tr('البريد أو كلمة المرور غير صحيحة'), code: e.code, status: e.status, data: e.data);
      }
      rethrow;
    }
    final boot = await _api.bootstrap();
    final user = SessionUser.fromBootstrap(boot);
    if (!user.isSuper) {
      await _api.logout();
      await _settings.clearSession();
      throw ApiException(tr('الحساب ده مش حساب مالك عام.'), code: 'not_super');
    }
    _bootstrapKeys = boot.keys.where((k) => k != 'ok').toList();
    await _settings.saveSession(_api.sessionCookie, user);
    _lastPull = null;
    AutoSync.instance.stop();
    _ownerMode = true;
    _user = user;
    if (!mounted) return;
    setState(() {
      _offlineNote = null;
      _stage = _Stage.home;
    });
  }

  Future<void> _logout() async {
    _ownerMode = false;
    AutoSync.instance.stop();
    await _api.logout();
    await _settings.clearSession();
    if (!mounted) return;
    setState(() {
      _user = null;
      _bootstrapKeys = const [];
      _stage = _Stage.login;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (!_ready) {
      return Scaffold(
        body: Center(
          child: CircularProgressIndicator(color: PharmColors.primaryOf(context)),
        ),
      );
    }
    switch (_stage) {
      case _Stage.roleChoice:
        return DeviceRoleScreen(onPick: _chooseRole);
      case _Stage.subLocked:
        return _SubLockedNotice(
          message: _gateMessage,
          onRetry: _checkLicense,
          onChangeRole: () async {
            await _settings.saveDeviceRole('main');
            await _checkLicense();
          },
        );
      case _Stage.forcedUpdate:
        return ForcedUpdateScreen(
          info: _forcedUpdate ?? const ServerVersionInfo(
            currentVersion: '', latestVersion: '', minVersion: '', settingsVersion: 0),
          currentVersion: _versionLabel,
          baseUrl: _settings.serverUrl,
          onRetry: _checkLicense,
        );
      case _Stage.boot:
        return const _BootScreen();
      case _Stage.bootError:
        return _BootErrorScreen(
          message: _bootError ?? tr('مشكلة في الاتصال'),
          initialUrl: _settings.serverUrl,
          onRetry: _checkLicense,
          onManualUrl: _connectToServer,
        );
      case _Stage.setup:
        return LocalSetupScreen(api: _api, onDone: _checkLicense);
      case _Stage.maintenanceSetup:
        return MaintenanceSetupScreen(
          api: MaintenanceApi(_api.baseUrl),
          onDone: _checkLicense,
        );
      case _Stage.connect:
        // النسخة المحلية: مفيش شاشة تفعيل سحابية — بنوصل بسيرفر الصيدلية.
        return LocalConnectScreen(
          initialUrl: _settings.serverUrl,
          onConnect: _connectToServer,
        );
      case _Stage.localLock:
        return LocalLockScreen(
          api: _api,
          reason: _gateMessage,
          onUnlocked: _checkLicense,
        );
      case _Stage.login:
        return LoginScreen(
          key: ValueKey('login-$_ownerMode'),
          license: _license,
          initialOwnerMode: _ownerMode,
          onOwnerLogin: _ownerLogin,
          offlineNote: _sessionExpired
              ? tr('انتهت الجلسة — سجّل الدخول تاني')
              : _offlineNote,
          initialEmail: _settings.lastEmail,
          sessionExpired: _sessionExpired,
          onLogin: _login,
          onMaintenance: _openMaintenance,
        );
      case _Stage.home:
        final user =
            _user ?? const SessionUser(id: 0, name: '', email: '', role: '');
        return AuthenticatedLanding(
          user: user,
          license: _license,
          settings: _settings,
          bootstrapKeys: _bootstrapKeys,
          onLogout: _logout,
          onSync: _sync,
          api: _api,
          pullNote: _lastPull?.error == null
              ? null
              : trf('مش قادر أسحب بيانات النظام: {error}', {
                  'error': _lastPull!.error,
                }),
          prefs: widget.prefs,
          versionLabel: _versionLabel,
          onProfileUpdated: _onProfileUpdated,
          ownerRepository: PlatformOwnerRepository(_api),
          accountRepository: AccountRepository(_api),
        );
    }
  }
}

class _BootScreen extends StatelessWidget {
  const _BootScreen();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const BrandMark(size: 84),
            const SizedBox(height: 20),
            Text(
              tr('💊 جاري تحميل الصيدلية...'),
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w600,
                color: PharmColors.primaryOf(context),
              ),
            ),
            const SizedBox(height: 18),
            const SizedBox(
              height: 26,
              width: 26,
              child: CircularProgressIndicator(strokeWidth: 2.6),
            ),
          ],
        ),
      ),
    );
  }
}

class _BootErrorScreen extends StatefulWidget {
  const _BootErrorScreen({
    required this.message,
    required this.onRetry,
    required this.initialUrl,
    required this.onManualUrl,
  });

  final String message;
  final Future<void> Function() onRetry;

  /// العنوان المحفوظ على الجهاز — بيتحط جاهز في الخانة.
  final String initialUrl;

  /// عنوان يدوي: بيتحفظ وبيتعاد الفحص بيه (لو البحث التلقائي فشل).
  final Future<void> Function(String url) onManualUrl;

  @override
  State<_BootErrorScreen> createState() => _BootErrorScreenState();
}

class _BootErrorScreenState extends State<_BootErrorScreen> {
  late final _url = TextEditingController(text: widget.initialUrl);
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _url.dispose();
    super.dispose();
  }

  Future<void> _connect() async {
    final raw = _url.text.trim();
    if (raw.isEmpty) {
      setState(() => _error = tr('اكتب عنوان السيرفر الأول'));
      return;
    }
    // «192.168.1.10:8787» من غير http:// لازم تشتغل زيها زي العنوان الكامل.
    final url = LocalConnectScreen.normalize(raw);
    if (url.isEmpty) {
      setState(() => _error = tr('عنوان السيرفر غير صحيح. اكتبه زي 192.168.1.10:8787'));
      return;
    }
    // 127.0.0.1 على الموبايل = الموبايل نفسه. مقبول على ويندوز بس (السيرفر
    // ممكن يكون على نفس الجهاز).
    final host = Uri.parse(url).host;
    if ((Platform.isAndroid || Platform.isIOS) &&
        (host == '127.0.0.1' || host == 'localhost' || host == '::1')) {
      setState(() => _error = tr('127.0.0.1 معناه الجهاز نفسه. على الموبايل اكتب عنوان جهاز الكاشير على الشبكة.'));
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.onManualUrl(url);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } catch (e) {
      if (mounted) setState(() => _error = trf('حصل خطأ غير متوقع: {error}', {'error': e}));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: AuthBackground(
        child: PharmCard(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.cloud_off_rounded,
                size: 46,
                color: PharmColors.warnOf(context),
              ),
              const SizedBox(height: 12),
              Text(
                tr('تعذر الوصول للنظام'),
                style: const TextStyle(
                  fontSize: 19,
                  fontWeight: FontWeight.w700,
                ),
              ),
              SizedBox(height: 8),
              Text(
                widget.message,
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: PharmColors.mutedOf(context),
                  height: 1.6,
                ),
              ),
              const SizedBox(height: 18),
              FieldLabel(tr('عنوان السيرفر (يدوي)')),
              TextField(
                key: const ValueKey('boot-server-url'),
                controller: _url,
                enabled: !_busy,
                textDirection: TextDirection.ltr,
                keyboardType: TextInputType.url,
                decoration: InputDecoration(
                  hintText: '192.168.1.10:8787',
                  helperText: tr('العنوان بتلاقيه من ipconfig على جهاز الكاشير — سطر IPv4'),
                  helperMaxLines: 2,
                ),
              ),
              if (_error != null) ...[
                const SizedBox(height: 8),
                Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.error),
                ),
              ],
              const SizedBox(height: 12),
              PrimaryButton(
                label: tr('اتصال'),
                icon: Icons.link_rounded,
                busy: _busy,
                onPressed: _connect,
              ),
              const SizedBox(height: 8),
              TextButton(
                onPressed: _busy ? null : widget.onRetry,
                child: Text(tr('حاول تاني')),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// الجهاز الفرعي لما السيرفر نفسه يبقى محتاج تفعيل/تجديد.
///
/// **مفيش كود اشتراك ولا مفتاح هنا** — التفعيل على جهاز السيرفر بس، والفرعي
/// بيقول للمستخدم يكلّم مالك السيرفر.
class _SubLockedNotice extends StatelessWidget {
  const _SubLockedNotice({
    required this.message,
    required this.onRetry,
    required this.onChangeRole,
  });

  final String? message;
  final Future<void> Function() onRetry;
  final Future<void> Function() onChangeRole;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      key: const ValueKey('sub-locked'),
      backgroundColor: PharmColors.bg,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(18),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Icon(Icons.dns_outlined, size: 40, color: PharmColors.warnOf(context)),
                  const SizedBox(height: 10),
                  Text(
                    tr('السيرفر محتاج تفعيل'),
                    textAlign: TextAlign.center,
                    style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.w800,
                        color: PharmColors.inkOf(context)),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    // (بند ١٠) رسالة السيرفر نفسها بتظهر (زي «السيستم غير مفعّل»)
                    // بدل نص عام، ومعاها طريق واضح للإعداد.
                    (message ?? '').trim().isEmpty
                        ? tr('جهاز السيرفر محتاج مفتاح تفعيل أو تجديد. التفعيل بيتعمل على جهاز السيرفر نفسه — كلم مالك السيرفر.')
                        : (message ?? '').trim(),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, height: 1.6, color: PharmColors.mutedOf(context)),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    tr('لو السيرفر لسه ما اتعملوش إعداد، الإعداد (اسم الصيدلية وحساب المالك) بيتعمل مرة واحدة على جهاز السيرفر — اضغط الزرار اللي تحت لو الجهاز ده هو السيرفر.'),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, height: 1.6, color: PharmColors.mutedOf(context)),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    tr('الدعم: 01206705729'),
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: PharmColors.inkOf(context)),
                  ),
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    onPressed: () => onRetry(),
                    icon: const Icon(Icons.refresh_rounded, size: 18),
                    label: Text(tr('حاول تاني')),
                  ),
                  const SizedBox(height: 6),
                  TextButton(
                    onPressed: () => onChangeRole(),
                    child: Text(tr('الجهاز ده هو جهاز السيرفر — غيّر الوضع')),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
