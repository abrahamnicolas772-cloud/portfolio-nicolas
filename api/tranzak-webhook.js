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

function createDownloadUrl({ packageId, transactionId }) {
  const expires = String(Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60);
  const payload = `v1\n${packageId}\n${transactionId}\n${expires}`;
  const signature = crypto.createHmac('sha256', process.env.DOWNLOAD_LINK_SECRET).update(payload).digest('hex');
  const url = new URL('https://api.nicolabs.space/api/download');
  url.searchParams.set('package', packageId);
  url.searchParams.set('transaction', transactionId);
  url.searchParams.set('expires', expires);
  url.searchParams.set('signature', signature);
  return url.toString();
}

async function sendEmail({ email, packageId, transactionId }) {
  const complete = packageId === 'complete';
  const downloadUrl = createDownloadUrl({ packageId, transactionId });
  const fileName = complete ? 'Coding-From-Zero-Pack-30.zip' : 'Coding-From-Zero-PDF.pdf';
  const sender = getEmailSender();
  if (!sender) throw new Error('EMAIL_FROM must be a valid Gmail sender address.');
  const appPassword = String(process.env.GMAIL_APP_PASSWORD || '').replace(/\s/g, '');
  if (!appPassword) throw new Error('GMAIL_APP_PASSWORD is not configured.');
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user: sender.email, pass: appPassword },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  await transporter.sendMail({
    from: sender.name ? { name: sender.name, address: sender.email } : sender.email,
    to: email,
    subject: 'Acha Coding from Zero ou konfime',
    text: `Mèsi pou acha ou! Telechaje ${fileName} la nan lyen sa a: ${downloadUrl}\n\nLyen an ap fonksyone pandan 30 jou. Referans peman: ${transactionId}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#14233b"><h1>Mèsi pou acha ou!</h1><p>Pakè ou achte a pare pou telechaje:</p><p><a href="${escapeHtml(downloadUrl)}" style="display:inline-block;padding:13px 20px;border-radius:9px;background:#12b879;color:#fff;text-decoration:none;font-weight:700">Telechaje pakè a</a></p><p>Lyen an ap fonksyone pandan 30 jou.</p><p style="color:#68778c;font-size:12px">Referans peman: ${escapeHtml(transactionId)}</p></div>`,
    messageId: `<${idempotencyUuid(transactionId)}@nicolabs.space>`,
    headers: { 'X-Coding-From-Zero-Transaction': transactionId },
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
