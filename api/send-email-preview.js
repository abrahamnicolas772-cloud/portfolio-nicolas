const crypto = require('node:crypto');
const { sendEmail } = require('./tranzak-webhook');

const TEST_RECIPIENT = 'nicholson2022@icloud.com';

module.exports = async function sendTestEmail(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

  const expected = Buffer.from(String(process.env.EMAIL_TEST_TOKEN || ''));
  const authorization = String(req.headers.authorization || '');
  const supplied = Buffer.from(authorization.replace(/^Bearer\s+/i, ''));
  if (!expected.length || supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return res.status(403).json({ error: 'Unauthorized.' });
  }

  const transactionId = `CFZ-REMAIL-${Date.now()}`;
  try {
    await sendEmail({
      email: TEST_RECIPIENT,
      packageId: 'complete',
      transactionId,
      subject: 'Nouvo lyen pou Coding from Zero · Pakè $30',
    });
    return res.status(200).json({ sent: true });
  } catch (error) {
    console.error('Authorized email resend failed', { transactionId, message: error.message });
    return res.status(502).json({ error: 'Email delivery failed.' });
  }
};
