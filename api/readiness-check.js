const { get } = require('@vercel/blob');

const ASSET_PATHS = ['coding-from-zero/ebook.pdf', 'coding-from-zero/pack-30.zip'];

module.exports = async function readinessCheck(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });

  const expected = String(process.env.ONE_TIME_READINESS_TOKEN || '');
  const provided = String(req.query?.token || '');
  if (!expected || provided !== expected) return res.status(404).json({ error: 'Not found.' });

  const settings = {
    tranzakApi: Boolean(process.env.TRANZAK_API_KEY),
    tranzakWebhook: Boolean(process.env.TRANZAK_WEBHOOK_SECRET),
    gmailAppPassword: Boolean(process.env.GMAIL_APP_PASSWORD),
    downloadLinkSecret: Boolean(process.env.DOWNLOAD_LINK_SECRET),
    blobToken: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    emailSender: Boolean(process.env.EMAIL_FROM && /^(?:(.+?)\s*<([^<>]+)>|([^<>\s]+@[^<>\s]+))$/.test(process.env.EMAIL_FROM)),
  };

  const assets = {};
  for (const path of ASSET_PATHS) {
    try {
      const blob = await get(path, { access: 'private' });
      assets[path] = Boolean(blob && blob.statusCode === 200);
    } catch {
      assets[path] = false;
    }
  }
  return res.status(200).json({ settings, privateAssets: assets });
};
