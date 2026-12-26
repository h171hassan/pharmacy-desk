import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../app/i18n.dart';
import '../app/theme.dart';

/// كود الجهاز في مربع واضح، بخط كبير على سطر واحد، وجنبه زرار «نسخ».
///
/// الكود بيتعرض زي ما هو (DC1-XXXX-XXXX-XXXX-XXXX) وبيتصغّر تلقائيًا على
/// الشاشات الضيقة بدل ما يتقطع سطرين.
class DeviceCodeCard extends StatelessWidget {
  const DeviceCodeCard({
    super.key,
    required this.code,
    this.title,
    this.hint,
    this.supportPhone = '01206705729',
  });

  final String code;
  final String? title;
  final String? hint;
  final String supportPhone;

  Future<void> _copy(BuildContext context) async {
    await Clipboard.setData(ClipboardData(text: code));
    if (!context.mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(tr('اتنسخ كود الجهاز')),
        duration: const Duration(seconds: 2),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final border = PharmColors.primaryOf(context).withValues(alpha: 0.35);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
      decoration: BoxDecoration(
        color: PharmColors.surfaceOf(context),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: border, width: 1.2),
      ),
      child: Column(
        // المربع بياخد طول محتواه بس — مش بيتمدد لآخر الشاشة.
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.memory_rounded, size: 18, color: PharmColors.primaryOf(context)),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  title ?? tr('كود الجهاز'),
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w700,
                    color: PharmColors.mutedOf(context),
                  ),
                ),
              ),
              TextButton.icon(
                onPressed: () => _copy(context),
                style: TextButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  minimumSize: const Size(0, 32),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                icon: const Icon(Icons.copy_rounded, size: 16),
                label: Text(tr('نسخ'), style: const TextStyle(fontSize: 12.5)),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
            decoration: BoxDecoration(
              color: PharmColors.mintOf(context),
              borderRadius: BorderRadius.circular(10),
            ),
            child: FittedBox(
              fit: BoxFit.scaleDown,
              alignment: AlignmentDirectional.centerStart,
              child: Text(
                code,
                maxLines: 1,
                softWrap: false,
                textDirection: TextDirection.ltr,
                style: TextStyle(
                  // الكود حروف وأرقام لاتينية، فالخط الافتراضي كفاية؛ بنسيب
                  // monospace كبديل لو الجهاز عنده.
                  fontFamilyFallback: const ['monospace', 'Courier New'],
                  fontSize: 22,
                  letterSpacing: 1.2,
                  fontWeight: FontWeight.w700,
                  color: PharmColors.inkOf(context),
                ),
              ),
            ),
          ),
          if (hint != null) ...[
            const SizedBox(height: 8),
            Text(
              hint!,
              style: TextStyle(fontSize: 11.5, height: 1.5, color: PharmColors.mutedOf(context)),
            ),
          ],
          const SizedBox(height: 6),
          Text(
            trf('لو الكود مش راضي يتفعّل، كلّم الدعم: {phone}', {'phone': supportPhone}),
            style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context)),
          ),
        ],
      ),
    );
  }
}
