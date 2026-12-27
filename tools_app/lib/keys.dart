/// المفتاح العام للإنتاج — نفس PUBLIC_KEY_B64 اللي في src/license.mjs.
///
/// الأداة بتتأكد إن البذرة اللي فكّت تشفيرها بتطلّع المفتاح ده بالظبط قبل ما
/// تسمح بأي إصدار. لو مختلف، معناها إن الملف المشفّر مش بتاع نسخة الإنتاج.
const String productionPublicKeyB64 = 'WnCE/eiTgimUmtwfx2GFmy5k+KGkBKxteO6HKLrCXp4=';
