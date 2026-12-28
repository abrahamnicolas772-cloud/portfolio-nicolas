const crypto = require('node:crypto');
const { sendEmail } = require('./tranzak-webhook');

const TEST_RECIPIENT = 'nicholson2022@icloud.com';

module.exports = async function testEmail(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

  const expected = process.env.EMAIL_TEST_TOKEN || '';
  const provided = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  if (!expected || !crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return res.status(404).json({ error: 'Not found.' });
  }
  if (!process.env.BREVO_API_KEY || !process.env.BLOB_READ_WRITE_TOKEN || !process.env.EMAIL_FROM) {
    return res.status(503).json({ stage: 'configuration', error: 'Email delivery is not configured.' });
  }

  try {
    const sent = await sendEmail({
      email: TEST_RECIPIENT,
      packageId: 'complete',
      transactionId: 'NO-CHARGE-TEST',
      isTest: true,
    });
    if (!sent.ok) return res.status(502).json({ stage: 'brevo', status: sent.status });
    return res.status(200).json({ sent: true, recipient: TEST_RECIPIENT });
  } catch (error) {
    console.error('No-charge email test failed', { message: error.message });
    return res.status(502).json({ stage: 'private-attachment-or-request', error: error.message });
  }
};
