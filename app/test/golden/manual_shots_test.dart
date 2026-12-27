// لقطات دليل التركيب ودليل المستخدم: صور PNG حقيقية من شاشات التطبيق،
// مقاس موبايل (390×844)، عربي، وببيانات صيدلية واقعية.
//
// التشغيل: flutter test test/golden/manual_shots_test.dart --update-goldens
@Tags(['golden'])
library;

import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pharmacy_native/app/app_prefs.dart';
import 'package:pharmacy_native/app/i18n.dart';
import 'package:pharmacy_native/app/theme.dart';
import 'package:pharmacy_native/data/api_client.dart';
import 'package:pharmacy_native/data/local_db.dart';
import 'package:pharmacy_native/data/maintenance_api.dart';
import 'package:pharmacy_native/data/product_repository.dart';
import 'package:pharmacy_native/data/receipt.dart';
import 'package:pharmacy_native/data/dashboard_repository.dart';
import 'package:pharmacy_native/data/inventory_repository.dart';
import 'package:pharmacy_native/data/marketing_repository.dart';
import 'package:pharmacy_native/data/report_repository.dart';
import 'package:pharmacy_native/data/return_repository.dart';
import 'package:pharmacy_native/data/sale_repository.dart';
import 'package:pharmacy_native/data/models.dart';
import 'package:pharmacy_native/data/storage.dart';
import 'package:pharmacy_native/features/dashboard/dashboard_screen.dart';
import 'package:pharmacy_native/features/inventory/inventory_screen.dart';
import 'package:pharmacy_native/features/invoices/invoices_screen.dart';
import 'package:pharmacy_native/features/marketing/offers_screen.dart';
import 'package:pharmacy_native/features/pos/pos_screen.dart';
import 'package:pharmacy_native/features/products/products_screen.dart';
import 'package:pharmacy_native/features/reports/reports_screen.dart';
import 'package:pharmacy_native/features/settings/barcode_settings_screen.dart';
import 'package:pharmacy_native/features/settings/devices_screen.dart';
import 'package:pharmacy_native/features/settings/general_settings_screen.dart';
import 'package:pharmacy_native/features/settings/printer_settings_screen.dart';
import 'package:pharmacy_native/features/settings/license_status_screen.dart';
import 'package:pharmacy_native/screens/device_role_screen.dart';
import 'package:pharmacy_native/screens/local_connect_screen.dart';
import 'package:pharmacy_native/screens/maintenance_screens.dart';
import 'package:pharmacy_native/screens/local_lock_screen.dart';
import 'package:pharmacy_native/screens/login_screen.dart';
import 'package:pharmacy_native/screens/local_setup_screen.dart';
import 'package:pharmacy_native/widgets/app_sidebar.dart';
import 'package:pharmacy_native/widgets/common.dart';
import 'package:pharmacy_native/widgets/invoice_document.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart' hide Batch;

Future<void> _loadFonts() async {
  final home = Platform.environment['HOME'] ?? Platform.environment['USERPROFILE'] ?? '';
  final flutterRoot = (Platform.environment['FLUTTER_ROOT'] ?? '').trim();
  final icons = [
    if (flutterRoot.isNotEmpty)
      '$flutterRoot/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
    '$home/sdk/flutter/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
  ].where((p) => File(p).existsSync()).join();
  for (final entry in {
    'Tajawal': [
      'assets/fonts/Tajawal-Regular.ttf',
      'assets/fonts/Tajawal-Bold.ttf',
      'assets/fonts/Tajawal-Medium.ttf',
    ],
    if (icons.isNotEmpty) 'MaterialIcons': [icons],
  }.entries) {
    final loader = FontLoader(entry.key);
    for (final path in entry.value) {
      final bytes = File(path).readAsBytesSync();
      loader.addFont(Future.value(ByteData.view(bytes.buffer)));
    }
    await loader.load();
  }
}

void _noop(BuildContext context) {}

const Size _phone = Size(390, 844);

Widget _app(Widget child) => MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: buildPharmacyTheme(palette: PharmPalette.all.first),
      builder: (context, widget) => Directionality(
        textDirection: TextDirection.rtl,
        child: widget ?? const SizedBox.shrink(),
      ),
      home: child,
    );

/// سيرفر وهمي بيرد على مسارات النسخة المحلية + التقارير + الإعدادات.
ApiClient _api({bool setupNeeded = false, bool locked = true, String plan = 'M'}) => ApiClient(
      baseUrl: 'http://127.0.0.1:8787',
      deviceId: 'desk-1',
      tenantSlug: 'main',
      localEdition: true,
      httpClient: MockClient((req) async {
        Map<String, dynamic> body;
        var status = 200;
        final path = req.url.path;
        if (path == '/api/local/setup') {
          body = {'ok': true, 'needed': setupNeeded, 'pharmacy_name': '', 'users': 0};
        } else if (path == '/api/local/devices') {
          body = {
            'ok': true,
            'limit': 3,
            'devices': [
              {'install_id': 'desk-aaaa-1111-2222', 'name': 'كاشير الكاشير', 'blocked': 0, 'last_seen': '2026-12-27 14:02'},
              {'install_id': 'desk-bbbb-3333-4444', 'name': 'جهاز المخزن', 'blocked': 0, 'last_seen': '2026-12-27 12:40'},
              {'install_id': 'desk-cccc-5555-6666', 'name': 'جهاز قديم', 'blocked': 1, 'last_seen': '2026-12-20 09:15'},
            ],
          };
        } else if (path == '/api/local/maintenance/overview') {
          body = {
            'ok': true,
            'version': '1.2.1',
            'edition': 'local',
            'pharmacy': 'صيدلية النور',
            'counts': {'products': 412, 'customers': 186, 'users': 4, 'sales_today': 27, 'sales_total': 5128},
            'license': {'licensed': false, 'plan': 'trial', 'locked': false, 'trial_days_left': 9, 'expires_at': ''},
            'devices': {'limit': 3, 'active': 2, 'blocked': 0},
            'backups': {'count': 7, 'latest': 'pharmadesk_backup_20261227_030000.db', 'latest_bytes': 745472},
            'db': {'file': '/data/pharmadesk.db', 'bytes': 2411724},
            'logs': {'dir': '/data/logs', 'latest': 'server-2026-12-27.log', 'files': 12},
            'server_time': '2026-12-27T15:00:00.000Z',
            'uptime_seconds': 3720,
          };
        } else if (path == '/api/local/license') {
          body = {
            'ok': true,
            'licensed': !locked,
            'locked': locked,
            'device_code': 'DC1-ZYJ6-PN07-R9Z3-N9XQ',
            'trial': {'days_left': 14, 'days_total': 14, 'expired': false},
            'license': plan.isEmpty
                ? null
                : {'plan': 'monthly', 'planCode': plan, 'planLabel': 'شهري'},
          };
        } else if (path == '/api/local/license/plans') {
          body = {
            'ok': true,
            'plans': [
              {'code': 'M', 'label': 'شهري', 'price': 500, 'days': 30},
              {'code': 'Q', 'label': 'ربع سنوي', 'price': 1500, 'days': 90},
              {'code': 'H', 'label': 'نصف سنوي', 'price': 3000, 'days': 180},
              {'code': 'Y', 'label': 'سنوي', 'price': 6000, 'days': 365},
              {'code': 'P', 'label': 'دائم', 'price': 15000, 'days': 0},
            ],
          };
        } else if (path == '/api/local/license/request') {
          body = {'ok': true, 'request_code': 'REQ2-ZYJ6-PN07-R9Z3-N9XQ-A7E0'};
        } else if (path == '/api/reports') {
          body = {
            'ok': true,
            'summary': {
              'n': 128,
              'total': 18450.5,
              'subtotal': 18450.5,
              'tax': 0,
              'rounding': 0,
              'cash': 15620.5,
              'card': 2130.0,
              'wallet': 700.0,
              'credit': 0,
              'discount': 0,
              'offers': 0,
            },
            // الربح والتكلفة من نفس شكل السيرفر: {p, cogs}.
            'profit': {'p': 5120.75, 'cogs': 13329.75},
            'expenses': {'t': 640.0},
            // دفتر الأستاذ — المصدر الرسمي للصافي في الشاشة.
            'profit_ledger': {'gross_profit': 5120.75, 'profit': 4480.75},
            // إجمالي المصروفات في دفتر الأستاذ **شامل** تكلفة البضاعة (5010)،
            // و`profit = revenue - expenses` — فـ640 مصروفات إدارية + 13329.75
            // تكلفة بضاعة = 13969.75، والصافي 4480.75. (الأرقام متسقة.)
            'expenses_ledger': {'total': 13969.75},
            'days': [
              {'d': '2026-12-20', 'n': 21, 'total': 2980.0},
              {'d': '2026-12-21', 'n': 26, 'total': 3410.5},
              {'d': '2026-12-22', 'n': 18, 'total': 2265.0},
              {'d': '2026-12-23', 'n': 30, 'total': 4120.0},
              {'d': '2026-12-24', 'n': 15, 'total': 1980.0},
              {'d': '2026-12-25', 'n': 18, 'total': 3695.0},
            ],
            'top': [
              {'name': 'أوجمنتين ١ جم ١٤ قرص', 'qty': 42, 'revenue': 6090.0, 'profit': 1827.0},
              {'name': 'بانادول إكسترا ٢٤ قرص', 'qty': 38, 'revenue': 1140.0, 'profit': 456.0},
              {'name': 'كونجستال ٢٠ قرص', 'qty': 25, 'revenue': 875.0, 'profit': 350.0},
            ],
          };
        } else if (path == '/api/dashboard') {
          body = {
            'ok': true,
            'dashboard': {
              'today': {'n': 18, 'total': 3695.0, 'cash': 3120.0, 'card': 425.0, 'wallet': 150.0},
              // ربح البيع من بنود الفواتير (قبل الخصومات) — الرقم اللي في اللوحة.
              'profit': 1110.0,
              'stock': {'value': 68420.0, 'batches': 214},
              'alerts': {'expiry': 6, 'low': 4, 'chronic': 3, 'claims': 2},
              'week': [
                {'d': '2026-12-20', 'n': 21, 'total': 2980.0},
                {'d': '2026-12-21', 'n': 26, 'total': 3410.5},
                {'d': '2026-12-22', 'n': 18, 'total': 2265.0},
                {'d': '2026-12-23', 'n': 30, 'total': 4120.0},
                {'d': '2026-12-24', 'n': 15, 'total': 1980.0},
                {'d': '2026-12-25', 'n': 18, 'total': 3695.0},
              ],
            },
          };
        } else if (path == '/api/offers' && req.method == 'POST') {
          // نفس رد السيرفر المحلي بعد التحقق الجديد.
          status = 400;
          body = {'ok': false, 'error': 'نسبة الخصم لازم تكون رقم من 0 إلى 100'};
        } else if (path == '/api/offers') {
          body = {
            'ok': true,
            'rows': [
              {'title': 'خصم ١٠٪ على المضادات الحيوية', 'description': 'طول شهر ديسمبر', 'discount_percent': 10, 'category': 'مضاد حيوي'},
              {'title': 'عرض الفيتامينات', 'description': '', 'discount_percent': 15, 'category': 'فيتامينات'},
            ],
          };
        } else if (path == '/api/coupons') {
          body = {
            'ok': true,
            'rows': [
              {'code': 'NOUR10', 'discount_percent': 10, 'used_count': 4, 'max_uses': 50},
              {'code': 'WELCOME', 'discount_percent': 0, 'discount_amount': 25, 'used_count': 7, 'max_uses': null},
            ],
          };
        } else if (path == '/api/settings') {
          body = {
            'ok': true,
            'settings': {
              'pharmacy_name': 'صيدلية النور',
              'phone': '0100 123 4567',
              'address': '١٢ شارع الجيش — المنصورة',
              'tax_rate': '0',
              'invoice_prefix': 'NOUR',
            },
          };
        } else {
          body = {'ok': true, 'rows': <dynamic>[], 'products': <dynamic>[], 'customers': <dynamic>[]};
        }
        return http.Response(jsonEncode(body), status,
            headers: {'content-type': 'application/json; charset=utf-8'});
      }),
    );

/// بيانات صيدلية واقعية: أصناف بأسعار وكميات، عملاء، فاتورتين، ومرتجع.
Future<void> _seed(Database db) async {
  final products = [
    [1, 'أوجمنتين ١ جم ١٤ قرص', 'AMOX-1', 'أموكسيسيلين', 'مضاد حيوي', 145.0, 14.5, 24],
    [2, 'بانادول إكسترا ٢٤ قرص', 'PAN-24', 'باراسيتامول', 'مسكن', 42.0, 4.2, 60],
    [3, 'كونجستال ٢٠ قرص', 'CONG-20', 'كلورفينيرامين', 'برد', 35.0, 3.5, 48],
    [4, 'فولتارين جيل ٥٠ جم', 'VOL-50', 'ديكلوفيناك', 'موضعي', 88.0, 8.8, 12],
    [5, 'أوميبرازول ٢٠ مجم ١٤ كبسولة', 'OME-20', 'أوميبرازول', 'معدة', 66.0, 6.6, 30],
    [6, 'زيرتك ١٠ مجم ١٠ أقراص', 'ZIR-10', 'سيتريزين', 'حساسية', 30.0, 3.0, 36],
    [7, 'فيتامين د ٥٠٠٠٠', 'VD-50', 'كوليكالسيفيرول', 'فيتامينات', 120.0, 12.0, 18],
    [8, 'شراب تاسيتين ١٠٠ مل', 'TUS-100', 'ديكستروميثورفان', 'كحة', 55.0, 5.5, 20],
  ];
  for (final p in products) {
    await db.insert('products', {
      'id': p[0],
      'server_id': p[0],
      'name': p[1],
      'barcode': p[2],
      'active_ingredient': p[3],
      'category': p[4],
      'form': 'أقراص',
      'price_box': p[5],
      'price_strip': p[6],
      'units_per_box': 10,
      'tablets_per_strip': 10,
      'stock_strips': p[7],
      'on_server': 1,
      'is_active': 1,
    });
    await db.insert('batches', {
      'id': p[0],
      'server_id': p[0],
      'product_id': p[0],
      'batch_no': 'B-${p[0]}00',
      'expiry_date': '2028-06-30',
      'qty_strips': p[7],
      'cost_strip': (p[6] as double) * 0.7,
    });
  }
  await db.insert('customers', {
    'id': 1,
    'server_id': 1,
    'name': 'محمود السيد',
    'phone': '01122334455',
    'balance': 0,
  });
  final now = DateTime.now();
  final stamp = (int minutesAgo) =>
      now.subtract(Duration(minutes: minutesAgo)).toIso8601String();
  final invoices = [
    [1, 'NOUR-000128', 129.0, 1, stamp(12)],
    [2, 'NOUR-000127', 88.0, 0, stamp(48)],
    [3, 'NOUR-000126', 213.5, 0, stamp(96)],
  ];
  for (final inv in invoices) {
    await db.insert('sales', {
      'id': inv[0],
      'server_id': inv[0],
      'invoice_no': inv[1],
      'status': 'completed',
      'payment_method': 'cash',
      'subtotal': inv[2],
      'total': inv[2],
      'paid': inv[2],
      'paid_cash': inv[2],
      'customer_id': (inv[3] as int) == 1 ? 1 : null,
      'user_name': 'منى عبد الله',
      'branch_id': 1,
      'created_at': inv[4],
    });
  }
  await db.insert('sale_items', {
    'sale_id': 1,
    'server_id': 101,
    'product_id': 1,
    'product_name': 'أوجمنتين ١ جم ١٤ قرص',
    'batch_id': 1,
    'qty_strips': 2,
    'qty': 2,
    'unit': 'strip',
    'unit_factor': 1,
    'price': 14.5,
    'total': 29.0,
  });
  await db.insert('sale_items', {
    'sale_id': 1,
    'server_id': 102,
    'product_id': 2,
    'product_name': 'بانادول إكسترا ٢٤ قرص',
    'batch_id': 2,
    'qty_strips': 10,
    'qty': 10,
    'unit': 'strip',
    'unit_factor': 1,
    'price': 10.0,
    'total': 100.0,
  });
  await db.insert('returns', {
    'id': 1,
    'server_id': 1,
    'sale_id': 2,
    'invoice_no': 'NOUR-000127',
    'total': 8.8,
    'reason': 'الشريط مفتوح',
    'user_name': 'منى عبد الله',
    'refund_method': 'cash',
    'created_at': stamp(30),
  });
  await db.insert('return_items', {
    'return_id': 1,
    'product_id': 4,
    'product_name': 'فولتارين جيل ٥٠ جم',
    'batch_id': 4,
    'qty_strips': 1,
    'price': 8.8,
    'total': 8.8,
  });
}

ReceiptData _receipt() => ReceiptData(
      pharmacyName: 'صيدلية النور',
      pharmacyCode: 'NOUR',
      branchName: 'الفرع الرئيسي',
      invoiceNo: 'NOUR-000128',
      dateTime: DateTime(2026, 12, 26, 17, 42),
      cashierName: 'منى عبد الله',
      phone: '0100 123 4567',
      paymentMethod: 'cash',
      customerName: 'محمود السيد',
      lines: const [
        ReceiptLine(name: 'أوجمنتين ١ جم ١٤ قرص', qty: 2, unitPrice: 14.5, total: 29, unitLabel: 'شريط'),
        ReceiptLine(name: 'بانادول إكسترا ٢٤ قرص', qty: 10, unitPrice: 10, total: 100, unitLabel: 'شريط'),
      ],
      subtotal: 129,
      total: 129,
      paid: 150,
      change: 21,
      footer: 'شكرًا لتعاملكم معنا — الشفاء التام بإذن الله',
    );

/// عميل صيانة وهمي بيرجّع نفس شكل رد السيرفر الحقيقي.
MaintenanceApi _maint() => MaintenanceApi(
      'http://127.0.0.1:8787',
      httpClient: MockClient((req) async {
        final body = {
          'ok': true,
          'version': '1.2.1',
          'edition': 'local',
          'pharmacy': 'صيدلية النور',
          'counts': {'products': 412, 'customers': 186, 'users': 4, 'sales_today': 27, 'sales_total': 5128},
          'license': {'licensed': false, 'plan': 'trial', 'locked': false, 'trial_days_left': 9, 'expires_at': ''},
          'devices': {'limit': 3, 'active': 2, 'blocked': 0},
          'backups': {'count': 7, 'latest': 'pharmadesk_backup_20261227_030000.db', 'latest_bytes': 745472},
          'db': {'file': '/data/pharmadesk.db', 'bytes': 2411724},
          'logs': {'dir': '/data/logs', 'latest': 'server-2026-12-27.log', 'files': 12},
          'server_time': '2026-12-27T15:00:00.000Z',
          'uptime_seconds': 3720,
        };
        return http.Response(jsonEncode(body), 200,
            headers: {'content-type': 'application/json; charset=utf-8'});
      }),
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  sqfliteFfiInit();

  late Database db;
  late ApiClient api;

  setUpAll(() async {
    await _loadFonts();
    I18n.setFromCode('ar');
  });

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    // قاعدة على ملف باسم فريد لكل اختبار: الـin-memory المشترك بيتعاد استخدامه
    // فيولّد UNIQUE constraint، والقفل في tearDown بيطلع database_closed.
    final path =
        '${Directory.systemTemp.path}/pd_shots_${DateTime.now().microsecondsSinceEpoch}.db';
    db = await databaseFactoryFfi.openDatabase(path);
    await LocalDb.createSchema(db);
    await _seed(db);
    api = _api();
  });

  // مش بنقفل القاعدة: الشاشات ساعات لسه بتقرا منها بعد آخر frame، والقفل بيطلع
  // database_closed بعد ما الاختبار يخلص. كل اختبار له ملف قاعدة خاص بيه.
  tearDown(() async {});

  /// الشاشات بتقرا من sqflite في initState؛ من غير real async الـfuture مايكملش
  /// والشاشة تفضل على السبينر. بنبدّل بين pump ووقت حقيقي لحد ما تستقر.
  Future<void> settle(WidgetTester tester, {int rounds = 8}) async {
    for (var i = 0; i < rounds; i++) {
      await tester.pump(const Duration(milliseconds: 60));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    }
    await tester.pump(const Duration(milliseconds: 350));
  }

  Future<void> shoot(
    WidgetTester tester,
    Widget screen,
    String name, {
    Future<void> Function(WidgetTester tester)? interact,
    Size size = _phone,
  }) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(_app(screen));
    await settle(tester);
    if (interact != null) {
      await interact(tester);
      await settle(tester);
    }
    await expectLater(find.byType(MaterialApp), matchesGoldenFile('goldens/manual/$name.png'));
  }

  testWidgets('١ — إعداد الصيدلية أول مرة', (tester) async {
    await shoot(tester, LocalSetupScreen(api: _api(setupNeeded: true), onDone: () {}),
        '01_setup');
  });

  testWidgets('٢ — القفل وكود الجهاز', (tester) async {
    await shoot(tester, LocalLockScreen(api: _api(locked: true), onUnlocked: () {}), '02_lock');
  });

  testWidgets('٣ — الكاشير', (tester) async {
    await shoot(
      tester,
      PosScreen(
        products: ProductRepository(db: db, api: api),
        sales: SaleRepository(db: db),
        userName: 'منى عبد الله',
        pharmacyName: 'صيدلية النور',
        branchId: 1,
        api: api,
      ),
      '03_pos',
      interact: (tester) async {
        // بنضيف صنفين للسلة عشان اللقطة تبان زي كاشير شغال فعلاً.
        for (final name in ['أوجمنتين ١ جم ١٤ قرص', 'بانادول إكسترا ٢٤ قرص']) {
          final item = find.text(name);
          if (item.evaluate().isNotEmpty) {
            await tester.tap(item.first);
            await tester.pump(const Duration(milliseconds: 120));
          }
        }
      },
    );
  });

  testWidgets('٤ — الفاتورة بعد البيع', (tester) async {
    await shoot(
      tester,
      Scaffold(
        backgroundColor: PharmColors.bg,
        appBar: AppBar(title: const Text('فاتورة NOUR-000128')),
        body: SingleChildScrollView(
          padding: const EdgeInsets.all(14),
          child: InvoiceDocumentBody(data: _receipt()),
        ),
      ),
      '04_receipt',
    );
  });

  testWidgets('٥ — الفواتير والمرتجعات', (tester) async {
    await shoot(
      tester,
      InvoicesScreen(
        returns: ReturnRepository(db: db, api: api),
        sales: SaleRepository(db: db),
        userName: 'منى عبد الله',
      ),
      '05_invoices',
    );
  });

  testWidgets('٦ — الأصناف والمخزون', (tester) async {
    await shoot(tester, ProductsScreen(repository: ProductRepository(db: db, api: api)), '06_products');
  });

  testWidgets('٧ — التقارير', (tester) async {
    await shoot(
      tester,
      ReportsScreen(reports: ReportRepository(api: api, db: db), branchId: 1, branchName: 'الفرع الرئيسي'),
      '07_reports',
    );
  });

  testWidgets('٨ — الإعدادات وكود الجهاز', (tester) async {
    final prefs = await AppPrefs.load();
    await shoot(
      tester,
      GeneralSettingsScreen(
        prefs: prefs,
        settings: AppSettings(
          installId: 'desk-1',
          serverUrl: 'http://127.0.0.1:8787',
          tenantSlug: 'main',
          deviceName: 'كاشير',
        ),
        api: api,
      ),
      '08_settings',
    );
  });

  testWidgets('٩ — المخزون والنواقص (تبويبين، مفيش تحويلات)', (tester) async {
    await shoot(
      tester,
      InventoryScreen(
        inventory: InventoryRepository(db: db, api: api),
        products: ProductRepository(db: db, api: api),
        branches: [(id: 1, name: 'الفرع الرئيسي')],
        currentBranchId: 1,
        userName: 'منى عبد الله',
        userRole: 'owner',
      ),
      '09_inventory',
    );
  });

  testWidgets('١٠ — لوحة المؤشرات', (tester) async {
    await shoot(
      tester,
      DashboardScreen(repository: DashboardRepository(api: api)),
      '10_dashboard',
    );
  });

  testWidgets('١١ — العروض والولاء', (tester) async {
    await shoot(
      tester,
      OffersScreen(repository: MarketingRepository(api: api)),
      '11_offers',
    );
  });

  testWidgets('١٢ — رفض نسبة خصم غلط برسالة واضحة', (tester) async {
    await shoot(
      tester,
      OffersScreen(repository: MarketingRepository(api: api)),
      '12_offers_error',
      interact: (tester) async {
        await tester.tap(find.text(tr('إضافة عرض')).first);
        await tester.pump(const Duration(milliseconds: 300));
        await tester.enterText(find.widgetWithText(TextField, tr('العنوان')), 'عرض تجربة');
        await tester.enterText(find.widgetWithText(TextField, tr('نسبة الخصم')), '150');
        final save = find.widgetWithText(FilledButton, tr('حفظ'));
        await tester.ensureVisible(save);
        await tester.pump(const Duration(milliseconds: 150));
        await tester.tap(save);
        await tester.pump(const Duration(milliseconds: 600));
        // رسالة الرفض بتتحط تحت الحقول — بنتأكد إنها ظاهرة قبل اللقطة.
        final banner = find.byType(ErrorBanner);
        if (banner.evaluate().isNotEmpty) {
          await tester.ensureVisible(banner.first);
          await tester.pump(const Duration(milliseconds: 250));
        }
      },
    );
  });

  testWidgets('١٣ — اتصال بالسيرفر (أندرويد)', (tester) async {
    await shoot(
      tester,
      LocalConnectScreen(initialUrl: '', onConnect: (_) async {}, discover: false),
      '13_connect_server',
    );
  });

  testWidgets('١٤ — الدخول بعد الإعداد (عنوان محلي)', (tester) async {
    await shoot(
      tester,
      LoginScreen(
        license: LicenseStatus(
          raw: const {},
          valid: true,
          plan: 'trial',
          clientName: 'صيدلية النور',
          daysLeft: 13,
          expiresAt: '2027-01-09',
        ),
        onLogin: ({required String email, required String password, required String pin}) async {},
        offlineNote: null,
        initialEmail: 'owner@nour.local',
      ),
      '14_login_local',
    );
  });

  testWidgets('١٥ — الترخيص: تجربة ومعرّف التثبيت', (tester) async {
    await shoot(
      tester,
      LicenseStatusScreen(
        user: const SessionUser(
          id: 1,
          name: 'حسن',
          email: 'owner@nour.local',
          role: 'owner',
          pharmacyName: 'صيدلية النور',
          branchId: 1,
          branchList: [(id: 1, name: 'الفرع الرئيسي')],
        ),
        license: LicenseStatus(
          raw: const {},
          valid: true,
          plan: 'trial',
          clientName: 'صيدلية النور',
          daysLeft: 13,
          expiresAt: '2027-01-09',
          activations: 1,
        ),
        version: '1.2.1 (13)',
        api: _api(locked: false, plan: ''),
      ),
      '15_license_trial',
    );
  });

  testWidgets('٢٣ — الترخيص: مفتاح شهري مدفوع (الخطة والانتهاء والأيام)', (tester) async {
    await shoot(
      tester,
      LicenseStatusScreen(
        user: const SessionUser(
          id: 1,
          name: 'حسن',
          email: 'owner@nour.local',
          role: 'owner',
          pharmacyName: 'صيدلية النور',
          branchId: 1,
          branchList: [(id: 1, name: 'الفرع الرئيسي')],
        ),
        license: LicenseStatus(
          raw: const {},
          valid: true,
          plan: 'monthly',
          clientName: 'صيدلية النور',
          daysLeft: 31,
          expiresAt: '2027-01-26',
          activations: 1,
        ),
        version: '1.2.1 (13)',
        api: _api(locked: false, plan: 'M'),
      ),
      '23_license_monthly',
    );
  });

  testWidgets('١٦ — درج الكاشير بالعناوين الجديدة', (tester) async {
    final key = GlobalKey<ScaffoldState>();
    await shoot(
      tester,
      Scaffold(
        key: key,
        appBar: AppBar(title: Text(tr('صيدلية النور'))),
        drawer: AppSidebar(
          user: const SessionUser(
            id: 1,
            name: 'حسن',
            email: 'owner@nour.local',
            role: 'owner',
            pharmacyName: 'صيدلية النور',
            branchId: 1,
          ),
          settings: AppSettings(
            installId: 'INS-7F3C-2026-9A21-4E8B-0D6C',
            serverUrl: 'http://192.168.1.10:8787',
            tenantSlug: 'main',
            deviceName: 'كاشير',
          ),
          isSuper: false,
          onLogout: () async {},
          shortcuts: const [
            SidebarShortcut(label: 'الأصناف والتشغيلات', icon: Icons.medication_outlined, onTap: _noop),
            SidebarShortcut(label: 'الموردون والعملاء', icon: Icons.local_shipping_outlined, onTap: _noop),
            SidebarShortcut(label: 'الورديات والخزنة والمصروفات', icon: Icons.account_balance_wallet_outlined, onTap: _noop),
            SidebarShortcut(label: 'التأمين والمطالبات والمزمنة', icon: Icons.health_and_safety_outlined, onTap: _noop),
            SidebarShortcut(label: 'الإعدادات', icon: Icons.settings_outlined, onTap: _noop),
          ],
        ),
        body: const SizedBox.shrink(),
      ),
      '16_drawer',
      size: const Size(390, 1180),
      interact: (tester) async {
        key.currentState?.openDrawer();
        await tester.pump(const Duration(milliseconds: 400));
      },
    );
  });

  testWidgets('١٧ — التقارير على شاشة ويندوز عريضة', (tester) async {
    await shoot(
      tester,
      ReportsScreen(reports: ReportRepository(api: api, db: db), branchId: 1, branchName: 'الفرع الرئيسي'),
      '17_reports_desktop',
      size: const Size(1280, 900),
    );
  });

  testWidgets('١٨ — لوحة المؤشرات على شاشة ويندوز عريضة', (tester) async {
    await shoot(
      tester,
      DashboardScreen(repository: DashboardRepository(api: api)),
      '18_dashboard_desktop',
      size: const Size(1280, 900),
    );
  });

  testWidgets('١٩ — القفل بعد نهاية التجربة', (tester) async {
    await shoot(
      tester,
      LocalLockScreen(
        api: _api(locked: true),
        onUnlocked: () {},
        reason: 'انتهت الفترة التجريبية. أدخل مفتاح التجديد عشان تكمّل بنفس بياناتك.',
      ),
      '19_lock_expired',
    );
  });

  testWidgets('٢٠ — القفل والمفتاح مكتوب', (tester) async {
    await shoot(
      tester,
      LocalLockScreen(
        api: _api(locked: true),
        onUnlocked: () {},
        reason: 'انتهت الفترة التجريبية. أدخل مفتاح التجديد عشان تكمّل بنفس بياناتك.',
      ),
      '20_lock_typed',
      interact: (tester) async {
        await tester.ensureVisible(find.byKey(const ValueKey('local-lock-key')));
        await tester.enterText(
          find.byKey(const ValueKey('local-lock-key')),
          'A144R081-0C4ZH8XD-PJQWP81F-8CC0M0AZ-J62G3DZ2-AKE6M639',
        );
        await tester.pump(const Duration(milliseconds: 250));
      },
    );
  });

  testWidgets('٢١ — القفل والمفتاح مرفوض', (tester) async {
    await shoot(
      tester,
      LocalLockScreen(
        api: _api(locked: true),
        onUnlocked: () {},
        reason: 'انتهت الفترة التجريبية. أدخل مفتاح التجديد عشان تكمّل بنفس بياناتك.',
      ),
      '21_lock_rejected',
      interact: (tester) async {
        await tester.ensureVisible(find.byKey(const ValueKey('local-lock-key')));
        await tester.enterText(
          find.byKey(const ValueKey('local-lock-key')),
          'A144R081-0C4ZH8XD-PJQWP81F-8CC0M0AZ-J62G3DZ2-AKE6M639',
        );
        await tester.pump(const Duration(milliseconds: 200));
        await tester.ensureVisible(find.byKey(const ValueKey('local-lock-activate')));
        await tester.tap(find.byKey(const ValueKey('local-lock-activate')));
        await tester.pump(const Duration(milliseconds: 400));
      },
    );
  });

  testWidgets('٢٢ — القفل: خطة مختارة وكود الاشتراك جاهز للنسخ', (tester) async {
    await shoot(
      tester,
      LocalLockScreen(
        api: _api(locked: true),
        onUnlocked: () {},
        reason: 'انتهت الفترة التجريبية. اختار المدة وابعت كود الاشتراك للمالك عشان يطلعلك مفتاح التفعيل.',
      ),
      '22_lock_request_code',
      interact: (tester) async {
        final plan = find.byKey(const ValueKey('lock-plan-Y'));
        await tester.ensureVisible(plan);
        await tester.tap(plan);
        await tester.pump(const Duration(milliseconds: 400));
        await tester.ensureVisible(find.byKey(const ValueKey('lock-request-code')));
        await tester.pump(const Duration(milliseconds: 200));
      },
    );
  });
  testWidgets('٢٤ — تعريف الأجهزة (رئيسي + فرعي + موقوف)', (tester) async {
    await shoot(tester, DevicesScreen(api: _api()), '24_devices');
  });

  testWidgets('٢٥ — لوحة الصيانة (ترخيص وبيانات ونسخ احتياطي)', (tester) async {
    await shoot(tester, MaintenanceDashboardScreen(api: _maint()), '25_maintenance');
  });
  testWidgets('٢٦ — تعريف قارئ الباركود (نوع القارئ والمنفذ)', (tester) async {
    await shoot(
      tester,
      BarcodeSettingsScreen(
        settings: AppSettings(
          installId: 'desk-1',
          serverUrl: 'http://127.0.0.1:8787',
          tenantSlug: 'main',
          deviceName: 'كاشير',
          barcodeKind: 'keyboard',
          barcodeHost: '192.168.1.40',
          barcodePort: 9101,
          barcodeEnter: true,
        ),
      ),
      '26_barcode_settings',
    );
  });

  testWidgets('٢٧ — تعريف الطابعة (طابعة النظام والطباعة التجريبية)', (tester) async {
    await shoot(
      tester,
      PrinterSettingsScreen(
        settings: AppSettings(
          installId: 'desk-1',
          serverUrl: 'http://127.0.0.1:8787',
          tenantSlug: 'main',
          deviceName: 'كاشير',
          printerKind: 'system',
          printerName: 'XP-80C',
          printerRaster: false,
        ),
        onSystemText: (_) async {},
      ),
      '27_printer_settings',
    );
  });
  testWidgets('٢٨ — اختيار رئيسي/فرعي (أول تشغيل)', (tester) async {
    await shoot(tester, DeviceRoleScreen(onPick: (_) {}, isMobile: true), '28_role_choice');
  });

  testWidgets('٢٩ — اتنسخ كود الاشتراك (الكود ظاهر + الرسالة)', (tester) async {
    await shoot(
      tester,
      LocalLockScreen(api: _api(locked: true), onUnlocked: () {}),
      '29_code_copied',
      interact: (tester) async {
        // اختار خطة سنوية عشان الكود يتولد
        final plan = find.byKey(const ValueKey('lock-plan-Y'));
        await tester.ensureVisible(plan);
        await tester.tap(plan);
        await tester.pump(const Duration(milliseconds: 400));
        await tester.ensureVisible(find.byKey(const ValueKey('lock-request-code')));
        await tester.pump(const Duration(milliseconds: 200));
        // ودوس على زرار النسخ
        await tester.tap(find.byKey(const ValueKey('lock-copy-request')));
        await tester.pump(const Duration(milliseconds: 300));
      },
    );
  });



}
