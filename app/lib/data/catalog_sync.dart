import 'dart:convert';

import 'package:sqflite/sqflite.dart' hide Batch;

import 'active_branch.dart';
import 'api_client.dart';
import 'local_db.dart';
import 'server_identity.dart';
import 'party_models.dart';
import 'product_models.dart';
import 'sync_cursor.dart';
import 'update_service.dart';
import 'pricing_math.dart';
import '../app/i18n.dart';

/// نتيجة المصالحة مع السيرفر.
class ReconcileReport {
  const ReconcileReport({
    this.added = 0,
    this.updated = 0,
    this.removed = 0,
    this.products = 0,
    this.batches = 0,
    this.pending = 0,
    this.pendingPreserved = true,
    this.error = '',
  });

  final int added;
  final int updated;
  final int removed;
  final int products;
  final int batches;

  /// عدد العمليات المستنية المزامنة اللي فضلت في الطابور.
  final int pending;
  final bool pendingPreserved;
  final String error;

  bool get ok => error.isEmpty;

  String get summary => ok
      ? trf('اتضاف {added} · اتصحح {updated} · اتشال {removed} · مستني مزامنة {pending}', {
          'added': '$added',
          'updated': '$updated',
          'removed': '$removed',
          'pending': '$pending',
        })
      : error;
}

/// نتيجة سحب البيانات من السيرفر للتطبيق.
class PullReport {
  const PullReport({
    this.products = 0,
    this.batches = 0,
    this.customers = 0,
    this.suppliers = 0,
    this.deleted = 0,
    this.incremental = false,
    this.since = '',
    this.error,
    this.batchFailed = 0,
    this.batchError = '',
  });

  /// (بند ١ v1.2.6) صفوف تشغيلات السيرفر اللي فشل حفظها محليًا + أول رسالة
  /// خطأ. الحفظ كان بيفشل بصمت والتشغيلات تختفي، فالفرق «٩ مقابل ١٠٧» ماكانش
  /// ليه أي أثر. الرقم ده بيظهر في شاشة التشخيص.
  final int batchFailed;
  final String batchError;

  final int products;
  final int batches;
  final int customers;
  final int suppliers;

  /// عدد الصفوف اللي اتعلّمت محذوفة في السحب ده.
  final int deleted;

  /// السحب كان تفاضلي (السيرفر رجّع اللي اتغير بس) ولا كامل.
  final bool incremental;

  /// الوقت اللي اتسحب منه (فاضي في السحب الكامل).
  final String since;
  final String? error;

  /// إجمالي الصفوف اللي نزلت في السحب ده.
  int get rows => products + batches + customers + suppliers;

  String get summary => error != null
      ? trf('تعذر السحب: {error}', {'error': error})
      : incremental
          ? trf('سحب تفاضلي من {since}: {rows} صف و{deleted} محذوف',
              {'since': since, 'rows': '$rows', 'deleted': '$deleted'})
          : trf('سحب كامل: {rows} صف', {'rows': '$rows'});
}

/// سحب بيانات النظام (أصناف/تشغيلات) من السيرفر للقاعدة المحلية.
///
/// القاعدة: السيرفر هو المصدر في القراءة. أي صنف موجود عندنا ومش متزامن
/// (فيه تعديل محلي مستني في الطابور) مش بنكتب فوقه — عشان ما نضيعش شغل المستخدم.
class CatalogSync {
  CatalogSync({required this.api, Database? db}) : _injected = db;

  final ApiClient api;
  final Database? _injected;

  Future<Database?> get _db async => _injected ?? await LocalDb.instance();

  /// مصالحة مع السيرفر: بيسحب الكتالوج والأرصدة والتشغيلات والعملاء والموردين،
  /// بيضيف الناقص، بيصحح الأرقام والأسعار، وبيعلّم اللي اتشال من السيرفر —
  /// **من غير** ما يمسح العمليات المحلية غير المرفوعة (الطابور بيفضل زي ما هو).
  Future<ReconcileReport> reconcile() async {
    final db = await _db;
    if (db == null) return ReconcileReport(error: tr('قاعدة البيانات المحلية مش متاحة'));
    int count(List<Map<String, Object?>> rows) => rows.length;
    final before = count(await db.query('products', columns: ['id']));
    final pendingBefore = count(await db.query('outbox', where: "status = 'pending'", columns: ['id']));
    final pulled = await pullAll(serverWinsNumbers: true);
    if (pulled.error != null) {
      return ReconcileReport(error: pulled.error ?? '', pending: pendingBefore);
    }
    final after = count(await db.query('products', columns: ['id']));
    var removed = 0;
    try {
      final rows = await db.rawQuery('SELECT COUNT(*) AS c FROM products WHERE on_server = 0');
      removed = (rows.first['c'] as num?)?.toInt() ?? 0;
    } catch (_) {}
    final added = after > before ? after - before : 0;
    final updated = pulled.products - added > 0 ? pulled.products - added : 0;
    final pendingAfter = count(await db.query('outbox', where: "status = 'pending'", columns: ['id']));
    return ReconcileReport(
      added: added,
      updated: updated,
      removed: removed,
      products: pulled.products,
      batches: pulled.batches,
      pending: pendingAfter,
      pendingPreserved: pendingBefore == pendingAfter,
    );
  }

  /// طلب بيرجع null بدل ما يرمي — عشان نجمع الطلبات مع بعض.
  static Future<Map<String, dynamic>?> _safe(Future<Map<String, dynamic>> Function() run) async {
    try {
      return await run();
    } catch (_) {
      return null;
    }
  }

  /// [forceFull] — سحب كامل متعمَّد بيتجاهل مؤشرات آخر سحب. بيستخدمه زر
  /// «سحب كامل» في شاشة التشخيص (بند ١/٢ v1.2.6) لما الأرقام المحلية تبقى
  /// قديمة والسحب التفاضلي مصمم يرجّع اللي اتغير بس.
  Future<PullReport> pullAll(
      {bool serverWinsNumbers = false, bool forceFull = false}) async {
    final db = await _db;
    if (db == null) return PullReport(error: tr('قاعدة البيانات المحلية مش متاحة'));
    try {
      // (بند ١/٣ v1.3.1) سحب الكتالوج هو أول حاجة بترسم المخزون على ويندوز
      // وأندرويد — لو السيرفر اتغير، الكاش القديم بيتشال هنا قبل أي بيانات.
      await ServerIdentity.ensure(db, api);
      final boot = await api.bootstrap();
      // إعلان التحديث ممكن يجي جوه bootstrap كمان.
      UpdateService.captureBootstrap(boot);
      // القائمة الكاملة من /api/products — bootstrap بيرجّع المفعّل بس (وبعض
      // الحقول ناقصة)، فبنستخدمه كخطة بديلة لو المسار الكامل فشل.
      var productRows = _asList(boot['products']) ?? const <dynamic>[];
      String? productsError;
      // الطلبات الأربعة بتتبعت مع بعض — السحب بيخلص في زمن أطول طلب بدل
      // مجموع الطلبات كلها.
      final branchId = await ActiveBranch.current();
      // السحب التفاضلي: بنبعت آخر وقت سحب ناجح لكل نوع، والسيرفر بيرجّع
      // اللي اتغير بعده بس (+ `deleted_ids` للمحذوف و`server_time` للمؤشر).
      // مفيش مؤشر (أول سحب/بعد مسح البيانات) → سحب كامل زي الأول.
      final tenant = api.tenantSlug;
      // (بند ٦ v1.2.6) بعد الترقية: مؤشرات السحب التفاضلي بتتمسح مرة واحدة
      // عشان أول سحب في النسخة الجديدة يبقى كامل — ده اللي بيجيب الأصناف
      // اللي السيرفر عنده والجهاز لسه شايف ٤٩ صنف قديم.
      final sinceProducts = forceFull
          ? null
          : await SyncCursor.since(db, 'products', tenant: tenant);
      final sinceBatches = forceFull
          ? null
          : await SyncCursor.since(db, 'batches', tenant: tenant);
      final sinceCustomers = forceFull
          ? null
          : await SyncCursor.since(db, 'customers', tenant: tenant);
      final sinceSuppliers = forceFull
          ? null
          : await SyncCursor.since(db, 'suppliers', tenant: tenant);
      final productsReq = _safe(() => api.raw('GET', '/api/products', query: {
            'all': '1',
            // (بند ١ v1.2.7) الأصناف غير النشطة كمان: السيرفر بيرجّع المفعّل
            // بس افتراضيًا، فصنف غير نشط عنده تشغيلات كان يفضل محليًا صف
            // مؤقت من غير باركود ولا أسعار («WinMed 500» على ويندوز).
            'include_inactive': '1',
            if (branchId != null) 'branch_id': '$branchId',
            if (sinceProducts != null) 'since': sinceProducts,
          }));
      // (بند ١ v1.2.5) التشغيلات بتتسحب **كاملة** كل مرة مش تفاضليًا: السحب
      // التفاضلي كان بيسيب تشغيلات قديمة ما اتغيرتش من غير ما توصل للجهاز،
      // فالواجهة تقول ٩ شريط والسيرفر ١٠٧، والبيع يخصم من تشغيلة مش ظاهرة،
      // وقيمة المخزون في اللوحة تفضل قديمة. جدول التشغيلات صغير (مئات
      // الصفوف) فالسحب الكامل رخيص، وأضمن إن المحلي = السيرفر.
      final batchesReq = _safe(() => api.raw('GET', '/api/batches'));
      final customersReq = _safe(() => api.raw('GET', '/api/customers',
          query: {if (sinceCustomers != null) 'since': sinceCustomers}));
      final suppliersReq = _safe(() => api.raw('GET', '/api/suppliers',
          query: {if (sinceSuppliers != null) 'since': sinceSuppliers}));
      Map<String, dynamic>? productsRes;
      try {
        final full = await productsReq;
        if (full == null) throw StateError('products');
        productsRes = full;
        final rows = _asList(full['rows']) ??
            _asList(full['products']) ??
            _asList(full['data']) ??
            _asList(full['items']);
        if (rows != null && rows.isNotEmpty) productRows = rows;
      } catch (e) {
        productsError = '$e';
      }
      // سحب تفاضلي؟ الرد فيه اللي اتغير بس، فممنوع نعلّم الباقي إنه اتشال.
      // السحب الأول بعد الترقية بيبعت `since` قديم جدًا عشان يرجع كل حاجة،
      // فهو **سحب كامل** في المعنى: مفيش حذف تفاضلي ولا تخطي مصالحة.
      final incrementalProducts = sinceProducts != null && !forceFull;
      // هل الليستة دي كتالوج كامل من /api/products؟ ساعتها بس نعلّم
      // الأصناف اللي مش موجودة فيها إنها اتشالت من السيرفر.
      final fullCatalog =
          !incrementalProducts && productsError == null && productRows.isNotEmpty;
      final products = await _upsertProducts(db, productRows,
          pruneMissing: fullCatalog, serverWinsNumbers: serverWinsNumbers);
      var deleted = 0;
      if (productsRes != null) {
        deleted += await _applyDeletions(db, 'products', productsRes);
        await _finishKind(db, 'products', productsRes, sinceProducts, tenant);
      }
      // في السحب التفاضلي «صفر صف» معناه مفيش تغيير — مش خطأ. وفي السحب
      // الكامل صيدلية جديدة لسه مفيش فيها أصناف: دي حالة عادية، مش خطأ،
      // ومينفعش تطلع بانر أحمر للمستخدم أول ما يفتح البرنامج.
      if (products == 0 && !incrementalProducts) {
        return PullReport(products: 0, error: productsError);
      }
      var batches = 0;
      var batchFailed = 0;
      var batchError = '';
      try {
        final res = await batchesReq;
        if (res != null) {
          final rows = (res['rows'] as List?) ?? (res['batches'] as List?) ?? const [];
          final out = await _upsertBatches(db, rows);
          batches = out.ok;
          batchFailed = out.failed;
          batchError = out.firstError;
          deleted += await _applyDeletions(db, 'batches', res);
          await _finishKind(db, 'batches', res, sinceBatches, tenant);
        } else {
          batchError = tr('مفيش رد من /api/batches');
        }
      } catch (e) {
        // مسار التشغيلات مش موجود؟ الأصناف لوحدها كفاية في الأول — بس بنسجّل
        // السبب بدل ما يختفي.
        batchError = '$e';
      }
      // العملاء والموردون من مساراتهم الكاملة — bootstrap بيرجع عيّنة بس.
      var customers = (boot['customers'] as List?) ?? const [];
      var suppliers = (boot['suppliers'] as List?) ?? const [];
      Map<String, dynamic>? customersRes;
      Map<String, dynamic>? suppliersRes;
      try {
        final c = await customersReq;
        if (c != null) {
          customersRes = c;
          customers = (c['rows'] as List?) ?? customers;
        }
      } catch (_) {}
      try {
        final s = await suppliersReq;
        if (s != null) {
          suppliersRes = s;
          suppliers = (s['rows'] as List?) ?? suppliers;
        }
      } catch (_) {}
      // العروض وإعدادات التسعير: الإجمالي على السيرفر بيتحسب بالعروض
      // والضريبة والتقريب، فلازم التطبيق يحسب بنفس الطريقة.
      try {
        await _upsertOffers(db, (boot['offers'] as List?) ?? const []);
        final settings = (boot['settings'] as Map?)?.cast<String, dynamic>() ?? const {};
        await db.insert(
          'app_meta',
          {
            'key': 'pricing_settings',
            'value': jsonEncode({
              'tax_rate': settings['tax_rate'] ?? 0,
              // السيرفر بيحسب الضريبة شاملة السعر دايمًا (tax = subtotal × 14/114)،
              // فلو المفتاح مش راجع من السيرفر بنفترض «شاملة» — مش «مضافة».
              // لو السيرفر بيقول '0' صريح، بنحترمه.
              'tax_included': settings['tax_included'] ?? '1',
              'price_rounding': settings['price_rounding'] ?? 0,
            }),
            'updated_at': DateTime.now().toIso8601String(),
          },
          conflictAlgorithm: ConflictAlgorithm.replace,
        );
        // إعدادات الفاتورة والإيصال وترقيم الفواتير — الكاشير بيقراها من هنا
        // عشان الفاتورة تطلع على إعدادات الصيدلية من غير ما يفتح الإعدادات.
        await db.insert(
          'app_meta',
          {
            'key': 'invoice_settings',
            'value': jsonEncode({
              'invoice_prefix': settings['invoice_prefix'] ?? '',
              'invoice_number_padding': settings['invoice_number_padding'] ?? '',
              'next_invoice_number': settings['next_invoice_number'] ?? '',
              'receipt_footer': settings['receipt_footer'] ?? '',
              'receipt_show_tax': settings['receipt_show_tax'] ?? '',
              'pharmacy_name': settings['pharmacy_name'] ?? '',
              'phone': settings['phone'] ?? '',
              'address': settings['address'] ?? '',
              'tax_number': settings['tax_number'] ?? '',
            }),
            'updated_at': DateTime.now().toIso8601String(),
          },
          conflictAlgorithm: ConflictAlgorithm.replace,
        );
      } catch (_) {}
      // أسعار الفروع — الكاشير لازم يبيع بسعر فرعه، والسيرفر بيرفض أي سعر تاني.
      try {
        await _upsertBranchPrices(db, (boot['branch_prices'] as List?) ?? const []);
      } catch (_) {}
      final customersCount = await _upsertCustomers(db, customers);
      final suppliersCount = await _upsertSuppliers(db, suppliers);
      if (customersRes != null) {
        deleted += await _applyDeletions(db, 'customers', customersRes);
        await _finishKind(db, 'customers', customersRes, sinceCustomers, tenant);
      }
      if (suppliersRes != null) {
        deleted += await _applyDeletions(db, 'suppliers', suppliersRes);
        await _finishKind(db, 'suppliers', suppliersRes, sinceSuppliers, tenant);
      }
      final incremental = !forceFull &&
          (sinceProducts != null ||
              sinceBatches != null ||
              sinceCustomers != null ||
              sinceSuppliers != null);
      return PullReport(
        products: products,
        batches: batches,
        batchFailed: batchFailed,
        batchError: batchError,
        customers: customersCount,
        suppliers: suppliersCount,
        deleted: deleted,
        incremental: incremental,
        since: sinceProducts ?? sinceBatches ?? sinceCustomers ?? sinceSuppliers ?? '',
      );
    } on ApiException catch (e) {
      return PullReport(error: e.message);
    }
  }

  /// بعد سحب ناجح: بنحفظ وقت السيرفر كمؤشر للسحب الجاي. لو الرد مفيهوش
  /// `server_time` يبقى السيرفر مش بيدعم التفاضلي → بنعلّمه ونرجع للسحب الكامل
  /// (من غير أي فقد بيانات).
  Future<void> _finishKind(
    Database db,
    String kind,
    Map<String, dynamic> res,
    String? sentSince,
    String? tenant,
  ) async {
    final serverTime = (res['server_time'] ?? res['now'] ?? '').toString().trim();
    if (serverTime.isEmpty) {
      if (sentSince != null) await SyncCursor.markUnsupported(db, kind, tenant: tenant);
      return;
    }
    await SyncCursor.save(db, kind, serverTime, tenant: tenant);
  }

  /// الصفوف اللي السيرفر قال إنها اتشالت (`deleted_ids`) — بنعلّمها محذوفة
  /// محليًا بدل ما نمسحها (تاريخ الفواتير والحركة بيفضل).
  Future<int> _applyDeletions(Database db, String kind, Map<String, dynamic> res) async {
    final raw = res['deleted_ids'] ?? res['deleted'];
    if (raw is! List || raw.isEmpty) return 0;
    final ids = <int>[];
    for (final v in raw) {
      final id = v is num ? v.toInt() : int.tryParse('$v'.trim());
      if (id != null && id > 0) ids.add(id);
    }
    if (ids.isEmpty) return 0;
    final placeholders = List.filled(ids.length, '?').join(',');
    switch (kind) {
      case 'products':
        await db.update('products', {'on_server': 0},
            where: 'server_id IN ($placeholders)', whereArgs: ids);
      case 'customers':
        await db.update('customers', {'active': 0},
            where: 'server_id IN ($placeholders)', whereArgs: ids);
      case 'suppliers':
        await db.update('suppliers', {'active': 0},
            where: 'server_id IN ($placeholders)', whereArgs: ids);
      case 'batches':
        await db.delete('batches', where: 'server_id IN ($placeholders)', whereArgs: ids);
    }
    return ids.length;
  }

  /// بيرجّع الليستة من أي شكل رد (list، أو {rows:[...]}، أو null).
  static List<dynamic>? _asList(Object? value) {
    if (value is List) return value;
    if (value is Map) {
      for (final key in const ['rows', 'products', 'data', 'items']) {
        final inner = value[key];
        if (inner is List) return inner;
      }
    }
    return null;
  }

  Future<int> _upsertProducts(Database db, List<dynamic> rows,
      {bool pruneMissing = false, bool serverWinsNumbers = false}) async {
    var count = 0;
    final seenServerIds = <int>{};
    for (final raw in rows) {
      if (raw is! Map) continue;
      final product = Product.fromApi(raw.cast<String, dynamic>());
      final serverId = product.serverId;
      if (serverId == null) continue;
      seenServerIds.add(serverId);

      final existing = await db.query('products', where: 'server_id = ?', whereArgs: [serverId], limit: 1);
      if (existing.isEmpty) {
        await db.insert('products', {...product.toDb(), 'on_server': 1});
        count++;
        continue;
      }
      final localId = (existing.first['id'] as num).toInt();
      final pending = await db.query('outbox',
          where: "entity = 'product' AND local_id = ? AND status = 'pending'", whereArgs: [localId], limit: 1);
      if (pending.isNotEmpty) {
        // تعديل محلي مستني — منكتبش فوقه، لكن في المصالحة السيرفر بيكسب
        // في الأسعار والأرصدة (القرار: السيرفر مرجع للأرقام).
        if (serverWinsNumbers) {
          await db.update(
            'products',
            {
              // (بند ٢ v1.3.4) الباركود كان بيتسيب فاضي في الصفوف اللي عليها
              // تعديل معلّق، فتفاصيل الصنف في ويندوز تقول «لسه ما اتولّدش».
              'barcode': product.barcode.trim().isEmpty
                  ? ((existing.first['barcode'] ?? '').toString())
                  : product.barcode,
              'price_box': product.priceBox,
              'price_strip': product.priceStrip,
              'price_unit': product.priceUnit,
              'stock_strips': product.stockStrips,
              'stock_boxes': product.stockBoxes,
              'stock_all_strips': product.stockAllStrips,
              'stock_all_boxes': product.stockAllBoxes,
              'on_server': 1,
              'updated_at': DateTime.now().toIso8601String(),
            },
            where: 'id = ?',
            whereArgs: [localId],
          );
          count++;
        }
        continue;
      }

      // (بند ٧ v1.3.0) السيرفر لو رجّع باركود فاضي ما نمسحش الباركود المحلي:
      // الصنف كان بيبان بباركود في القايمة (نفس مصدر السيرفر) وفاضي في
      // التفاصيل (بتقرا القاعدة المحلية).
      final row = {...product.toDb(), 'on_server': 1};
      final localBarcode = (existing.first['barcode'] ?? '').toString().trim();
      if ((row['barcode'] ?? '').toString().trim().isEmpty && localBarcode.isNotEmpty) {
        row['barcode'] = localBarcode;
      }
      await db.update('products', row,
          where: 'id = ?', whereArgs: [localId]);
      count++;
    }
    // الأصناف اللي كانت متسحبة قبل كده وظهرت تاني بترجع 1 (فوق).
    // واللي مش في الكتالوج الجديد بتتعلم 0 — مش بتتمسح عشان تاريخ الفواتير.
    if (pruneMissing && seenServerIds.isNotEmpty) {
      final placeholders = List.filled(seenServerIds.length, '?').join(',');
      try {
        await db.rawUpdate(
          'UPDATE products SET on_server = 0 WHERE server_id IS NOT NULL '
          'AND server_id NOT IN ($placeholders)',
          seenServerIds.toList(),
        );
      } catch (_) {
        // عمود on_server مش موجود (قاعدة قديمة) — بنكمل من غير تعليم.
      }
    }
    return count;
  }

  Future<void> _upsertBranchPrices(Database db, List<dynamic> rows) async {
    for (final raw in rows) {
      if (raw is! Map) continue;
      final branchId = (raw['branch_id'] as num?)?.toInt();
      final productId = (raw['product_id'] as num?)?.toInt();
      if (branchId == null || productId == null) continue;
      await db.insert(
        'branch_prices',
        {
          'branch_id': branchId,
          'product_id': productId,
          'price_box': _num(raw['price_box']),
          'price_strip': _num(raw['price_strip']),
          'updated_at': DateTime.now().toIso8601String(),
        },
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    }
  }

  Future<void> _upsertOffers(Database db, List<dynamic> rows) async {
    for (final raw in rows) {
      if (raw is! Map) continue;
      final offer = Offer.fromApi(Map<String, dynamic>.from(raw));
      if (offer.id == null) continue;
      await db.insert(
        'offers',
        {...offer.toDb(), 'updated_at': DateTime.now().toIso8601String()},
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    }
  }

  static double _num(Object? v) {
    if (v == null) return 0;
    if (v is num) return v.toDouble();
    return double.tryParse(v.toString().trim()) ?? 0;
  }

  /// (بند ١ v1.2.6) السيرفر بيرجّع بعض الأرقام كنصوص («12» مش 12)، والـcast
  /// المباشر `as num?` كان بيرمي `type 'String' is not a subtype of type
  /// 'num?'` — الصف كله مايتحفظش، فالتشغيلات المحلية تفضل ناقصة عن السيرفر
  /// (٩ مقابل ١٠٧) والبيع يخصم من تشغيلة مش ظاهرة. بنقرا الرقم من أي شكل.
  static int? _intOrNull(Object? v) {
    if (v == null) return null;
    if (v is int) return v;
    if (v is num) return v.toInt();
    final text = v.toString().trim();
    if (text.isEmpty) return null;
    return int.tryParse(text) ?? double.tryParse(text)?.toInt();
  }

  Future<int> _upsertCustomers(Database db, List<dynamic> rows) async {
    var count = 0;
    for (final raw in rows) {
      if (raw is! Map) continue;
      final customer = Customer.fromApi(raw.cast<String, dynamic>());
      final serverId = customer.serverId;
      if (serverId == null) continue;
      final existing = await db.query('customers', where: 'server_id = ?', whereArgs: [serverId], limit: 1);
      if (existing.isEmpty) {
        await db.insert('customers', customer.toDb());
        count++;
      } else {
        final localId = (existing.first['id'] as num).toInt();
        final pending = await db.query('outbox',
            where: "entity = 'customer' AND local_id = ? AND status = 'pending'", whereArgs: [localId], limit: 1);
        if (pending.isNotEmpty) continue;
        await db.update('customers', customer.toDb(), where: 'id = ?', whereArgs: [localId]);
        count++;
      }
    }
    return count;
  }

  Future<int> _upsertSuppliers(Database db, List<dynamic> rows) async {
    var count = 0;
    for (final raw in rows) {
      if (raw is! Map) continue;
      final supplier = Supplier.fromApi(raw.cast<String, dynamic>());
      final serverId = supplier.serverId;
      if (serverId == null) continue;
      final existing = await db.query('suppliers', where: 'server_id = ?', whereArgs: [serverId], limit: 1);
      if (existing.isEmpty) {
        await db.insert('suppliers', supplier.toDb());
        count++;
      } else {
        final localId = (existing.first['id'] as num).toInt();
        final pending = await db.query('outbox',
            where: "entity = 'supplier' AND local_id = ? AND status = 'pending'", whereArgs: [localId], limit: 1);
        if (pending.isNotEmpty) continue;
        await db.update('suppliers', supplier.toDb(), where: 'id = ?', whereArgs: [localId]);
        count++;
      }
    }
    return count;
  }

  /// (بند ١ v1.2.6) بترجّع كام صف اتحفظ وكام فشل وأول رسالة خطأ — الفشل كان
  /// بيتبلع بصمت والتشغيلات تختفي من الجهاز من غير أي أثر.
  Future<({int ok, int failed, String firstError})> _upsertBatches(
      Database db, List<dynamic> rows) async {
    var ok = 0;
    var failed = 0;
    var firstError = '';
    for (final raw in rows) {
      if (raw is! Map) continue;
      try {
        final applied = await _upsertOneBatch(db, raw.cast<String, dynamic>());
        if (applied) ok++;
      } catch (e) {
        failed++;
        if (firstError.isEmpty) firstError = '$e';
      }
    }
    return (ok: ok, failed: failed, firstError: firstError);
  }

  /// صف تشغيلة واحد. false = اتجاهل (مش خطأ).
  Future<bool> _upsertOneBatch(Database db, Map<String, dynamic> m) async {
    final serverId = _intOrNull(m['id']);
    final productServerId = _intOrNull(m['product_id']);
    if (serverId == null || productServerId == null) return false;

    var productRows =
        await db.query('products', where: 'server_id = ?', whereArgs: [productServerId], limit: 1);
    // (بند ٦ v1.2.4) التشغيلة كانت بتتشال لو الصنف مش في الكتالوج المحلي
    // (صنف غير نشط أو لسه ماتسحبش)، فالمخزون المحلي يبان ناقص عن السيرفر
    // (٩ شريط مقابل ١٠٧) والبيع يخصم من تشغيلة مش ظاهرة. بنعمل صف صنف
    // مؤقت بـserver_id، وأول ما الكتالوج يتسحب بيتحدّث بنفس المعرّف.
    if (productRows.isEmpty) {
      final rawName = (m['product_name'] ?? m['name'] ?? '').toString().trim();
      final stubId = await db.insert('products', {
        'server_id': productServerId,
        'name': rawName.isEmpty ? trf('صنف #{id}', {'id': '$productServerId'}) : rawName,
        'is_active': 0,
        'price_box': 0,
        'price_strip': _num(m['cost_strip']),
        'stock_strips': 0,
      });
      productRows = [
        {'id': stubId}
      ];
    }
    final localProductId = (productRows.first['id'] as num).toInt();

    final batch = Batch(
      serverId: serverId,
      productId: localProductId,
      batchNo: (m['batch_no'] ?? '').toString(),
      expiryDate: (m['expiry_date'] ?? '').toString(),
      qtyStrips: _intOrNull(m['qty_strips']) ?? 0,
      costStrip: _num(m['cost_strip']),
      bonusQty: _intOrNull(m['bonus_qty']) ?? 0,
      branchId: _intOrNull(m['branch_id']),
      supplierId: _intOrNull(m['supplier_id']),
    );

    final existing = await db.query('batches', where: 'server_id = ?', whereArgs: [serverId], limit: 1);
    if (existing.isEmpty) {
      await db.insert('batches', batch.toDb());
    } else {
      final localId = (existing.first['id'] as num).toInt();
      final pending = await db.query('outbox',
          where: "entity = 'batch' AND local_id = ? AND status = 'pending'", whereArgs: [localId], limit: 1);
      if (pending.isNotEmpty) return false;
      await db.update('batches', batch.toDb(), where: 'id = ?', whereArgs: [localId]);
    }
    return true;
  }

  /// حفظ منتج محليًا من JSON خام (للاختبارات).
  static Map<String, dynamic> decode(String json) =>
      (jsonDecode(json) as Map).cast<String, dynamic>();
}
