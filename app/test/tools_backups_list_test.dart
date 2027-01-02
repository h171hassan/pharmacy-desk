import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/tools_repository.dart';
import 'package:pharmacy_native/features/tools/tools_screen.dart';

/// (بند ٦ v1.4.0) قايمة النسخ في الواجهة:
/// - التلقائية واليدوية بيبانوا بنوع كل واحدة.
/// - الخطأ بيظهر للمستخدم بدل ما يتحوّل لقايمة فاضية تقول «مفيش نسخ محفوظة».
class _FakeRepo extends ToolsRepository {
  _FakeRepo(this.rows, {this.error});
  final List<Map<String, dynamic>> rows;
  final Object? error;

  @override
  Future<List<Map<String, dynamic>>> backups() async {
    if (error != null) throw error!;
    return rows;
  }
}

void main() {
  Future<void> pumpTools(WidgetTester tester, ToolsRepository repo) async {
    // الشاشة طويلة (بحث + نسخ + باركود + مخازن) والـListView بيبني اللي في
    // المدى بس — بنكبّر سطح الاختبار عشان كارت النسخ يتبني فعلًا.
    tester.view.physicalSize = const Size(1200, 4000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(home: ToolsScreen(repository: repo, role: 'owner')));
    await tester.pumpAndSettle();
  }

  testWidgets('بتعرض التلقائية واليدوية بنوع كل نسخة', (tester) async {
    await pumpTools(
      tester,
      _FakeRepo([
        {
          'id': 1,
          'label': 'pharmadesk_backup_20270101_030000.db',
          'kind': 'auto',
          'size': 2048,
          'created_at': '2027-01-01T03:00:00',
          'local': true,
        },
        {
          'id': 2,
          'label': 'pharmadesk_backup_20270101_120000_manual.db',
          'kind': 'manual',
          'size': 4096,
          'created_at': '2027-01-01T12:00:00',
          'local': true,
        },
      ]),
    );
    // النوع جنب الحجم والوقت في سطر كل نسخة (كارت الشرح فوق فيه «تلقائية» كمان).
    expect(find.textContaining('تلقائية · '), findsOneWidget);
    expect(find.textContaining('يدوية · '), findsOneWidget);
    expect(find.text('مفيش نسخ محفوظة'), findsNothing);
    // (v1.4.1) كل صف محلي بقى ليه تنزيل واسترجاع من نفس الشاشة.
    expect(find.text('تنزيل'), findsNWidgets(2));
    expect(find.text('استرجاع'), findsNWidgets(2));
  });

  testWidgets('لو القراءة فشلت بيظهر الخطأ وزرار «حاول تاني» مش قايمة فاضية', (tester) async {
    await pumpTools(tester, _FakeRepo(const [], error: Exception('403 ممنوع')));
    expect(find.text('مفيش نسخ محفوظة'), findsNothing);
    expect(find.textContaining('مش قادر أقرا قايمة النسخ'), findsOneWidget);
    expect(find.text('حاول تاني'), findsOneWidget);
  });

  testWidgets('قايمة فاضية فعلًا: بتقول مفيش نسخ محفوظة من غير خطأ', (tester) async {
    await pumpTools(tester, _FakeRepo(const []));
    expect(find.text('مفيش نسخ محفوظة'), findsOneWidget);
    expect(find.textContaining('مش قادر أقرا قايمة النسخ'), findsNothing);
  });
}
