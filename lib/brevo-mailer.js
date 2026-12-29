async function sendTransactionalEmail({ sender, to, subject, textContent, htmlContent, tags, headers }) {
  const apiKey = String(process.env.BREVO_API_KEY || '').trim();
  if (!apiKey) throw new Error('BREVO_API_KEY is not configured.');
  if (!sender || !sender.email) throw new Error('EMAIL_FROM must be a verified Brevo sender address.');

  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: sender.email, ...(sender.name ? { name: sender.name } : {}) },
      to: [{ email: to }],
      subject,
      textContent,
      htmlContent,
      ...(tags?.length ? { tags } : {}),
      ...(headers ? { headers } : {}),
    }),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Brevo rejected email (${response.status}): ${result.message || result.code || 'unknown error'}`);
  }
  return result;
}

module.exports = { sendTransactionalEmail };
