import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../app/i18n.dart';
import '../app/theme.dart';
import '../data/print_service.dart';
import '../data/receipt.dart';

/// مستند الفاتورة/المرتجع — شكل واحد بيتعرض في الكاشير بعد البيع، وفي صفحة
/// الفواتير لما تفتح فاتورة قديمة، وفي مستند المرتجع.
///
/// نفس `ReceiptData` ونفس `formatText` بتاعة الطباعة، فالشكل والأرقام
/// والإعدادات (اسم الصيدلية، التليفون، الفرع، التذييل، الضريبة) مايختلفوش
/// بين الشاشات التلاتة.
Future<void> showInvoiceDocument(
  BuildContext context, {
  required ReceiptData data,
  PrintService? printer,
  Widget? note,
  Widget Function(BuildContext dialogContext)? below,
}) {
  final accent = data.isReturn ? PharmColors.dangerOf(context) : PharmColors.primaryOf(context);
  // (بند ٧ v1.3.0) زر المرتجع (below) كان بيقع تحت حدود الحوار على الشاشات
  // القصيرة. الحوار بقى قابل للتمرير بارتفاع محدود وأزراره ظاهرة دايمًا.
  final maxBody = MediaQuery.of(context).size.height * 0.6;
  return showDialog<void>(
    context: context,
    builder: (ctx) => AlertDialog(
      // (بند ٩ v1.3.2) scrollable هنا + SingleChildScrollView جوه المحتوى كانوا
      // تمرير متداخل: زر «مرتجع» بيبان مقصوص من أول فتح ومابيتوصلش له بالسحب.
      // التمرير بقى في مكان واحد بس (جوه المحتوى).
      scrollable: false,
      title: Row(
        children: [
          Icon(data.isReturn ? Icons.assignment_return_rounded : Icons.receipt_long_rounded,
              color: accent),
          const SizedBox(width: 8),
          Expanded(
            child: Text(data.isReturn ? tr('فاتورة مرتجع') : tr('فاتورة'),
                style: TextStyle(color: accent, fontWeight: FontWeight.w800)),
          ),
        ],
      ),
      // (بند ٥ v1.3.3) زر «مرتجع» كان جوه نفس منطقة تمرير الفاتورة، فكان
      // بيبان بس لما التركيز يوصله بالتاب أو المستخدم يسحب لآخر الإيصال —
      // وعلى ويندوز كان بيتقص في فاتورة الكوبون (سطور خصم زيادة). الزر بقى
      // في منطقة مستقلة تحت الإيصال، ظاهر وقابل للضغط من غير أي حيلة.
      content: SizedBox(
        width: 340,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: maxBody),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              // الإيصال نفسه بيتمرر لوحده…
              Flexible(
                flex: 3,
                child: SingleChildScrollView(
                  child: InvoiceDocumentBody(data: data, note: note),
                ),
              ),
              // …والأزرار اللي تحته (زي «مرتجع») ليها مساحة محجوزة، فبتظهر
              // من أول فتح مهما كان طول الإيصال.
              if (below != null)
                Flexible(
                  flex: 2,
                  child: SingleChildScrollView(child: below(ctx)),
                ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () {
            Clipboard.setData(ClipboardData(text: formatText(data, width: 40)));
            Navigator.pop(ctx);
          },
          child: Text(tr('نسخ')),
        ),
        if (printer != null)
          TextButton(
            onPressed: () async {
              try {
                await printer.print(data);
                if (ctx.mounted) {
                  ScaffoldMessenger.of(ctx).showSnackBar(SnackBar(
                      content: Text(
                          trf('اتبعتت للطباعة — {printer}', {'printer': printer.label}))));
                }
              } catch (e) {
                if (ctx.mounted) {
                  ScaffoldMessenger.of(ctx).showSnackBar(
                      // (بند ٧ v1.3.0) رسالة عربية واضحة بدل PlatformException.
                      SnackBar(content: Text(trf('تعذرت الطباعة: {error}', {'error': printErrorText(e)}))));
                }
              }
            },
            child: Text(tr('طباعة')),
          ),
        FilledButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('تمام'))),
      ],
    ),
  );
}

/// جسم المستند: ترويسة البيانات، البنود بخصم كل سطر، الإجماليات، ونسخة الإيصال
/// المطبوعة تحتهم (نفس اللي بتتبعت للطابعة بالحرف).
class InvoiceDocumentBody extends StatelessWidget {
  const InvoiceDocumentBody({super.key, required this.data, this.note, this.below});

  final ReceiptData data;

  /// سطر إضافي تحت المستند (زي «آجل متبقي» أو حالة المزامنة).
  final Widget? note;

  /// أزرار/أقسام إضافية تحت المستند (مرتجع، تم الدفع، قايمة المرتجعات).
  final Widget? below;





  @override
  Widget build(BuildContext context) {
    final muted = PharmColors.mutedOf(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        // نسخة الطباعة بس — نفس النص اللي بيروح للطابعة بالحرف، من غير
        // تكرار بيانات الفاتورة فوقها أو تحتها (كان بيطلع مرتين).
        // نفس نسخة الإيصال اللي بتتبعت للطابعة — تذييل الإعدادات جواها.
        // (خط الواجهة مش monospace: العربي في الخطوط الأحادية بيطلع مربعات
        // على أجهزة كتير، والنص المطبوع نفسه مش بيتأثر.)
        Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: PharmColors.mintSoft,
            borderRadius: BorderRadius.circular(10),
          ),
          child: SelectableText(
            formatText(data, width: 40),
            style: TextStyle(fontSize: 11.5, height: 1.5, color: muted),
          ),
        ),
        if (note != null) ...[const SizedBox(height: 8), note!],
        if (below != null) ...[const SizedBox(height: 10), below!],
      ],
    );
  }

}
