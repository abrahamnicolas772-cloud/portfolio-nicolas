const crypto = require('node:crypto');
const { sendPaymentEmail } = require('../lib/ebook-delivery');

const TEST_RECIPIENT = 'nicholson2022@icloud.com';

function hasValidToken(req) {
  const expected = String(process.env.EMAIL_TEST_TOKEN_TEMP || '');
  const authorization = String(req.headers.authorization || '');
  const supplied = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = async function emailTestOnce(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!hasValidToken(req)) return res.status(403).json({ error: 'Not authorized.' });

  const transactionId = `EMAIL-TEST-${crypto.randomUUID()}`;
  try {
    const result = await sendPaymentEmail({
      email: TEST_RECIPIENT,
      packageId: 'complete',
      transactionId,
    });
    return res.status(200).json({ sent: true, alreadySent: result.alreadySent });
  } catch (error) {
    console.error('One-time ebook email test failed', { message: error.message });
    return res.status(502).json({ error: 'Test email could not be sent.' });
  }
};
