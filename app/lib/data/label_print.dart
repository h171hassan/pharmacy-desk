import 'dart:io';
import 'dart:typed_data';

import '../app/i18n.dart';
import 'receipt.dart';
import 'storage.dart';

/// (ميزة ٣) طباعة ملصقات الأسعار/الباركود بمقاسات الطابعات الشايعة.
///
/// الملصق بيتبعت أوامر ESC/POS مباشرة: سطر اسم الصيدلية، اسم الصنف، السعر،
/// وبعده **الباركود** بأمر `GS k 73` — يعني الرسمة بتعملها الطابعة نفسها
/// (Code 128)، مش التطبيق، فمفيش أي احتمال إن الباركود يطلع غلط بسبب جدول
/// رموز محلي. المقاس من الإعدادات بيتحكم في عدد الحروف في السطر والتغذية.
class LabelSize {
  const LabelSize(this.id, this.widthMm, this.heightMm);

  final String id;
  final int widthMm;
  final int heightMm;

  /// المقاسات اللي بتيجي في طابعات الملصقات الشايعة (زي إعدادات الطباعة).
  static const List<LabelSize> presets = [
    LabelSize('30x20', 30, 20),
    LabelSize('38x25', 38, 25),
    LabelSize('40x30', 40, 30),
    LabelSize('50x25', 50, 25),
    LabelSize('58x40', 58, 40),
  ];

  static LabelSize fromId(String? id) {
    for (final s in presets) {
      if (s.id == id) return s;
    }
    return presets[1];
  }

  /// ٥٨ مم ≈ ٤٨ حرف، ٤٠ مم ≈ ٣٢، ٣٨ مم ≈ ٣٠، ٣٠ مم ≈ ٢٤.
  int get charsPerLine {
    final n = ((widthMm - 6) / 1.2).floor();
    return n.clamp(16, 48);
  }

  /// تغذية ورق زيادة للملصق الطويل عشان القطع يقع بعد المحتوى.
  int get feedLines => heightMm >= 30 ? 3 : 2;

  String get label => '$widthMm×$heightMm ${tr('مم')}';
}

/// بيانات الملصق قبل الطباعة — نفس اللي بيتعرض في المعاينة.
class LabelData {
  const LabelData({
    required this.pharmacy,
    required this.product,
    required this.price,
    required this.barcode,
    this.size = const LabelSize('38x25', 38, 25),
    this.copies = 1,
  });

  final String pharmacy;
  final String product;
  final String price;
  final String barcode;
  final LabelSize size;
  final int copies;

  /// سطور المحتوى بالترتيب — المعاينة والطباعة بيستخدموا نفس القايمة دي.
  List<String> get lines => [
        if (pharmacy.trim().isNotEmpty) pharmacy.trim(),
        product.trim(),
        price.trim(),
      ];

  LabelData copyWith({LabelSize? size, int? copies}) => LabelData(
        pharmacy: pharmacy,
        product: product,
        price: price,
        barcode: barcode,
        size: size ?? this.size,
        copies: copies ?? this.copies,
      );
}

/// قص السطر على عدد حروف الملصق بدون ما نكسر كلمة في النص العربي.
String clipToWidth(String text, int width) {
  final t = text.trim();
  if (t.length <= width) return t;
  return '${t.substring(0, width - 1).trimRight()}…';
}

/// أوامر ESC/POS لملصق واحد (أو عدد نسخ).
///
/// ملاحظة: أمر الباركود `GS k 73` بياخد `n` = طول البيانات، والبيانات بتبدأ
/// بـ`{B` لاختيار Code 128 Set B (حروف وأرقام إنجليزي) — ده اللي كل طابعات
/// الإيصالات بتدعمه.
Uint8List buildLabelCommands(LabelData data) {
  final bytes = <int>[];
  final w = data.size.charsPerLine;
  for (var copy = 0; copy < data.copies.clamp(1, 99); copy++) {
    bytes.addAll([0x1B, 0x40]); // تهيئة
    bytes.addAll([0x1B, 0x61, 0x01]); // وسط
    // اسم الصيدلية — صغير عادي.
    final pharmacy = clipToWidth(data.lines.first, w);
    if (data.lines.length == 3) {
      bytes.addAll(pharmacy.codeUnits);
      bytes.addAll([0x0A]);
    }
    // اسم الصنف — عريض.
    bytes.addAll([0x1B, 0x45, 0x01]);
    bytes.addAll(clipToWidth(data.product, w ~/ 2).codeUnits);
    bytes.addAll([0x0A, 0x1B, 0x45, 0x00]);
    // السعر — كبير.
    bytes.addAll([0x1D, 0x21, 0x11]); // مضاعف عرض وطول
    bytes.addAll(clipToWidth(data.price, (w ~/ 2) - 2).codeUnits);
    bytes.addAll([0x0A, 0x1D, 0x21, 0x00]);
    final code = data.barcode.trim();
    if (code.isNotEmpty) {
      final payload = <int>[0x7B, 0x42, ...code.codeUnits]; // {B + code
      bytes.addAll([0x1D, 0x6B, 0x49, payload.length, ...payload]);
      bytes.addAll([0x0A]);
      bytes.addAll([0x1D, 0x68, 0x30]); // ارتفاع الباركود الافتراضي
      bytes.addAll([0x1D, 0x48, 0x00]); // بدون حروف تحت الباركود (بنطبعها بنفسنا)
      bytes.addAll(code.codeUnits);
      bytes.addAll([0x0A]);
    }
    for (var i = 0; i < data.size.feedLines; i++) {
      bytes.add(0x0A);
    }
  }
  bytes.addAll([0x1D, 0x56, 0x00]); // قطع
  return Uint8List.fromList(bytes);
}

/// طباعة الملصق على نفس الطابعة المختارة للإيصالات.
class LabelPrinter {
  LabelPrinter(this.settings, {this.onSystemText});

  final AppSettings settings;

  /// لما الطباعة النظامية بتتطلب (أندرويد) بنبعت المحتوى كنص.
  final Future<void> Function(String text)? onSystemText;

  Future<void> print(LabelData data) async {
    final bytes = buildLabelCommands(data);
    final transport = _transport();
    if (transport != null) {
      await transport.write(bytes);
      return;
    }
    final text = [...data.lines, if (data.barcode.trim().isNotEmpty) data.barcode.trim()].join('\n');
    final handler = onSystemText;
    if (handler == null) throw StateError(tr('مفيش طابعة متصلة'));
    await handler(text);
  }

  EscPosTransport? _transport() {
    switch (settings.printerKind) {
      case 'network':
        if (settings.printerHost.isNotEmpty) {
          return TcpEscPosTransport(host: settings.printerHost, port: settings.printerPort);
        }
      case 'bluetooth':
        if (settings.printerAddress.isNotEmpty) {
          return BluetoothEscPosTransport(address: settings.printerAddress);
        }
      case 'usb':
        if (settings.printerUsbId != 0) {
          return UsbEscPosTransport(deviceId: settings.printerUsbId);
        }
      case 'windows':
        if (Platform.isWindows && settings.printerName.isNotEmpty) {
          return WindowsEscPosTransport(printerName: settings.printerName);
        }
    }
    return null;
  }
}
