import 'package:flutter_test/flutter_test.dart';
import 'package:pharmacy_native/data/auto_sync.dart';

/// (بند ٨ v1.4.0) مزامنة ويندوز التلقائية عند رجوع الشبكة:
/// flush **مرة واحدة** أول ما السيرفر يرد، ومش بيتكرر غير بعد انقطاع جديد،
/// ومش بيحصل خالص لو مفيش شغل مستني.
void main() {
  test('شغل معلّق + السيرفر رد → flush واحد بس مهما تكرر الفحص', () async {
    var flushes = 0;
    var pending = 3;
    var up = false;
    final f = ReconnectFlusher(
      pending: () async => pending,
      failed: () async => 0,
      reachable: () async => up,
      onOffline: () {},
      onOnline: () {},
      flush: () async {
        flushes++;
        pending = 0;
      },
    );

    // السيرفر لسه مش راد → مفيش flush.
    expect(await f.tick(), isFalse);
    expect(flushes, 0);

    // رجع → flush واحد، والطابور اتفضّى.
    up = true;
    expect(await f.tick(), isTrue);
    expect(flushes, 1);

    // فحوص تانية بعد كده → مفيش flush تاني.
    expect(await f.tick(), isFalse);
    expect(await f.tick(), isFalse);
    expect(flushes, 1);
  });

  test('انقطاع جديد بيرجّع حق flush واحد تاني', () async {
    var flushes = 0;
    var pending = 1;
    var up = true;
    final f = ReconnectFlusher(
      pending: () async => pending,
      failed: () async => 0,
      reachable: () async => up,
      onOffline: () {},
      onOnline: () {},
      flush: () async {
        flushes++;
        pending = 0;
      },
    );
    expect(await f.tick(), isTrue);
    expect(flushes, 1);

    // انقطاع: الفحص بيسجّل offline وبيسمح بمحاولة جديدة.
    up = false;
    pending = 2;
    expect(await f.tick(), isFalse);
    expect(flushes, 1);

    up = true;
    expect(await f.tick(), isTrue);
    expect(flushes, 2);
  });

  test('مفيش شغل مستني → مفيش سؤال للسيرفر ولا flush', () async {
    var flushes = 0;
    var reachableCalls = 0;
    final f = ReconnectFlusher(
      pending: () async => 0,
      failed: () async => 0,
      reachable: () async {
        reachableCalls++;
        return true;
      },
      onOffline: () {},
      onOnline: () {},
      flush: () async => flushes++,
    );
    expect(await f.tick(), isFalse);
    expect(flushes, 0);
    expect(reachableCalls, 0);
  });

  test('عمليات فاشلة لوحدها كافية عشان الفحص يشتغل', () async {
    var flushes = 0;
    final f = ReconnectFlusher(
      pending: () async => 0,
      failed: () async => 4,
      reachable: () async => true,
      onOffline: () {},
      onOnline: () {},
      flush: () async => flushes++,
    );
    expect(await f.tick(), isTrue);
    expect(flushes, 1);
  });
}
