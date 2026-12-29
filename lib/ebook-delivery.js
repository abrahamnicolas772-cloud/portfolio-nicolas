const crypto = require('node:crypto');
const { get, put, del } = require('@vercel/blob');
const nodemailer = require('nodemailer');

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
    conversion.charged_currency === 'HTG' && Number(conversion.charged_amount) === amount;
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

async function sendPaymentEmail({ email, packageId, transactionId }) {
  if (!process.env.BLOB_READ_WRITE_TOKEN || !process.env.DOWNLOAD_LINK_SECRET || !process.env.GMAIL_APP_PASSWORD) {
    throw new Error('Email delivery configuration is incomplete.');
  }
  const sender = getEmailSender();
  if (!sender) throw new Error('EMAIL_FROM must be a valid Gmail sender address.');
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw new Error('Payment email is invalid.');

  const claimId = crypto.createHash('sha256').update(`ebook-email\n${transactionId}`).digest('hex');
  const claimPath = `coding-from-zero/email-claims/${claimId}.json`;
  try {
    await put(claimPath, JSON.stringify({ transactionId, claimedAt: new Date().toISOString() }), {
      access: 'private', contentType: 'application/json', addRandomSuffix: false,
    });
  } catch (error) {
    try {
      const existing = await get(claimPath, { access: 'private' });
      if (existing?.statusCode === 200) return { alreadySent: true };
    } catch { /* Keep the original storage failure. */ }
    throw error;
  }

  try {
    const complete = packageId === 'complete';
    const downloadUrl = createDownloadUrl({ packageId, transactionId, email: normalizedEmail });
    const packageName = complete ? 'Pakè Konplè' : 'Pakè PDF';
    const transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: sender.email, pass: String(process.env.GMAIL_APP_PASSWORD).replace(/\s/g, '') },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    });
    const result = await transporter.sendMail({
      from: sender.name ? { name: sender.name, address: sender.email } : sender.email,
      to: normalizedEmail,
      subject: `Coding from Zero: your ${complete ? 'Complete Pack' : 'PDF'} is ready`,
      text: `Bonjou,\n\nMèsi pou acha Coding from Zero. Pakè ${packageName} ou a pare.\n\nTelechaje li isit la: ${downloadUrl}\n\nLyen sa a ekspire nan 7 jou epi li sèvi yon sèl fwa.\n\nNicoLabs`,
      html: `<div style="margin:0 auto;max-width:560px;padding:28px 20px;font-family:Arial,Helvetica,sans-serif;color:#14243b;line-height:1.6"><div style="height:4px;background:#20c997;border-radius:4px"></div><p style="margin:24px 0 6px;color:#16835f;font-size:13px;font-weight:bold">NICOLABS · CODING FROM ZERO</p><h1 style="margin:0 0 10px;font-size:25px;line-height:1.25">Pakè ou a pare.</h1><p style="margin:0 0 18px">Mèsi pou acha a. Pakè ${escapeHtml(packageName)} ou a pare pou telechaje.</p><p style="margin:24px 0"><a href="${escapeHtml(downloadUrl)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#13875f;color:#fff;text-decoration:none;font-weight:bold">Telechaje Coding from Zero</a></p><p style="margin:0;color:#526276;font-size:13px">Lyen an ekspire nan 7 jou epi li sèvi yon sèl fwa.</p><p style="margin:18px 0 0;color:#8a96a3;font-size:11px">Referans acha: ${escapeHtml(transactionId)}</p></div>`,
      messageId: `<${idempotencyUuid(transactionId)}@nicolabs.space>`,
      headers: { 'X-Coding-From-Zero-Transaction': transactionId },
    });
    console.info('Gmail SMTP accepted ebook delivery email', { transactionId, packageId, messageId: result.messageId });
    return { alreadySent: false };
  } catch (error) {
    await del(claimPath).catch(() => {});
    throw error;
  }
}

module.exports = { getEmailSender, isExpectedPaymentAmount, sendPaymentEmail };
