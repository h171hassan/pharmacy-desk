// المرحلة ج — وضع الجهاز: الجهاز الفرعي مالوش أي علاقة بالترخيص.
//
// الفرعي بياخد الترخيص من السيرفر، فممنوع يشوف شاشة القفل أو كود اشتراك أو
// خانة مفتاح. اللي بيشوفه: شاشة الاتصال بالسيرفر (أو «السيرفر محتاج تفعيل»
// لو السيرفر نفسه مقفول).
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:pharmacy_native/main.dart' as app;

import 'e2e_helpers.dart';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('الجهاز الفرعي: مفيش كود اشتراك ولا مفتاح ولا شاشة قفل',
      (tester) async {
    final shotFailures = <String>[];
    onShotFailure = shotFailures.add;
    try {
      await binding.convertFlutterSurfaceToImage();
    } catch (e) {
      shotFailures.add('convertFlutterSurfaceToImage: $e');
    }

    app.main();

    // ---- ١) أول تشغيل: «الجهاز ده إيه؟» ----
    final asked = await pickRoleIfAsked(
      tester,
      binding,
      role: 'sub',
      shotName: 'C9_role_choice',
    );
    expect(asked, isTrue, reason: 'شاشة وضع الجهاز لازم تظهر أول تشغيل');

    // ---- ٢) الفرعي مالوش ترخيص: يا شاشة اتصال بالسيرفر، يا «السيرفر محتاج
    // تفعيل» لو السيرفر نفسه مقفول. الاتنين مقبولين، المهم مفيش كود اشتراك.
    await waitForAny(
      tester,
      <Finder>[
        find.byKey(const ValueKey('local-connect')),
        find.byKey(const ValueKey('sub-locked')),
      ],
      label: 'شاشة الفرعي (اتصال أو السيرفر محتاج تفعيل)',
    );
    await tester.pump(const Duration(milliseconds: 600));

    // ---- ٣) مفيش أي أثر للترخيص على الفرعي ----
    expect(find.byKey(const ValueKey('lock-plan-M')), findsNothing,
        reason: 'الفرعي ممنوع يشوف كروت مدة الاشتراك');
    expect(find.byKey(const ValueKey('lock-request-code')), findsNothing,
        reason: 'الفرعي ممنوع يشوف كود اشتراك');
    expect(find.textContaining('REQ2'), findsNothing,
        reason: 'فيه كود اشتراك ظاهر على الفرعي');
    expect(find.textContaining('DC1'), findsNothing,
        reason: 'فيه كود جهاز ظاهر على الفرعي');
    expect(find.textContaining('كود الاشتراك'), findsNothing,
        reason: 'فيه كلام عن كود الاشتراك على الفرعي');

    await shot(binding, 'C10_sub_connect');
  });
}
