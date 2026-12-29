const crypto = require('node:crypto');
const { get } = require('@vercel/blob');
const nodemailer = require('nodemailer');

const PRIVATE_ASSETS = {
  pdf: 'coding-from-zero/ebook.pdf',
  complete: 'coding-from-zero/pack-30.zip',
};
const PRODUCT_PRICES_USD = { pdf: 15, complete: 30 };

function isExpectedPaymentAmount(payment, packageId) {
  const expectedUsd = PRODUCT_PRICES_USD[packageId];
  if (!expectedUsd) return false;

  const amount = Number(payment.amount);
  if (!Number.isFinite(amount)) return false;
  if (payment.currency === 'USD') return amount === expectedUsd;
  if (payment.currency !== 'HTG') return false;

  const conversion = payment.metadata?.tranzak_conversion;
  return conversion?.original_currency === 'USD' &&
    Number(conversion.original_amount) === expectedUsd &&
    conversion.charged_currency === 'HTG' &&
    Number(conversion.charged_amount) === amount;
}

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

function createDownloadUrl({ packageId, transactionId, email }) {
  const expires = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
  const payload = JSON.stringify({ packageId, transactionId, email, expires });
  const key = crypto.createHash('sha256').update(process.env.DOWNLOAD_LINK_SECRET).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const token = [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64url')).join('.');
  const url = new URL('https://api.nicolabs.space/api/download');
  url.searchParams.set('token', token);
  return url.toString();
}

async function sendEmail({ email, packageId, transactionId }) {
  const complete = packageId === 'complete';
  const downloadUrl = createDownloadUrl({ packageId, transactionId, email });
  const packageName = complete ? 'Pakè Konplè' : 'Pakè PDF';
  const sender = getEmailSender();
  if (!sender) throw new Error('EMAIL_FROM must be a valid Gmail sender address.');
  const appPassword = String(process.env.GMAIL_APP_PASSWORD || '').replace(/\s/g, '');
  if (!appPassword) throw new Error('GMAIL_APP_PASSWORD is not configured.');
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: sender.email, pass: appPassword },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  });
  const result = await transporter.sendMail({
    from: sender.name ? { name: sender.name, address: sender.email } : sender.email,
    to: email,
    subject: `Coding from Zero: your ${complete ? 'Complete Pack' : 'PDF'} is ready`,
    text: `Bonjou,\n\nMèsi pou acha Coding from Zero. Pakè ${packageName} ou a pare.\n\nTelechaje li isit la: ${downloadUrl}\n\nLyen sa a ekspire nan 7 jou epi li sèvi yon sèl fwa.\n\nNicoLabs`,
    html: `<div style="margin:0 auto;max-width:560px;padding:28px 20px;font-family:Arial,Helvetica,sans-serif;color:#14243b;line-height:1.6"><div style="height:4px;background:#20c997;border-radius:4px"></div><p style="margin:24px 0 6px;color:#16835f;font-size:13px;font-weight:bold">NICOLABS · CODING FROM ZERO</p><h1 style="margin:0 0 10px;font-size:25px;line-height:1.25">Pakè ou a pare.</h1><p style="margin:0 0 18px">Mèsi pou acha a. Pakè ${escapeHtml(packageName)} ou a pare pou telechaje.</p><p style="margin:24px 0"><a href="${escapeHtml(downloadUrl)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#13875f;color:#fff;text-decoration:none;font-weight:bold">Telechaje Coding from Zero</a></p><p style="margin:0;color:#526276;font-size:13px">Lyen an ekspire nan 7 jou epi li sèvi yon sèl fwa.</p><p style="margin:18px 0 0;color:#8a96a3;font-size:11px">Referans acha: ${escapeHtml(transactionId)}</p></div>`,
    messageId: `<${idempotencyUuid(transactionId)}@nicolabs.space>`,
    headers: { 'X-Coding-From-Zero-Transaction': transactionId },
  });
  console.info('Gmail SMTP accepted ebook delivery email', { transactionId, packageId, messageId: result.messageId });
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
  if (payment.status !== 'completed' || !isExpectedPaymentAmount(payment, packageId) ||
      !payment.transaction_id || !email || !String(payment.reference || '').startsWith('CFZ-')) {
    console.error('Verified Tranzak event missing delivery details', { transactionId: payment.transaction_id, packageId });
    return res.status(400).json({ error: 'Payment event is missing delivery details.' });
  }
  if (!process.env.GMAIL_APP_PASSWORD || !process.env.DOWNLOAD_LINK_SECRET || !getEmailSender() || !process.env.BLOB_READ_WRITE_TOKEN) {
    console.error('Payment confirmed but product delivery is not configured', { transactionId: payment.transaction_id });
    return res.status(503).json({ error: 'Delivery is not configured yet.' });
  }

  try {
    await sendEmail({ email, packageId, transactionId: payment.transaction_id });
    return res.status(200).json({ received: true });
  } catch (error) {
    console.error('Email delivery request failed', { transactionId: payment.transaction_id, message: error.message });
    return res.status(502).json({ error: 'Email delivery failed.' });
  }
};

module.exports.config = { api: { bodyParser: false } };
