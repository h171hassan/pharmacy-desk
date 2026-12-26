// لقطة شاشة لمربع كود الجهاز على أضيق عرضين، للتحقق البصري من الخط والقص
// وسطر واحد للكود. التشغيل: flutter test test/golden/device_code_golden_test.dart --update-goldens
@Tags(['golden'])
library;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/app/app_prefs.dart';
import 'package:pharmacy_native/app/theme.dart';
import 'package:pharmacy_native/widgets/device_code_card.dart';

void main() {
  for (final width in [320.0, 390.0]) {
    testWidgets('كود الجهاز على عرض $width', (tester) async {
      tester.view.physicalSize = Size(width, 420);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: buildPharmacyTheme(palette: PharmPalette.all.first),
        builder: (context, widget) => Directionality(
          textDirection: TextDirection.rtl,
          child: widget ?? const SizedBox.shrink(),
        ),
        home: Scaffold(
          backgroundColor: PharmColors.bg,
          body: Padding(
            padding: const EdgeInsets.all(14),
            child: Center(
              child: DeviceCodeCard(
                code: 'DC1-ZYJ6-PN07-R9Z3-N9XQ',
                hint: 'ابعت الكود ده للمالك عشان يطلعلك مفتاح التفعيل.',
              ),
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      await expectLater(
        find.byType(MaterialApp),
        matchesGoldenFile('goldens/device_code_${width.toInt()}.png'),
      );
    });
  }
}
