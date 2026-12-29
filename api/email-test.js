const crypto = require('node:crypto');
const nodemailer = require('nodemailer');

const RECIPIENT = 'nicholson2022@icloud.com';

module.exports = async function emailTest(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  const expected = String(process.env.EMAIL_TEST_TOKEN_TEMP2 || '');
  const provided = String(req.query?.token || '');
  if (!expected || provided.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) {
    return res.status(404).json({ error: 'Not found.' });
  }

  const senderValue = String(process.env.EMAIL_FROM || '').trim();
  const match = /^(?:(.+?)\s*<([^<>]+)>|([^<>\s]+@[^<>\s]+))$/.exec(senderValue);
  const email = match && (match[2] || match[3]).trim();
  const name = match?.[1]?.trim();
  if (!email || !process.env.GMAIL_APP_PASSWORD) return res.status(503).json({ error: 'Email delivery is not configured.' });

  try {
    const transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: email, pass: String(process.env.GMAIL_APP_PASSWORD).replace(/\s/g, '') },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    });
    const info = await transporter.sendMail({
      from: name ? { name, address: email } : email,
      to: RECIPIENT,
      subject: 'NicoLabs · Test livrezon Coding from Zero',
      text: 'Sa se yon imel tès pou verifye livrezon imel NicoLabs. Pa gen peman ki fèt.',
      html: '<!doctype html><html lang="ht"><body style="margin:0;background:#08111f;padding:32px 14px;font-family:Arial,Helvetica,sans-serif;color:#edf4ff"><table role="presentation" style="max-width:560px;width:100%;margin:auto;background:#101b2b;border:1px solid #22354b;border-radius:18px;overflow:hidden"><tr><td style="height:4px;background:linear-gradient(90deg,#00f5a0,#4ad9ff)"></td></tr><tr><td style="padding:30px"><div style="font-size:12px;letter-spacing:2px;color:#00f5a0;font-weight:bold">NICOLABS · EMAIL DELIVERY CHECK</div><h1 style="font-size:26px;margin:18px 0 12px;color:#fff">Test livrezon imel la pase</h1><p style="font-size:16px;line-height:1.65;color:#c8d3e2">Sa se yon mesaj tès pou verifye sistèm imel <strong>Coding from Zero</strong>. Pa gen peman ki fèt, epi pa gen lyen acha nan mesaj sa a.</p><div style="margin-top:24px;padding:16px;border:1px solid #263a4f;border-radius:12px;background:#0b1421;color:#91a7bd;font-size:13px">NicoLabs Publishing · Coding from Zero</div></td></tr></table></body></html>',
    });
    console.info('One-time owner email test accepted by Gmail SMTP', { messageId: info.messageId });
    return res.status(200).json({ sent: true, recipient: RECIPIENT });
  } catch (error) {
    console.error('One-time owner email test failed', { code: error?.code || 'SMTP_ERROR' });
    return res.status(502).json({ sent: false, error: 'SMTP delivery failed.' });
  }
};
