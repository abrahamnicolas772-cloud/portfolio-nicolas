const crypto = require('node:crypto');

const ALLOWED_ORIGINS = new Set(['https://nicolabs.space', 'https://www.nicolabs.space']);

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) {
    const dummy = Buffer.alloc(a.length);
    crypto.timingSafeEqual(a, dummy);
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function authorized(req) {
  const expectedUser = process.env.DASHBOARD_USER || '';
  const expectedPassword = process.env.DASHBOARD_PASSWORD || '';
  const header = String(req.headers.authorization || '');
  if (!expectedUser || !expectedPassword || !header.startsWith('Basic ')) return false;
  let decoded;
  try { decoded = Buffer.from(header.slice(6), 'base64').toString('utf8'); } catch { return false; }
  const separator = decoded.indexOf(':');
  if (separator < 0) return false;
  return safeEqual(decoded.slice(0, separator), expectedUser) && safeEqual(decoded.slice(separator + 1), expectedPassword);
}

async function fetchPage(page) {
  const url = new URL('https://api.tranzak.co/api/gateway/v1/payments');
  url.searchParams.set('status', 'completed');
  url.searchParams.set('per_page', '100');
  url.searchParams.set('page', String(page));
  const response = await fetch(url, {
    headers: { 'X-Api-Key': process.env.TRANZAK_API_KEY },
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw new Error(`Tranzak list failed with ${response.status}`);
  return response.json();
}

module.exports = async function adminDashboard(req, res) {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization');
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  if (!authorized(req)) {
    res.setHeader('WWW-Authenticate', 'Basic realm="NicoLabs Ebook Dashboard", charset="UTF-8"');
    return res.status(401).json({ error: 'Aksè refize. Tcheke non itilizatè ak modpas la.' });
  }
  const connections = {
    tranzak: { apiKey: Boolean(process.env.TRANZAK_API_KEY), webhook: Boolean(process.env.TRANZAK_WEBHOOK_SECRET) },
    email: { ready: Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM) },
    files: { pdf: Boolean(process.env.EBOOK_PDF_URL), complete: Boolean(process.env.COMPLETE_BUNDLE_URL) },
    paypal: { ready: Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET) },
  };
  if (!process.env.TRANZAK_API_KEY) {
    return res.status(200).json({
      stats: { sales: 0, revenue: 0, pdf: 0, complete: 0, methods: {} },
      orders: [],
      connections,
      sourceUnavailable: true,
    });
  }

  try {
    const first = await fetchPage(1);
    const pages = Math.min(Number(first.pagination?.last_page) || 1, 25);
    const all = Array.isArray(first.data) ? [...first.data] : [];
    for (let start = 2; start <= pages; start += 5) {
      const batch = Array.from({ length: Math.min(5, pages - start + 1) }, (_, index) => start + index);
      const responses = await Promise.all(batch.map(fetchPage));
      responses.forEach((result) => { if (Array.isArray(result.data)) all.push(...result.data); });
    }

    const orders = all.filter((payment) => {
      const meta = payment.metadata || {};
      return String(payment.reference || '').startsWith('CFZ-') && ['pdf', 'complete'].includes(meta.product_package);
    }).map((payment) => {
      const meta = payment.metadata || {};
      return {
        id: String(payment.transaction_id || payment.reference),
        reference: String(payment.reference || ''),
        package: meta.product_package,
        amount: Number(payment.amount) || 0,
        currency: String(payment.currency || 'USD'),
        method: String(payment.payment_method || '—'),
        createdAt: payment.completed_at || payment.created_at || null,
        customerName: String(payment.customer?.name || 'Non pa disponib'),
        customerEmail: String(payment.customer?.email || meta.delivery_email || 'Imel pa disponib'),
      };
    }).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

    const stats = orders.reduce((result, order) => {
      result.sales += 1;
      result.revenue += order.amount;
      result[order.package] += 1;
      result.methods[order.method] = (result.methods[order.method] || 0) + 1;
      return result;
    }, { sales: 0, revenue: 0, pdf: 0, complete: 0, methods: {} });

    return res.status(200).json({
      stats,
      orders,
      connections,
      truncated: Number(first.pagination?.last_page || 1) > 25,
      completedPaymentPages: Number(first.pagination?.last_page || 1),
    });
  } catch (error) {
    console.error('Dashboard data request failed', { message: error.message });
    return res.status(502).json({ error: 'Pa rive chaje lavant Tranzak yo kounye a.' });
  }
};
