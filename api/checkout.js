const crypto = require('node:crypto');

const PRODUCTS = {
  pdf: { amount: 15, title: 'Coding from Zero — Pakè PDF' },
  complete: { amount: 30, title: 'Coding from Zero — Pakè Konplè' },
};
const METHODS = new Set(['moncash', 'natcash', 'card']);
const ALLOWED_ORIGINS = new Set(['https://nicolabs.space', 'https://www.nicolabs.space']);

function reply(res, status, data) {
  res.status(status).json(data);
}

module.exports = async function checkout(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return reply(res, 405, { error: 'Metòd sa a pa disponib.' });
  if (origin && !ALLOWED_ORIGINS.has(origin)) return reply(res, 403, { error: 'Orijin sa a pa otorize.' });

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const product = PRODUCTS[body.package];
  const method = String(body.method || '').toLowerCase();
  const name = String(body.name || '').trim().slice(0, 100);
  const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
  const phone = String(body.phone || '').trim().slice(0, 30);
  if (!product || !METHODS.has(method) || name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return reply(res, 400, { error: 'Tcheke non, imel, pakè ak metòd peman ou chwazi a.' });
  }
  if (method !== 'card' && !phone) return reply(res, 400, { error: 'Antre nimewo telefòn ki konekte ak MonCash oswa NatCash ou.' });

  const configReady = process.env.TRANZAK_API_KEY && process.env.BREVO_API_KEY && process.env.EMAIL_FROM &&
    process.env.EBOOK_PDF_URL && (body.package !== 'complete' || process.env.COMPLETE_BUNDLE_URL);
  if (!configReady) {
    return reply(res, 503, { error: 'Acha a poko louvri. N ap fini konfigirasyon peman ak liv la anvan.' });
  }

  const reference = `CFZ-${crypto.randomUUID()}`;
  try {
    const response = await fetch('https://api.tranzak.co/api/gateway/v1/payments', {
      method: 'POST',
      headers: { 'X-Api-Key': process.env.TRANZAK_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: product.amount,
        currency: 'USD',
        payment_method: method,
        customer_name: name,
        customer_email: email,
        ...(phone ? { customer_phone: phone } : {}),
        reference,
        description: product.title,
        metadata: { product_package: body.package, delivery_email: email },
      }),
      signal: AbortSignal.timeout(12000),
    });
    const payment = await response.json().catch(() => ({}));
    const paymentUrl = typeof payment.payment_url === 'string' ? new URL(payment.payment_url) : null;
    if (!response.ok || !paymentUrl || paymentUrl.protocol !== 'https:') {
      console.error('Tranzak payment creation failed', { status: response.status, reference });
      return reply(res, 502, { error: 'Tranzak pa t kapab kòmanse peman an. Eseye ankò.' });
    }
    return reply(res, 200, { paymentUrl: paymentUrl.toString() });
  } catch (error) {
    console.error('Checkout request failed', { reference, message: error.message });
    return reply(res, 502, { error: 'Nou pa rive konekte ak sèvis peman an. Eseye ankò pita.' });
  }
};
