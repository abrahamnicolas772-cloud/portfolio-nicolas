const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { get, put } = require('@vercel/blob');
const nodemailer = require('nodemailer');

const ASSETS = {
  pdf: { path: 'coding-from-zero/ebook.pdf', filename: 'Coding-From-Zero-PDF.pdf', type: 'application/pdf' },
  complete: { path: 'coding-from-zero/pack-30.zip', filename: 'Coding-From-Zero-Pack-30.zip', type: 'application/zip' },
};

function secretKey() {
  return crypto.createHash('sha256').update(String(process.env.DOWNLOAD_LINK_SECRET || '')).digest();
}

function decodeLink(token) {
  if (!process.env.DOWNLOAD_LINK_SECRET || typeof token !== 'string' || !/^[A-Za-z0-9_.-]{60,1500}$/.test(token)) return null;
  try {
    const [ivPart, tagPart, encryptedPart, ...extra] = token.split('.');
    if (extra.length || !ivPart || !tagPart || !encryptedPart) return null;
    const iv = Buffer.from(ivPart, 'base64url');
    const tag = Buffer.from(tagPart, 'base64url');
    const encrypted = Buffer.from(encryptedPart, 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', secretKey(), iv);
    decipher.setAuthTag(tag);
    const data = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    const link = JSON.parse(data);
    const now = Math.floor(Date.now() / 1000);
    if (!ASSETS[link.packageId] || !/^[A-Za-z0-9-]{1,100}$/.test(link.transactionId || '') ||
        !Number.isSafeInteger(link.expires) || link.expires < now || link.expires > now + 7 * 24 * 60 * 60 + 60 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(link.email || '')) return null;
    return { ...link, asset: ASSETS[link.packageId] };
  } catch {
    return null;
  }
}

function signChallenge(challenge) {
  const body = Buffer.from(JSON.stringify(challenge)).toString('base64url');
  const signature = crypto.createHmac('sha256', secretKey()).update(body).digest('base64url');
  return `${body}.${signature}`;
}

function makeChallengeCookie(token, link, code, attempts = 5) {
  return signChallenge({
    token: crypto.createHash('sha256').update(token).digest('hex'),
    transactionId: link.transactionId,
    code: crypto.createHash('sha256').update(code).digest('hex'),
    expires: Math.floor(Date.now() / 1000) + 10 * 60,
    attempts,
  });
}

function readChallengeCookie(req, token, link) {
  const rawCookies = String(req.headers.cookie || '').split(';');
  const entry = rawCookies.map((part) => part.trim()).find((part) => part.startsWith('cfz_download_challenge='));
  if (!entry) return null;
  const value = entry.slice('cfz_download_challenge='.length);
  const dot = value.lastIndexOf('.');
  if (dot < 1) return null;
  const body = value.slice(0, dot);
  const supplied = Buffer.from(value.slice(dot + 1), 'base64url');
  const expected = crypto.createHmac('sha256', secretKey()).update(body).digest();
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return null;
  try {
    const challenge = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    if (challenge.token !== tokenHash || challenge.transactionId !== link.transactionId ||
        !Number.isSafeInteger(challenge.expires) || challenge.expires < Math.floor(Date.now() / 1000) ||
        !Number.isInteger(challenge.attempts) || challenge.attempts < 1) return null;
    return challenge;
  } catch {
    return null;
  }
}

function clearChallengeCookie(res) {
  res.setHeader('Set-Cookie', 'cfz_download_challenge=; Path=/api/download; Max-Age=0; HttpOnly; Secure; SameSite=Strict');
}

function renderPage(token, needsCode) {
  const action = needsCode ? 'verify' : 'send';
  const content = needsCode
    ? '<h1>Verifye imel ou</h1><p>Nou voye yon kòd sekirite 6 chif bay achtè a. Antre kòd la pou kontinye.</p><label for="code">Kòd sekirite</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required>'
    : '<h1>Konfime aksè ou</h1><p>Nou pral voye yon kòd sekirite nan imel ki te sèvi pou acha a. Fichye a ap disponib sèlman apre verifikasyon.</p>';
  const button = needsCode ? 'Verifye epi telechaje' : 'Voye kòd sekirite a';
  return `<!doctype html><html lang="ht"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Telechajman prive · NicoLabs</title><style>
    *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 0,#18395a 0,#081426 55%);color:#f5f8fc;font:16px/1.6 Inter,system-ui,sans-serif}.card{width:min(100%,480px);padding:36px;border:1px solid #263950;border-radius:22px;background:linear-gradient(145deg,#10243c,#0b182b);box-shadow:0 30px 90px #0008}small{color:#55d9aa;letter-spacing:.14em;font-weight:700}h1{margin:12px 0;font-size:30px;line-height:1.15}p{color:#bac8d8}.note{font-size:13px;color:#94a6b9}label{display:block;margin-top:20px;color:#d6e2ee;font-size:13px;font-weight:700}input{width:100%;margin-top:8px;padding:15px;border:1px solid #36516c;border-radius:11px;background:#091729;color:#fff;font-size:22px;letter-spacing:.3em;text-align:center}button{width:100%;margin-top:18px;padding:15px;border:0;border-radius:12px;background:#22ce91;color:#06251c;font-size:15px;font-weight:800;cursor:pointer}button:hover{background:#58e4b0}
  </style><main class="card"><small>NICOLABS · CODING FROM ZERO</small><form method="post" action="/api/download"><input type="hidden" name="action" value="${action}"><input type="hidden" name="token" value="${token}">${content}<button type="submit">${button}</button></form><p class="note">Lyen sa a ekspire nan 7 jou epi li ka sèvi yon sèl fwa. Kòd la ekspire nan 10 minit; pa pataje li.</p></main></html>`;
}

function getSender() {
  const value = String(process.env.EMAIL_FROM || '').trim();
  const match = /^(?:(.+?)\s*<([^<>]+)>|([^<>\s]+@[^<>\s]+))$/.exec(value);
  if (!match) return null;
  const email = (match[2] || match[3]).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return { email, name: match[1]?.trim() };
}

async function sendCode(email, code, transactionId) {
  const sender = getSender();
  const appPassword = String(process.env.GMAIL_APP_PASSWORD || '').replace(/\s/g, '');
  if (!sender || !appPassword) throw new Error('Gmail SMTP delivery is not configured.');
  const transporter = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: sender.email, pass: appPassword },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  });
  const result = await transporter.sendMail({
    from: sender.name ? { name: sender.name, address: sender.email } : sender.email,
    to: email,
    subject: 'Kòd sekirite pou Coding from Zero',
    text: `Men kòd sekirite pou telechaje acha Coding from Zero ou a: ${code}\n\nKòd la valab pandan 10 minit. Pa pataje kòd sa a. Si se pa ou ki mande l, inyore imel sa a.`,
    html: `<div style="margin:0;padding:32px;background:#eef3f7;font:16px Arial,sans-serif;color:#10243c"><div style="max-width:480px;margin:auto;padding:32px;border:1px solid #dbe4eb;border-radius:16px;background:white"><p style="color:#087c56;font-size:11px;font-weight:bold;letter-spacing:2px">NICOLABS · CODING FROM ZERO</p><h1 style="font-size:24px">Konfime aksè ou</h1><p>Antre kòd sekirite sa a pou kontinye ak download acha ou a.</p><p style="margin:24px 0;padding:18px;border-radius:12px;background:#f2f7f5;color:#087c56;text-align:center;font-size:32px;font-weight:bold;letter-spacing:8px">${code}</p><p style="color:#66788b;font-size:13px">Kòd la valab pandan 10 minit. Pa pataje kòd sa a. Si se pa ou ki mande l, inyore imel sa a.</p></div></div>`,
    headers: { 'X-Coding-From-Zero-Transaction': transactionId },
  });
  console.info('Gmail SMTP accepted ebook verification email', { transactionId, messageId: result.messageId });
}

async function readForm(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new Error('Request too large.');
    chunks.push(chunk);
  }
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}

function secureEqualHex(left, right) {
  const a = Buffer.from(String(left || ''), 'hex');
  const b = Buffer.from(String(right || ''), 'hex');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

module.exports = async function download(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });

  let fields = req.method === 'GET' ? req.query : req.body;
  if (req.method === 'POST' && (!fields || typeof fields !== 'object' || !fields.action)) {
    try { fields = await readForm(req); } catch { return res.status(400).send('Demann download lan pa valab.'); }
  }
  const token = String(fields?.token || '');
  const link = decodeLink(token);
  if (!link) return res.status(403).send('Lyen sa a pa valab oswa li ekspire. Kontakte NicoLabs pou èd.');

  if (req.method === 'GET') {
    const challenge = readChallengeCookie(req, token, link);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(renderPage(token, Boolean(challenge)));
  }

  const action = String(fields.action || '');
  if (action === 'send') {
    if (readChallengeCookie(req, token, link)) return res.status(429).send('Nou deja voye yon kòd. Tcheke imel ou epi sèvi avè l nan 10 minit.');
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    try {
      await sendCode(link.email, code, link.transactionId);
      const cookie = makeChallengeCookie(token, link, code);
      res.setHeader('Set-Cookie', `cfz_download_challenge=${cookie}; Path=/api/download; Max-Age=600; HttpOnly; Secure; SameSite=Strict`);
      res.setHeader('Location', `/api/download?token=${encodeURIComponent(token)}`);
      return res.status(303).end();
    } catch (error) {
      console.error('Download verification email failed', { transactionId: link.transactionId, message: error.message });
      return res.status(503).send('Nou pa t ka voye kòd la kounye a. Eseye ankò oswa kontakte NicoLabs.');
    }
  }

  if (action !== 'verify') return res.status(400).send('Demann lan pa valab.');
  const challenge = readChallengeCookie(req, token, link);
  if (!challenge) {
    clearChallengeCookie(res);
    return res.status(403).send('Kòd la ekspire oswa li pa valab. Retounen nan lyen an pou mande yon nouvo kòd.');
  }
  const submittedHash = crypto.createHash('sha256').update(String(fields.code || '')).digest('hex');
  if (!/^\d{6}$/.test(String(fields.code || '')) || !secureEqualHex(challenge.code, submittedHash)) {
    if (challenge.attempts <= 1) clearChallengeCookie(res);
    else res.setHeader('Set-Cookie', `cfz_download_challenge=${signChallenge({ ...challenge, attempts: challenge.attempts - 1 })}; Path=/api/download; Max-Age=600; HttpOnly; Secure; SameSite=Strict`);
    return res.status(403).send(challenge.attempts <= 1 ? 'Ou depase kantite esè yo. Mande yon nouvo kòd.' : `Kòd la pa kòrèk. Ou rete ak ${challenge.attempts - 1} esè.`);
  }

  if (!process.env.BLOB_READ_WRITE_TOKEN) return res.status(503).send('Telechajman an pa disponib kounye a. Tanpri kontakte NicoLabs.');
  const claimId = crypto.createHash('sha256').update(`${link.packageId}\n${link.transactionId}`).digest('hex');
  const claimPath = `coding-from-zero/download-claims/${claimId}.json`;
  try {
    const existing = await get(claimPath, { access: 'private' });
    if (existing && existing.statusCode === 200) {
      clearChallengeCookie(res);
      return res.status(410).send('Lyen sa a deja sèvi. Kontakte NicoLabs si ou bezwen asistans.');
    }
    await put(claimPath, JSON.stringify({ redeemedAt: new Date().toISOString() }), {
      access: 'private', contentType: 'application/json', addRandomSuffix: false,
    });
  } catch (error) {
    const message = String(error && error.message || '');
    if (/already exists|already present|pathname.*exist/i.test(message)) {
      clearChallengeCookie(res);
      return res.status(410).send('Lyen sa a deja sèvi. Kontakte NicoLabs si ou bezwen asistans.');
    }
    console.error('Private ebook download claim failed', { packageId: link.packageId, message });
    return res.status(503).send('Telechajman an pa disponib kounye a. Eseye ankò oswa kontakte NicoLabs.');
  }

  clearChallengeCookie(res);
  try {
    const blob = await get(link.asset.path, { access: 'private' });
    if (!blob || blob.statusCode !== 200) return res.status(404).send('Fichye a pa jwenn. Kontakte NicoLabs.');
    res.setHeader('Content-Type', link.asset.type);
    res.setHeader('Content-Disposition', `attachment; filename="${link.asset.filename}"`);
    await pipeline(Readable.fromWeb(blob.stream), res);
  } catch (error) {
    console.error('Private ebook download failed', { packageId: link.packageId, message: error.message });
    if (!res.headersSent) return res.status(500).send('Download lan pa t kòmanse. Kontakte NicoLabs pou asistans.');
    res.destroy(error);
  }
};

module.exports.config = { api: { bodyParser: false } };
