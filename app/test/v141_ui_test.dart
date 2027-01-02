import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/shift_repository.dart';
import 'package:pharmacy_native/data/tools_repository.dart';
import 'package:pharmacy_native/features/shifts/shifts_screen.dart';
import 'package:pharmacy_native/features/tools/tools_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// (v1.4.1) اختبارات الواجهة للبنود اللي اتصلحت:
/// - بند ٦: نسخ النسخة المحلية ليها تنزيل واسترجاع من نفس الشاشة.
/// - بند ٨: تعديل مصروف من الواجهة.
class _FakeTools extends ToolsRepository {
  _FakeTools(this.rows);
  final List<Map<String, dynamic>> rows;
  final List<String> restored = [];
  final List<String> downloaded = [];

  @override
  Future<List<Map<String, dynamic>>> backups() async => rows;

  @override
  String localDownloadPath(String name) {
    downloaded.add(name);
    return '/api/local/backups/$name/download';
  }

  @override
  Future<Map<String, dynamic>> restoreLocal(String name) async {
    restored.add(name);
    return {'ok': true, 'restored': 48};
  }
}

class _FakeShifts extends ShiftRepository {
  _FakeShifts(this.items);
  final List<Expense> items;
  final List<int> updated = [];

  // الشاشة بتقرأ الوردية والسجل من الريبو في initState — لو سيبناها على
  // التنفيذ الحقيقي بتحاول تفتح قاعدة البيانات (مش موجودة في اختبار الواجهة)
  // ويفضل اللودينج شغال للأبد.
  @override
  Future<Shift?> currentShift() async => null;

  @override
  Future<List<Shift>> history({int limit = 30}) async => const [];

  @override
  Future<List<Shift>> remoteHistory({int limit = 50}) async => const [];

  @override
  Future<List<Expense>> expenses({int limit = 100}) async => items;

  @override
  Future<double> expensesToday() async => items.fold<double>(0, (a, e) => a + e.amount);

  @override
  Future<void> updateExpense(int localId, Expense expense) async => updated.add(localId);
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('بند ٦: صف نسخة محلية فيه تنزيل واسترجاع وبينادوا السيرفر', (tester) async {
    tester.view.physicalSize = const Size(1200, 4000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final repo = _FakeTools([
      {
        'id': 1,
        'label': 'pharmadesk_backup_20270102_030000_manual.db',
        'name': 'pharmadesk_backup_20270102_030000_manual.db',
        'kind': 'manual',
        'size': 4096,
        'created_at': '2027-01-02T03:00:00',
        'local': true,
      },
    ]);
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () => Navigator.of(context).push(MaterialPageRoute(
              builder: (_) => ToolsScreen(repository: repo, role: 'owner'),
            )),
            child: const Text('open'),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();

    expect(find.text('تنزيل'), findsWidgets);
    expect(find.text('استرجاع'), findsWidgets);

    await tester.tap(find.text('استرجاع').first);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'استرجاع'));
    await tester.pumpAndSettle();
    expect(repo.restored, ['pharmadesk_backup_20270102_030000_manual.db']);
  });

  testWidgets('بند ٨: تعديل مصروف من الواجهة بيفتح الشيت ويحفظ', (tester) async {
    final repo = _FakeShifts([
      const Expense(id: 7, category: 'كهربا', amount: 25, method: 'cash', createdAt: '2027-01-02 10:00:00'),
    ]);
    await tester.pumpWidget(MaterialApp(home: ShiftsScreen(repository: repo, userName: 'مالك')));
    await tester.pumpAndSettle();
    // تبويب المصروفات
    await tester.tap(find.text('المصروفات'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('edit-expense-7')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('edit-expense-7')));
    await tester.pumpAndSettle();
    expect(find.text('تعديل المصروف'), findsOneWidget);
    await tester.tap(find.widgetWithText(FilledButton, 'حفظ التعديل').first);
    await tester.pumpAndSettle();
    expect(repo.updated, [7]);
  });
}
