const crypto = require('node:crypto');

module.exports = async function brevoCheck(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

  const expected = process.env.EMAIL_TEST_TOKEN || '';
  const provided = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(provided).digest();
  if (!expected || !crypto.timingSafeEqual(a, b)) return res.status(404).json({ error: 'Not found.' });
  if (!process.env.BREVO_API_KEY) return res.status(503).json({ brevoAuth: 'missing-key' });

  try {
    const response = await fetch('https://api.brevo.com/v3/account', {
      headers: { 'api-key': process.env.BREVO_API_KEY },
      signal: AbortSignal.timeout(12000),
    });
    return res.status(200).json({ brevoAuth: response.ok ? 'accepted' : 'rejected', brevoStatus: response.status });
  } catch {
    return res.status(502).json({ brevoAuth: 'network-error' });
  }
};
