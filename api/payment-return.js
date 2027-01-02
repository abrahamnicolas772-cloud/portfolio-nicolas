const crypto = require('node:crypto');
const { isExpectedPaymentAmount, sendPaymentEmail } = require('../lib/ebook-delivery');
const { isPromoMetadata, markPromoPaid } = require('../lib/ebook-promo');

const ALLOWED_ORIGINS = new Set(['https://nicolabs.space', 'https://www.nicolabs.space']);

module.exports = async function paymentReturn(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  if (origin && !ALLOWED_ORIGINS.has(origin)) return res.status(403).json({ error: 'Origin not allowed.' });

  const queryStart = String(req.url || '').indexOf('?');
  if (queryStart < 0) return res.status(400).json({ error: 'Invalid return data.' });
  const rawQuery = String(req.url).slice(queryStart + 1);
  const signatureMarker = '&signature=';
  const signaturePosition = rawQuery.lastIndexOf(signatureMarker);
  if (signaturePosition < 0) return res.status(403).json({ error: 'Invalid return signature.' });

  const signedQuery = rawQuery.slice(0, signaturePosition);
  const suppliedSignature = rawQuery.slice(signaturePosition + signatureMarker.length);
  const webhookSecret = process.env.TRANZAK_WEBHOOK_SECRET;
  if (!webhookSecret || !/^[a-f0-9]{64}$/i.test(suppliedSignature)) {
    return res.status(403).json({ error: 'Invalid return signature.' });
  }
  const expectedSignature = crypto.createHmac('sha256', webhookSecret).update(signedQuery).digest();
  const receivedSignature = Buffer.from(suppliedSignature, 'hex');
  if (receivedSignature.length !== expectedSignature.length || !crypto.timingSafeEqual(receivedSignature, expectedSignature)) {
    return res.status(403).json({ error: 'Invalid return signature.' });
  }

  const params = new URLSearchParams(signedQuery);
  const transactionId = String(params.get('transaction_id') || '');
  if (!/^[A-Za-z0-9-]{1,100}$/.test(transactionId) || !process.env.TRANZAK_API_KEY) {
    return res.status(400).json({ error: 'Invalid return data.' });
  }

  try {
    const response = await fetch(`https://api.tranzak.co/api/gateway/v1/payments/${encodeURIComponent(transactionId)}`, {
      headers: { 'X-Api-Key': process.env.TRANZAK_API_KEY, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      console.error('Tranzak return status lookup failed', { transactionId, status: response.status });
      return res.status(502).json({ error: 'Payment status is temporarily unavailable.' });
    }
    const payload = await response.json().catch(() => ({}));
    const payment = payload.payment && typeof payload.payment === 'object' ? payload.payment : payload;
    if (payment.transaction_id && String(payment.transaction_id) !== transactionId) {
      return res.status(502).json({ error: 'Payment status could not be verified.' });
    }
    if (!String(payment.reference || '').startsWith('CFZ-')) {
      return res.status(403).json({ error: 'This payment does not match the ebook checkout.' });
    }

    const status = String(payment.status || '').toLowerCase();
    if (status === 'completed') {
      const metadata = payment.metadata || {};
      const packageId = metadata.product_package;
      const email = String(metadata.delivery_email || payment.customer?.email || '').trim().toLowerCase();
      if (!packageId || !isExpectedPaymentAmount(payment, packageId) || !email) {
        console.error('Completed ebook return is missing delivery details', { transactionId, packageId });
        return res.status(502).json({ error: 'Livrezon an poko ka konfime. Eseye rafrechi paj la.' });
      }
      const hasPromo = Boolean(metadata.promo_campaign || metadata.promo_token_hash);
      if (hasPromo) {
        if (!isPromoMetadata(metadata)) return res.status(502).json({ error: 'Detay pwomosyon an pa valab.' });
        try {
          const claimed = await markPromoPaid({
            hash: metadata.promo_token_hash, email, reference: payment.reference, transactionId,
          });
          if (!claimed) return res.status(502).json({ error: 'Lyen pwomosyon an pa koresponn ak peman sa a.' });
        } catch (error) {
          console.error('Promo payment return could not be recorded', { transactionId, message: error.message });
          return res.status(502).json({ error: 'Nou poko ka konfime acha pwomosyon an. Rafrechi paj la.' });
        }
      }
      try {
        const result = await sendPaymentEmail({ email, packageId, transactionId, promo: hasPromo, promoTokenHash: metadata.promo_token_hash });
        if (result.alreadySent) console.info('Ebook delivery already completed', { transactionId });
        return res.status(200).json({ status: 'completed', emailSent: true });
      } catch (error) {
        console.error('Payment return email delivery failed', { transactionId, message: error.message });
        return res.status(502).json({ error: 'Peman an reyisi, men imel liv la poko voye. Rafrechi paj la pou eseye ankò.' });
      }
    }
    if (status === 'failed' || status === 'refunded') return res.status(200).json({ status: 'failed' });
    return res.status(200).json({ status: 'pending' });
  } catch (error) {
    console.error('Tranzak return lookup failed', { transactionId, message: error.message });
    return res.status(502).json({ error: 'Payment status is temporarily unavailable.' });
  }
};
