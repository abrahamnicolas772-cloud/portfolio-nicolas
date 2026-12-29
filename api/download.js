const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { get } = require('@vercel/blob');

const ASSETS = {
  pdf: { path: 'coding-from-zero/ebook.pdf', filename: 'Coding-From-Zero-PDF.pdf', type: 'application/pdf' },
  complete: { path: 'coding-from-zero/pack-30.zip', filename: 'Coding-From-Zero-Pack-30.zip', type: 'application/zip' },
};

module.exports = async function download(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });

  const packageId = String(req.query.package || '');
  const asset = ASSETS[packageId];
  const transactionId = String(req.query.transaction || '');
  const expires = String(req.query.expires || '');
  const signature = String(req.query.signature || '');
  const expiry = Number(expires);
  const now = Math.floor(Date.now() / 1000);
  if (!asset || !/^[A-Za-z0-9-]{1,100}$/.test(transactionId) || !/^\d{10}$/.test(expires) ||
      !Number.isSafeInteger(expiry) || expiry < now || expiry > now + 30 * 24 * 60 * 60 + 60 ||
      !/^[a-f0-9]{64}$/i.test(signature) || !process.env.DOWNLOAD_LINK_SECRET) {
    return res.status(403).json({ error: 'This download link is invalid or has expired.' });
  }

  const payload = `v1\n${packageId}\n${transactionId}\n${expires}`;
  const expected = crypto.createHmac('sha256', process.env.DOWNLOAD_LINK_SECRET).update(payload).digest();
  const received = Buffer.from(signature, 'hex');
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return res.status(403).json({ error: 'This download link is invalid or has expired.' });
  }

  try {
    const blob = await get(asset.path, { access: 'private' });
    if (!blob || blob.statusCode !== 200) return res.status(404).json({ error: 'The ebook file was not found.' });
    res.setHeader('Content-Type', asset.type);
    res.setHeader('Content-Disposition', `attachment; filename="${asset.filename}"`);
    await pipeline(Readable.fromWeb(blob.stream), res);
  } catch (error) {
    console.error('Private ebook download failed', { packageId, message: error.message });
    if (!res.headersSent) return res.status(500).json({ error: 'The download could not be started.' });
    res.destroy(error);
  }
};
