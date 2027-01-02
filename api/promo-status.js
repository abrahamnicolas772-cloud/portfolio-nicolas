const { getPromoLinkStatus } = require('../lib/ebook-promo');

const ALLOWED_ORIGINS = new Set(['https://nicolabs.space', 'https://www.nicolabs.space']);

module.exports = async function promoStatus(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Metòd sa a pa disponib.' });
  if (origin && !ALLOWED_ORIGINS.has(origin)) return res.status(403).json({ error: 'Orijin sa a pa otorize.' });

  const token = String(req.query?.token || '');
  try {
    return res.status(200).json(await getPromoLinkStatus(token));
  } catch (error) {
    console.error('Promo link status could not be read', { message: error.message });
    return res.status(503).json({ error: 'Nou pa ka verifye lyen pwomosyon an kounye a.' });
  }
};
