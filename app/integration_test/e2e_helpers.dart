// مساعدات اختبار الدورة الكاملة على محاكي/جهاز (CI: emulator-e2e).
//
// الاختبار بيدوس على الشاشات فعلًا. المفتاح اللي بيتحط في التطبيق بيطلع من
// الهارنس اللي شغال على الرانر (`scripts/emulator-harness.mjs`) بمفتاح اختبار،
// مش مفتاح الإنتاج.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

/// الهارنس على الرانر. على المحاكي `10.0.2.2` = localhost بتاع الرانر.
const String harnessBase =
    String.fromEnvironment('E2E_HARNESS', defaultValue: 'http://10.0.2.2:8788');

/// بيانات الصيدلية اللي الهارنس عملها في `/api/local/setup`.
/// كلمة المرور عشوائية لكل تشغيل وبتوصل من الـworkflow بـ--dart-define.
const String e2eEmail = 'owner@e2e.local';
const String e2ePassword = String.fromEnvironment('E2E_PASSWORD');

/// بيستنى ظهور عنصر (الشاشات فيها مؤشرات تحميل دوّارة، فـpumpAndSettle بيعلّق).
Future<void> waitFor(
  WidgetTester tester,
  Finder finder, {
  Duration timeout = const Duration(seconds: 90),
  String label = '',
}) async {
  final end = DateTime.now().add(timeout);
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 250));
    if (finder.evaluate().isNotEmpty) return;
  }
  throw TestFailure('مفيش ظهور لـ${label.isEmpty ? finder.toString() : label} بعد $timeout');
}

/// بيستنى العنصر يظهر **ويفضل** ظاهر مدة `stable` — الشاشات بتعدّي على
/// شاشة التحميل أكتر من مرة (فحص الترخيص بعد التفعيل مثلًا)، فمجرد الظهور
/// لحظة مش كفاية قبل ما نكتب في حقل أو نضغط.
Future<void> waitStable(
  WidgetTester tester,
  Finder finder, {
  Duration stable = const Duration(milliseconds: 1500),
  Duration timeout = const Duration(seconds: 90),
  String label = '',
}) async {
  final end = DateTime.now().add(timeout);
  while (DateTime.now().isBefore(end)) {
    await waitFor(tester, finder, timeout: timeout, label: label);
    final stop = DateTime.now().add(stable);
    var ok = true;
    while (DateTime.now().isBefore(stop)) {
      await tester.pump(const Duration(milliseconds: 200));
      if (finder.evaluate().isEmpty) {
        ok = false;
        break;
      }
    }
    if (ok) return;
  }
  throw TestFailure('العنصر مش ثابت على الشاشة: ${label.isEmpty ? finder.toString() : label}');
}

/// بيقفل الكيبورد اللي على الجهاز — الكيبورد بيغطي أزرار أسفل الشاشة
/// فالضغط عليهم «بيطيح» من غير ما يحصل حاجة.
Future<void> hideKeyboard(WidgetTester tester) async {
  tester.binding.focusManager.primaryFocus?.unfocus();
  await tester.pump(const Duration(milliseconds: 400));
}

/// بيطبع كل النصوص الظاهرة على الشاشة — للتشخيص لما اختبار يفشل.
/// بيشمل `SelectableText` كمان: مستند الفاتورة/الإيصال كله `SelectableText`،
/// و`Text` لوحده كان بيطلّع القايمة فاضية في اللقطات اللي جوه المستند.
Future<List<String>> visibleTexts(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 200));
  final texts = <String>[];
  for (final e in find.byType(Text).evaluate()) {
    final t = (e.widget as Text).data;
    if (t != null && t.trim().isNotEmpty) texts.add(t.trim());
  }
  for (final e in find.byType(SelectableText).evaluate()) {
    final t = (e.widget as SelectableText).data;
    if (t != null && t.trim().isNotEmpty) texts.add(t.trim());
  }
  return texts;
}

/// بيدخل بالحساب لو شاشة الدخول ظاهرة، وبيكمّل عادي لو التطبيق داخل بالفعل
/// (الجلسة محفوظة بين تشغيلات flutter drive).
///
/// بيستنى لحد ما يشوف **إما** شاشة الدخول **إما** الرئيسية — مش شاشة الدخول
/// بس: بعد تثبيت نضيف التطبيق بيعدّي على شاشة الترخيص والتحميل، ولو استنينا
/// شاشة الدخول بمدة قصيرة بنرجع من غير ما ندخل، وبعدها الاختبار يستنى
/// الرئيسية اللي عمرها ما هتظهر.
Future<bool> ensureLoggedIn(
  WidgetTester tester, {
  required String email,
  required String password,
  Duration timeout = const Duration(seconds: 180),
}) async {
  final login = find.byKey(const ValueKey('login-email'));
  // (v1.2.7) على شاشة قصيرة (360×640 dp) الجريد نفسه بيبقى تحت الشاشة
  // فمش بيتبني خالص. إشارة «إحنا على الرئيسية» بقت زرار الخروج في الأبار
  // — ظاهر في أعلى الشاشة على أي مقاس.
  final home = find.byTooltip('تسجيل الخروج');
  final end = DateTime.now().add(timeout);
  var attempts = 0;
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 250));
    if (home.evaluate().isNotEmpty) return false;
    // (v1.2.7) شاشة «تعذر الوصول للنظام» بتيجي لما فحص الاتصال في أول
    // التشغيل يتأخر (المحاكي بيسقط إطارات لثواني طويلة). بنقول «حاول تاني»
    // بدل ما الاختبار يعلّق ٣ دقايق ويطلع من غير لقطة.
    final retry = find.text('حاول تاني');
    final connect = find.text('اتصال');
    if (login.evaluate().isEmpty && connect.evaluate().isNotEmpty) {
      // «اتصال» بيعيد الفحص بالعنوان المحفوظ — أقوى من «حاول تاني».
      await tester.tap(connect.first, warnIfMissed: false);
      await tester.pump(const Duration(seconds: 6));
      continue;
    }
    if (login.evaluate().isEmpty && retry.evaluate().isNotEmpty) {
      await tester.tap(retry.first, warnIfMissed: false);
      await tester.pump(const Duration(seconds: 4));
      continue;
    }
    if (login.evaluate().isNotEmpty) {
      if (attempts >= 2) return false;
      attempts++;
      await tester.pump(const Duration(milliseconds: 600));
      await tester.enterText(login, email);
      await tester.enterText(find.byKey(const ValueKey('login-password')), password);
      await hideKeyboard(tester);
      await tester.ensureVisible(find.byKey(const ValueKey('login-submit')));
      await tester.tap(find.byKey(const ValueKey('login-submit')));
      await tester.pump(const Duration(seconds: 4));
      if (home.evaluate().isNotEmpty) return true;
    }
  }
  return false;
}

/// بيسجّل خروج من الجلسة المحفوظة (لو فيه) عشان نقدر ندخل بحساب تاني.
Future<bool> logoutIfNeeded(WidgetTester tester) async {
  final logout = find.byTooltip('تسجيل الخروج');
  final login = find.byKey(const ValueKey('login-email'));
  // ٩٠ ثانية: بعد تثبيت نضيف التطبيق بيعدّي على شاشة الترخيص والتحميل الأول.
  final end = DateTime.now().add(const Duration(seconds: 90));
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 250));
    if (login.evaluate().isNotEmpty) return true;
    if (logout.evaluate().isNotEmpty) {
      await tester.tap(logout.first);
      await tester.pump(const Duration(milliseconds: 700));
      final ok = find.widgetWithText(FilledButton, 'خروج');
      if (ok.evaluate().isNotEmpty) {
        await tester.tap(ok.last);
        await tester.pump(const Duration(milliseconds: 1500));
      }
      return login.evaluate().isNotEmpty;
    }
  }
  return false;
}

/// بينادي الهارنس ويرجّع الرد كـJSON.
Future<Map<String, dynamic>> harness(String path) async {
  final client = HttpClient();
  try {
    final req = await client.getUrl(Uri.parse('$harnessBase$path'));
    final res = await req.close();
    final body = await res.transform(utf8.decoder).join();
    final json = jsonDecode(body);
    return (json as Map).cast<String, dynamic>();
  } finally {
    client.close(force: true);
  }
}

/// لقطة شاشة حقيقية من الجهاز (بتتحفظ على الرانر عن طريق الـdriver).
/// أي فشل في اللقطة بيتسجل ومش بيوقف الاختبار — بنبلّغ بيه في التقرير.
void Function(String)? onShotFailure;

Future<bool> shot(IntegrationTestWidgetsFlutterBinding binding, String name) async {
  try {
    // اللقطة بتتصوّر على الجهاز بعد ما الفريم الحالي يترسم — بنستنى شوية عشان
    // الكود/البيانات اللي لسه بتيجي من السيرفر تبان في الصورة.
    await Future<void>.delayed(const Duration(milliseconds: 600));
    await binding.takeScreenshot(name);
    return true;
  } catch (e) {
    onShotFailure?.call('$name: $e');
    return false;
  }
}

/// لقطة تشخيصية وقت الفشل: بتصوّر الشاشة اللي التطبيق واقف عليها عشان
/// نعرف سبب الوقوع من غير ما نعيد التشغيل ٤٥ دقيقة.
Future<void> failShot(IntegrationTestWidgetsFlutterBinding binding, String name) async {
  try {
    await binding.takeScreenshot('FAIL_$name');
  } catch (_) {
    // لو اللقطة نفسها فشلت مفيش حاجة نعملها.
  }
}

/// بيقرا نص الـSelectableText اللي جوه عنصر معيّن.
String selectableText(WidgetTester tester, Key key) {
  final widget = tester.widget(find.byKey(key));
  final data = (widget as dynamic).data;
  return (data ?? '').toString().trim();
}

/// كود الاشتراك لازم يكون REQ2 + ٢٠ حرف.
void expectSubscriptionCode(String code) {
  expect(RegExp(r'^REQ2-[0-9A-Z]{4}(-[0-9A-Z]{4}){4}$').hasMatch(code), isTrue,
      reason: 'الكود مش بالشكل المتوقع: $code');
}

/// أول تشغيل: شاشة «الجهاز ده إيه؟» بتظهر مرة واحدة قبل أي شاشة تانية.
/// لو ظهرت بنختار الوضع (main/sub) وبنسيب لقطة، ولو مش ظاهرة (التثبيت
/// عليه وضع محفوظ من تشغيل سابق) بنكمّل عادي.
/// بيفتح قسم من الرئيسية بالمعرّف `module-<phase>`.
///
/// (v1.2.7) الرئيسية بقت أطول (بطاقة الترخيص + الحضور + شريط المزامنة)،
/// والـGridView بيبني العناصر الظاهرة بس — فأقسام تحت الشاشة مش موجودة في
/// شجرة الويدجت. بنستخدم dragUntilVisible (بيرندر العناصر وهو بيسحب) بدل
/// سحب أعمى، وبعدها بنستنى استقرار الشاشة قبل الدوس.
Future<void> openModule(WidgetTester tester, int phase,
    {String label = '', int maxScrolls = 10}) async {
  final finder = find.byKey(ValueKey('module-$phase'));
  if (finder.evaluate().isEmpty) {
    final grid = find.byType(GridView);
    if (grid.evaluate().isNotEmpty) {
      await tester.dragUntilVisible(
          finder, grid.first, const Offset(0, -180),
          maxIteration: maxScrolls);
      await tester.pump(const Duration(milliseconds: 600));
    }
  }
  await waitStable(tester, finder,
      label: label.isEmpty ? 'module-$phase' : label,
      timeout: const Duration(seconds: 120));
  await tester.ensureVisible(finder);
  await tester.pump(const Duration(milliseconds: 800));
  await tester.tap(finder, warnIfMissed: false);
  // استقرار بعد الدوس: الشاشة الجديدة بتحمّل بيانات من القاعدة.
  await tester.pump(const Duration(milliseconds: 900));
  // (v1.2.7) على المحاكي البطيء الدوسة أحيانًا بتطيح من غير ما الشاشة
  // تتفتح. لو البلاطة لسه ظاهرة يبقى إحنا لسه على الرئيسية — دوسة تانية.
  if (finder.evaluate().isNotEmpty) {
    await tester.ensureVisible(finder);
    await tester.pump(const Duration(milliseconds: 500));
    await tester.tap(finder, warnIfMissed: false);
    await tester.pump(const Duration(milliseconds: 900));
  }
}

Future<bool> pickRoleIfAsked(
  WidgetTester tester,
  IntegrationTestWidgetsFlutterBinding binding, {
  String role = 'main',
  String shotName = 'C0_role_choice',
  Duration timeout = const Duration(seconds: 15),
}) async {
  final finder = find.byKey(const ValueKey('role-main'));
  final end = DateTime.now().add(timeout);
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 250));
    if (finder.evaluate().isNotEmpty) {
      await tester.pump(const Duration(milliseconds: 400));
      await shot(binding, shotName);
      await tester.tap(find.byKey(ValueKey('role-$role')));
      await tester.pump(const Duration(milliseconds: 800));
      return true;
    }
  }
  return false;
}

/// بيستنى الكود يتملا في العنصر (بيبدأ بـ'—' لحد ما السيرفر يرد).
/// العنصر نفسه ممكن ميكونش موجود أول لحظة بعد الضغط، فبنستنى ظهوره الأول.
Future<String> waitForCode(WidgetTester tester, Key key, {String? differentFrom}) async {
  final end = DateTime.now().add(const Duration(seconds: 45));
  var last = '';
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 250));
    if (find.byKey(key).evaluate().isEmpty) continue;
    last = selectableText(tester, key);
    if (last.startsWith('REQ2') && last != differentFrom) return last;
  }
  throw TestFailure('الكود ما ظهرش في $key (آخر قيمة: $last)');
}

/// بيستنى أول عنصر يظهر من مجموعة (شاشتين محتملتين لنفس الحالة).
Future<Finder> waitForAny(
  WidgetTester tester,
  List<Finder> finders, {
  Duration timeout = const Duration(seconds: 90),
  String label = '',
}) async {
  final end = DateTime.now().add(timeout);
  while (DateTime.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 250));
    for (final f in finders) {
      if (f.evaluate().isNotEmpty) return f;
    }
  }
  throw TestFailure('مفيش ظهور لأي من $label بعد $timeout');
}
