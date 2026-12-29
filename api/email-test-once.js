const crypto = require('node:crypto');
const { sendPaymentEmail } = require('../lib/ebook-delivery');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const expected = process.env.EMAIL_TEST_TOKEN_TEMP;
  const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!expected || supplied.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return res.status(404).json({ error: 'Not found' });
  }
  try {
    const result = await sendPaymentEmail({ email: 'nicholson2022@icloud.com', packageId: 'complete', transactionId: `template-resend-${Date.now()}` });
    return res.status(200).json({ sent: true, ...result });
  } catch (error) {
    console.error('One-time email test failed:', error?.message || error);
    return res.status(502).json({ error: 'Email delivery failed' });
  }
};
