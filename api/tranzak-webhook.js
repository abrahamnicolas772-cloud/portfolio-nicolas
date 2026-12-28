const crypto = require('node:crypto');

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

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function getEmailSender() {
  const value = String(process.env.EMAIL_FROM || '').trim();
  const match = /^(?:(.+?)\s*<([^<>]+)>|([^<>\s]+@[^<>\s]+))$/.exec(value);
  if (!match) return null;
  const email = (match[2] || match[3]).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const name = match[1]?.trim();
  return { email, ...(name ? { name } : {}) };
}

function idempotencyUuid(transactionId) {
  const bytes = crypto.createHash('sha256').update(`coding-from-zero-${transactionId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function secureDownloadUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:') throw new Error('Download URLs must use HTTPS.');
  return url.toString();
}

function sendEmail({ email, packageId, transactionId }) {
  const complete = packageId === 'complete';
  const links = [
    { name: 'Ebook Coding from Zero (PDF)', url: secureDownloadUrl(process.env.EBOOK_PDF_URL) },
    ...(complete ? [{ name: 'Pakè Konplè (ZIP ak bonus)', url: secureDownloadUrl(process.env.COMPLETE_BUNDLE_URL) }] : []),
  ];
  // The complete ZIP already contains the PDF, so attach one file per order.
  // Brevo fetches the attachment URL while sending the transactional email.
  const attachments = complete
    ? [{ name: 'Coding-From-Zero-Pack-30.zip', url: secureDownloadUrl(process.env.COMPLETE_BUNDLE_URL) }]
    : [{ name: 'Coding-From-Zero-PDF.pdf', url: secureDownloadUrl(process.env.EBOOK_PDF_URL) }];
  const htmlLinks = links.map((link) => `<li style="margin:12px 0"><a href="${escapeHtml(link.url)}" style="color:#08764e;font-weight:700">Telechaje ${link.name}</a></li>`).join('');
  const sender = getEmailSender();
  if (!sender) throw new Error('EMAIL_FROM must be a valid verified Brevo sender.');
  return fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'Content-Type': 'application/json',
      idempotencyKey: idempotencyUuid(transactionId),
    },
    body: JSON.stringify({
      sender,
      to: [{ email }],
      subject: 'Acha Coding from Zero ou konfime',
      htmlContent: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#14233b"><h1>Mèsi pou acha ou!</h1><p>Peman ou konfime. Men resous ou yo:</p><ul>${htmlLinks}</ul><p>Kenbe imel sa a pou w jwenn lyen telechajman yo ankò.</p><p style="color:#68778c;font-size:12px">Referans peman: ${escapeHtml(transactionId)}</p></div>`,
      attachment: attachments,
    }),
    signal: AbortSignal.timeout(12000),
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
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const receivedBuffer = Buffer.from(signature, 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  if (receivedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(receivedBuffer, expectedBuffer)) {
    return res.status(403).json({ error: 'Invalid signature.' });
  }

  let event;
  try { event = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'Invalid JSON.' }); }
  if (event.event !== 'payment.success') return res.status(200).json({ received: true });

  const payment = event.data || {};
  const meta = payment.metadata || {};
  const email = String(meta.delivery_email || payment.customer?.email || '').trim().toLowerCase();
  const packageId = meta.product_package;
  const expectedAmount = packageId === 'pdf' ? '15.00' : packageId === 'complete' ? '30.00' : null;
  if (payment.status !== 'completed' || payment.currency !== 'USD' || String(payment.amount) !== expectedAmount ||
      !payment.transaction_id || !email || !expectedAmount) {
    console.error('Verified Tranzak event missing delivery details', { transactionId: payment.transaction_id, packageId });
    return res.status(400).json({ error: 'Payment event is missing delivery details.' });
  }
  if (!process.env.BREVO_API_KEY || !getEmailSender() || !process.env.EBOOK_PDF_URL ||
      (packageId === 'complete' && !process.env.COMPLETE_BUNDLE_URL)) {
    console.error('Payment confirmed but product delivery is not configured', { transactionId: payment.transaction_id });
    return res.status(503).json({ error: 'Delivery is not configured yet.' });
  }

  try {
    const sent = await sendEmail({ email, packageId, transactionId: payment.transaction_id });
    if (!sent.ok) {
      console.error('Brevo delivery failed', { status: sent.status, transactionId: payment.transaction_id });
      return res.status(502).json({ error: 'Email delivery failed.' });
    }
    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('Email delivery request failed', { transactionId: payment.transaction_id, message: error.message });
    return res.status(502).json({ error: 'Email delivery failed.' });
  }
};

module.exports.config = { api: { bodyParser: false } };
