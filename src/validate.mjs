// تحقق على المدخلات قبل ما الطلب يوصل لحزمة الـworker.
//
// السبب: الحزمة مشتركة مع النسخة السحابية، فبدل ما نعدّل كودها بنتحقق هنا.
// الهدف: صفر 500 من مدخلات غلط، ورسالة عربية واضحة بدل انفجار داخلي.

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const int = (v) => (Number.isInteger(v) ? v : Number.isFinite(Number(v)) && String(v).trim() !== '' ? Math.trunc(Number(v)) : NaN);
const num = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));

const ERR = {
  email: 'البريد الإلكتروني غير صحيح',
  field: (name) => `حقل «${name}» غير صحيح`,
  array: (name) => `حقل «${name}» لازم يبقى قيمة واحدة مش قائمة`,
  number: (name) => `«${name}» لازم يبقى رقم`,
  positive: (name) => `«${name}» لازم يبقى أكبر من صفر`,
  range: (name, a, b) => `«${name}» لازم يبقى بين ${a} و${b}`,
  missing: (name) => `«${name}» مطلوب`,
  notFound: (name) => `«${name}» مش موجود`,
};

/// بيرجّع نص الخطأ العربي أو null لو الطلب سليم.
/// `db` اختياري — بيتستخدم في التأكد من وجود عميل/صنف.
export async function validateRequest(method, pathname, body, db) {
  if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH') return null;
  if (body === undefined || body === null) return null;

  if (pathname === '/api/login' || pathname === '/api/login/pin') {
    if (!isObj(body)) return 'البيانات لازم تكون كائن JSON';
    const email = body.email;
    if (typeof email !== 'string' || !email.includes('@')) return ERR.email;
    for (const k of ['password', 'pin']) {
      if (body[k] !== undefined && typeof body[k] !== 'string') return ERR.field(k);
    }
    return null;
  }

  if (pathname === '/api/suppliers' || pathname === '/api/insurance_companies') {
    if (!isObj(body)) return 'البيانات لازم تكون كائن JSON';
    for (const [k, v] of Object.entries(body)) {
      if (Array.isArray(v)) return ERR.array(k);
      if (v !== null && typeof v === 'object') return ERR.array(k);
    }
    if (body.active !== undefined && ![0, 1, true, false, '0', '1'].includes(body.active)) {
      return ERR.field('active');
    }
    return null;
  }

  if (pathname === '/api/claims/settle') {
    if (!isObj(body)) return 'البيانات لازم تكون كائن JSON';
    if (body.amount !== undefined) {
      const a = num(body.amount);
      if (!Number.isFinite(a)) return ERR.number('المبلغ');
      if (a <= 0) return ERR.positive('المبلغ');
    }
    if (body.id !== undefined && !(int(body.id) > 0)) return ERR.field('رقم المطالبة');
    return null;
  }

  if (pathname === '/api/loyalty/adjust') {
    if (!isObj(body)) return 'البيانات لازم تكون كائن JSON';
    if (!(int(body.customer_id) > 0)) return ERR.missing('العميل');
    const p = int(body.points);
    if (!Number.isFinite(p)) return ERR.number('النقاط');
    if (Math.abs(p) > 10000) return ERR.range('النقاط', -10000, 10000);
    return null;
  }

  if (pathname === '/api/purchase-orders') {
    if (!isObj(body)) return 'البيانات لازم تكون كائن JSON';
    if (!(int(body.supplier_id) > 0)) return ERR.missing('المورد');
    const items = body.items || body.lines;
    if (!Array.isArray(items) || items.length === 0) return ERR.missing('بنود أمر الشراء');
    for (const it of items) {
      if (!isObj(it)) return ERR.field('بند');
      if (!(int(it.product_id) > 0)) return ERR.field('الصنف في البند');
      // الشاشة بتبعت الكمية بالعلب (qty_boxes) زي عقد الحزمة — والواجهة القديمة
      // كانت بتبعت qty_strips/qty. أي واحد فيهم مقبول، بس لازم يبقى رقم موجب.
      const q = num(it.qty_strips ?? it.qty ?? it.qty_boxes);
      if (!Number.isFinite(q) || q <= 0) return ERR.positive('الكمية في البند');
      for (const k of ['bonus_boxes', 'cost_box', 'bonus_strips']) {
        if (it[k] === undefined || it[k] === null || it[k] === '') continue;
        const v = num(it[k]);
        if (!Number.isFinite(v)) return ERR.number(k === 'cost_box' ? 'سعر العلبة' : 'علب البونص');
        if (v < 0) return ERR.number(k === 'cost_box' ? 'سعر العلبة' : 'علب البونص');
      }
    }
    return null;
  }

  if (pathname === '/api/offers') {
    if (!isObj(body)) return 'البيانات لازم تكون كائن JSON';
    if (body.discount_percent !== undefined && body.discount_percent !== '') {
      const d = num(body.discount_percent);
      if (!Number.isFinite(d)) return ERR.number('نسبة الخصم');
      if (d < 0 || d > 100) return ERR.range('نسبة الخصم', 0, 100);
    }
    return null;
  }

  if (pathname === '/api/audit') {
    if (!isObj(body)) return 'البيانات لازم تكون كائن JSON';
    if (body.qty !== undefined) {
      const q = num(body.qty);
      if (!Number.isFinite(q)) return ERR.number('الكمية');
      if (q <= 0) return ERR.positive('الكمية');
    }
    if (body.product_id !== undefined && db) {
      const id = int(body.product_id);
      if (!(id > 0)) return ERR.field('الصنف');
      const row = await db.prepare('SELECT id FROM products WHERE id=?').bind(id).first().catch(() => null);
      if (!row) return ERR.notFound('الصنف');
    }
    return null;
  }

  if (pathname === '/api/payroll' || pathname === '/api/payroll/generate') {
    if (!isObj(body)) return 'البيانات لازم تكون كائن JSON';
    if (body.period !== undefined && body.period !== '' && !/^\d{4}-\d{2}$/.test(String(body.period))) {
      return '«الفترة» لازم تكون بالشكل 2026-12';
    }
    return null;
  }

  if (pathname === '/api/sales' || pathname === '/api/checkout') {
    if (!isObj(body)) return 'البيانات لازم تكون كائن JSON';
    if (body.discount_percent !== undefined) {
      const d = num(body.discount_percent);
      if (!Number.isFinite(d)) return ERR.number('نسبة الخصم');
      if (d < 0 || d > 100) return ERR.range('نسبة الخصم', 0, 100);
    }
    const method = String(body.payment_method || body.pay_method || '').toLowerCase();
    // الآجل ممكن ييجي كطريقة دفع أو كجزء مدفوع بالآجل (paid_credit) مع طريقة تانية.
    const creditPart = num(body.paid_credit);
    const credit = ['credit', 'on_account', 'paid_credit', 'آجل', 'اجل'].includes(method) ||
      body.on_account === true ||
      (Number.isFinite(creditPart) && creditPart > 0);
    if (credit) {
      const cid = int(body.customer_id);
      if (!(cid > 0)) return ERR.missing('العميل');
      if (db) {
        const row = await db.prepare('SELECT id FROM customers WHERE id=?').bind(cid).first().catch(() => null);
        if (!row) return ERR.notFound('العميل');
      }
    }
    return null;
  }

  return null;
}
