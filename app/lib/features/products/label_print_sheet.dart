import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../app/i18n.dart';
import '../../app/theme.dart';
import '../../data/label_print.dart';
import '../../data/product_models.dart';
import '../../data/storage.dart';

/// (ميزة ٣) شيت «طباعة ملصق»: بيوريك محتوى الملصق قبل الطباعة، بتختار المقاس
/// وعدد النسخ، والطباعة بتروح على نفس طابعة الإيصالات.
///
/// المقاس بيتحفظ في التفضيلات (`label_size`) فيفضل زي ما اختاره المستخدم.
Future<void> showLabelSheet(
  BuildContext context, {
  required Product product,
  required AppSettings settings,
  required Future<void> Function(LabelData data) onPrint,
  String pharmacyName = '',
}) async {
  final prefs = await SharedPreferences.getInstance();
  final initialSize = LabelSize.fromId(prefs.getString('label_size'));
  if (!context.mounted) return;
  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (ctx) => Directionality(
      textDirection: TextDirection.rtl,
      child: SafeArea(
        child: Padding(
          padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(ctx).viewInsets.bottom),
          child: _LabelSheet(
            product: product,
            settings: settings,
            initialSize: initialSize,
            pharmacyName: pharmacyName,
            onPrint: onPrint,
          ),
        ),
      ),
    ),
  );
}

class _LabelSheet extends StatefulWidget {
  const _LabelSheet({
    required this.product,
    required this.settings,
    required this.initialSize,
    required this.pharmacyName,
    required this.onPrint,
  });

  final Product product;
  final AppSettings settings;
  final LabelSize initialSize;
  final String pharmacyName;
  final Future<void> Function(LabelData data) onPrint;

  @override
  State<_LabelSheet> createState() => _LabelSheetState();
}

class _LabelSheetState extends State<_LabelSheet> {
  late LabelSize _size = widget.initialSize;
  int _copies = 1;
  bool _busy = false;
  String _message = '';
  bool _failed = false;

  LabelData get _data => LabelData(
        pharmacy: widget.pharmacyName,
        product: widget.product.name,
        price: widget.product.priceBox > 0
            ? trf('{price} ج.م', {'price': widget.product.priceBox.toStringAsFixed(2)})
            : trf('{price} ج.م', {'price': widget.product.priceStrip.toStringAsFixed(2)}),
        barcode: widget.product.barcode,
        size: _size,
        copies: _copies,
      );

  Future<void> _print() async {
    setState(() {
      _busy = true;
      _message = '';
      _failed = false;
    });
    try {
      await widget.onPrint(_data);
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('label_size', _size.id);
      if (!mounted) return;
      setState(() => _message = trf('اتبعث الملصق للطباعة ({copies})', {'copies': '$_copies'}));
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _failed = true;
        _message = trf('تعذرت الطباعة: {error}', {'error': '$e'});
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(tr('طباعة ملصق'), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
        const SizedBox(height: 10),
        Row(
          children: [
            Expanded(
              child: DropdownButtonFormField<LabelSize>(
                key: const ValueKey('label-size'),
                initialValue: _size,
                decoration: InputDecoration(labelText: tr('مقاس الملصق')),
                items: [
                  for (final s in LabelSize.presets)
                    DropdownMenuItem(value: s, child: Text(s.label)),
                ],
                onChanged: (v) => setState(() => _size = v ?? _size),
              ),
            ),
            const SizedBox(width: 12),
            SizedBox(
              width: 110,
              child: TextFormField(
                key: const ValueKey('label-copies'),
                initialValue: '1',
                keyboardType: TextInputType.number,
                decoration: InputDecoration(labelText: tr('عدد النسخ')),
                onChanged: (v) => setState(() => _copies = int.tryParse(v.trim()) ?? 1),
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Container(
          key: const ValueKey('label-preview'),
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: PharmColors.surfaceOf(context),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: PharmColors.mutedOf(context).withValues(alpha: 0.25)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Text(tr('معاينة المحتوى'), style: TextStyle(fontSize: 11.5, color: PharmColors.mutedOf(context))),
              const SizedBox(height: 6),
              for (final line in data.lines)
                Text(line,
                    textAlign: TextAlign.center,
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Container(
                key: const ValueKey('label-barcode-box'),
                height: 34,
                width: double.infinity,
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(4),
                  border: Border.all(color: Colors.black12),
                ),
                alignment: Alignment.center,
                child: Text(
                  data.barcode.trim().isEmpty ? tr('مفيش باركود للصنف') : data.barcode.trim(),
                  style: const TextStyle(fontFamily: 'monospace', fontSize: 13, color: Colors.black),
                ),
              ),
              const SizedBox(height: 6),
              Text(
                tr('الباركود بيترسم على الطابعة نفسها (Code 128) — الخانة دي بتوضح الرقم اللي هيتطبع.'),
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 10.5, color: PharmColors.mutedOf(context)),
              ),
            ],
          ),
        ),
        if (_message.isNotEmpty) ...[
          const SizedBox(height: 8),
          Text(_message,
              style: TextStyle(
                  fontSize: 12,
                  color: _failed ? PharmColors.dangerOf(context) : PharmColors.primaryOf(context))),
        ],
        const SizedBox(height: 10),
        FilledButton.icon(
          key: const ValueKey('label-print'),
          onPressed: _busy ? null : _print,
          icon: const Icon(Icons.print_outlined),
          label: Text(_busy ? tr('بيطبع…') : tr('اطبع')),
        ),
      ],
    );
  }
}
