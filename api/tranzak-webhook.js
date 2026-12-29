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
  const price = complete ? '$30' : '$15';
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
    subject: `Pakè ou a pare · Coding from Zero ${price}`,
    text: `Mèsi pou acha ou!\n\nPakè ${packageName} ou a pare pou telechaje. Lyen prive a ekspire nan 7 jou epi li sèvi yon sèl fwa. Pa pataje li.\n\nTelechaje: ${downloadUrl}\n\nReferans peman: ${transactionId}`,
    html: `<!doctype html>
<html lang="ht">
<body style="margin:0;padding:0;background:#eaf0f4;font-family:Arial,Helvetica,sans-serif;color:#13263d">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">Pakè ${packageName} ou a pare. Louvri imel la pou telechaje Coding from Zero.</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#eaf0f4;padding:28px 12px">
    <tr><td align="center">
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#fff;border:1px solid #dce5eb;border-radius:18px;overflow:hidden;box-shadow:0 18px 48px rgba(16,34,54,.12)">
        <tr><td height="4" style="height:4px;background:#28d59a;font-size:0;line-height:0">&nbsp;</td></tr>
        <tr><td style="padding:20px 28px;background:#0b1a30">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
            <td><img src="https://nicolabs.space/logo.png" alt="NicoLabs" width="112" height="44" style="display:block;width:112px;height:44px;object-fit:contain;border:0"></td>
            <td align="right" style="font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#a7b7c8">Coding from Zero<br><span style="color:#55d9aa;letter-spacing:.04em">Gid pratik pou kòmanse</span></td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:24px 30px 0;text-align:center">
          <h1 style="margin:0;color:#10213b;font-size:30px;line-height:1.15;letter-spacing:-.03em">Aksè ou pare.</h1>
          <p style="margin:10px auto 0;max-width:430px;color:#617287;font-size:14px;line-height:1.7">Mèsi paske ou chwazi Coding from Zero. Resous ou yo pare pou telechaje.</p>
        </td></tr>
        <tr><td align="center" style="padding:20px 24px 8px"><img src="https://nicolabs.space/CodingFromZero-Mockup-v4.png" alt="Liv Coding from Zero ak mockup telefòn" width="430" style="display:block;width:100%;max-width:430px;height:auto;border:0;border-radius:12px"></td></tr>
        <tr><td style="padding:18px 30px 30px">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border:1px solid #dfe8ed;border-radius:12px;background:#f7fafb"><tr>
            <td style="padding:16px 18px"><div style="font-size:10px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#718397">Pakè ou chwazi a</div><div style="margin-top:5px;font-size:16px;font-weight:700;color:#12243d">${escapeHtml(packageName)}</div><div style="margin-top:4px;font-size:12px;color:#66788b">${complete ? 'Ebook, kòd sous ak bonus' : 'Ebook PDF an Kreyòl ak egzèsis'}</div></td>
            <td align="right" style="padding:16px 18px;font-size:19px;font-weight:700;color:#087c56;white-space:nowrap">${price}</td>
          </tr></table>
          <table role="presentation" cellspacing="0" cellpadding="0" border="0" align="center" style="margin:20px auto 0"><tr><td align="center" bgcolor="#10ad72" style="border-radius:10px"><a href="${escapeHtml(downloadUrl)}" style="display:inline-block;padding:15px 26px;border:1px solid #10ad72;border-radius:10px;color:#fff;text-decoration:none;font-size:14px;font-weight:700">Louvri download prive a&nbsp; →</a></td></tr></table>
          <p style="margin:14px 0 0;text-align:center;color:#7b8998;font-size:11px;line-height:1.6">Lyen an ekspire nan 7 jou epi li ka sèvi yon sèl fwa. Kenbe li prive; premye download konfime a ap konsome aksè a.</p>
        </td></tr>
        <tr><td style="padding:18px 28px;border-top:1px solid #e8eef2;background:#f8fafb">
          <p style="margin:0 0 7px;color:#718195;font-size:11px;line-height:1.6">Si bouton an pa ouvri, sèvi ak lyen sa a:</p>
          <p style="margin:0;word-break:break-all;font-size:11px;line-height:1.6"><a href="${escapeHtml(downloadUrl)}" style="color:#087c56;text-decoration:underline">${escapeHtml(downloadUrl)}</a></p>
          <p style="margin:12px 0 0;color:#99a5b1;font-size:10px">Referans acha: ${escapeHtml(transactionId)}</p>
        </td></tr>
        <tr><td align="center" style="padding:16px 24px;background:#0b1a30;color:#a7b7c8;font-size:11px">Mèsi paske w ap aprann ak <span style="color:#55d9aa">NicoLabs</span>.</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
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
