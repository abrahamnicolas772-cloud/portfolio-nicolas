const crypto = require('node:crypto');
const { getEmailSender, isExpectedPaymentAmount, sendPaymentEmail } = require('../lib/ebook-delivery');
const { isPromoMetadata, markPromoPaid } = require('../lib/ebook-promo');

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 64) {
        reject(new Error('Webhook body is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

module.exports = async function tranzakWebhook(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  const secret = process.env.TRANZAK_WEBHOOK_SECRET;
  if (!secret) return res.status(503).json({ error: 'Webhook is not configured.' });

  let raw;
  try { raw = await readRawBody(req); } catch { return res.status(413).json({ error: 'Invalid webhook body.' }); }
  const signature = String(req.headers['x-tranzak-signature'] || '');
  console.info('Tranzak webhook request received', { hasSignature: Boolean(signature), bodyBytes: raw.length });
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const receivedBuffer = Buffer.from(signature, 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  if (receivedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(receivedBuffer, expectedBuffer)) {
    console.error('Tranzak webhook signature rejected', { signatureLength: signature.length });
    return res.status(403).json({ error: 'Invalid signature.' });
  }

  let event;
  try { event = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'Invalid JSON.' }); }
  console.info('Tranzak webhook signature verified', { event: event.event, transactionId: event.data?.transaction_id });
  if (event.event !== 'payment.success') return res.status(200).json({ received: true });

  const payment = event.data || {};
  const meta = payment.metadata || {};
  const email = String(meta.delivery_email || payment.customer?.email || '').trim().toLowerCase();
  const packageId = meta.product_package;
  const hasPromo = Boolean(meta.promo_campaign || meta.promo_token_hash);
  if (payment.status !== 'completed' || !isExpectedPaymentAmount(payment, packageId) ||
      !payment.transaction_id || !email || !String(payment.reference || '').startsWith('CFZ-')) {
    console.error('Verified Tranzak event missing delivery details', { transactionId: payment.transaction_id, packageId });
    return res.status(400).json({ error: 'Payment event is missing delivery details.' });
  }
  if (hasPromo) {
    if (!isPromoMetadata(meta)) return res.status(400).json({ error: 'Promotion details are invalid.' });
    try {
      const claimed = await markPromoPaid({
        hash: meta.promo_token_hash, email, reference: payment.reference, transactionId: payment.transaction_id,
      });
      if (!claimed) {
        console.error('Promo payment did not match its reserved link', { transactionId: payment.transaction_id });
        return res.status(409).json({ error: 'Promotion reservation could not be confirmed.' });
      }
    } catch (error) {
      console.error('Promo payment could not be recorded', { transactionId: payment.transaction_id, message: error.message });
      return res.status(503).json({ error: 'Promotion purchase could not be recorded yet.' });
    }
  }
  if (!process.env.GMAIL_APP_PASSWORD || !process.env.DOWNLOAD_LINK_SECRET || !getEmailSender() || !process.env.BLOB_READ_WRITE_TOKEN) {
    console.error('Payment confirmed but product delivery is not configured', { transactionId: payment.transaction_id });
    return res.status(503).json({ error: 'Delivery is not configured yet.' });
  }

  try {
    const result = await sendPaymentEmail({ email, packageId, transactionId: payment.transaction_id, promo: hasPromo, promoTokenHash: meta.promo_token_hash });
    if (result.alreadySent) console.info('Ebook delivery already completed', { transactionId: payment.transaction_id });
    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('Email delivery request failed', { transactionId: payment.transaction_id, message: error.message });
    return res.status(502).json({ error: 'Email delivery failed.' });
  }
};

module.exports.config = { api: { bodyParser: false } };
