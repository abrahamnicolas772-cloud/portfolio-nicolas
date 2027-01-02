const crypto = require('node:crypto');
const { get, put } = require('@vercel/blob');

const CAMPAIGN_ID = 'cfz-pdf-10-25';
const TEST_CAMPAIGN_ID = 'cfz-pdf-test-2-one-time';
// Only SHA-256 digests are stored in source control. The matching bearer codes
// are distributed in the 25 private campaign URLs.
const PROMO_TOKEN_HASHES = new Set([
  "4d035d2b348d9cf5eed430e5d0fbd1f8fbf5e3857e684d4ca7d14b13cbc9e9ec",
  "a6495fee9f71066a59e7425aa22de2c88d8f9e13d90d14369e0a3c03f86eebdf",
  "5fa4465a27c454da34bbd6fbac56cef5c765c329727c545c4f773a031fc59556",
  "03f5aa0c7a30a22b7ce2bb24c8ff0a65c887fc42881c8f480f47feececdb09fe",
  "ed0385911ad0f0bfc6cd0c3606d54bc1769b4efc05581f7ca73d3224f3e9cf03",
  "4358f4cf2c120b3afc6a850a6a1c93b69aa5f2227fb455dc666c8e78d9f24695",
  "910bf4801b3b9d9a7987bd04eab44aec6cb5b0b268a9c56c1f08746a4bfefeb0",
  "b966679fc0c34851a1cfe7d5f815d57ffd43faec970fe0424f5a0fd79898983d",
  "cd2261d6aa6442eb570d3f4f2c2a894c0b6e86d83bb07472e56bbd2c1d1806a4",
  "308d41083c5850888c43bf19ac242f202a6d35697cbc80ef825c3d84b67e208a",
  "faafd0a78134840dbf0c7400e737f08c6811b85677e927bc1b8128fddd5c7fa3",
  "54031c585646a7b82506ac22f7d024cc31871b36759d372aa441df39da17a74a",
  "07b35db72dcfbda4b5f9e1736579bd2ae766da294cfd632250eb6eccddc27a2f",
  "0bd565698100346302784cff744c7e552ee54fa6e0cc11b9966d703c5c98c40b",
  "f652ef485395744a374a260ec7bd2c79acc149c2007b6124630725a3dae0585e",
  "2fc67e3a798c41470c0ec07fe329bb09f2b6547338bb229f04a0f4a4b305e892",
  "f235d28ad028fe44007722094677c76303cec17eb7a9150f067ae23a46744bf5",
  "be50a6dc57c7a6631749ff89b8c950fd53f4fb9c73f3beb86db2b6517f692df7",
  "5c997ea170840a23be306f352795c39f8b03fadd8223a0f370ed5b0357d0f416",
  "55be6cb1390fe6a63ac755637f6c0749f8c324a8ebbdbcae871df72448b17e12",
  "937317c3c5b2122ab969c27e48757c1405182f4aaec6c0d13c572081d27ab146",
  "f9d6f4381514f36bd0755fcb4e74f868c320b74cf2808420540de04d164c4554",
  "f3b6fe6e2da632576322380c7224d72d8ba7363d553f3a2f3835731bbb7e180c",
  "0ba2fbaa9892008a2f1c3099554ff1a2636a8af06bc7c9d4afa2579156d1beae",
  "82ee776077b64a566c864a89c97b78b36f3235745868293f4aff7ba7ff39e2a4",
]);
const TEST_PROMO_TOKEN_HASHES = new Set([
  '8aff777443b4c715d5e99c975ad40117378166b7cca2949c99b3174658021861',
]);

function campaignForHash(hash) {
  if (PROMO_TOKEN_HASHES.has(hash)) return CAMPAIGN_ID;
  if (TEST_PROMO_TOKEN_HASHES.has(hash)) return TEST_CAMPAIGN_ID;
  return null;
}

function promoAmountForHash(hash) {
  if (PROMO_TOKEN_HASHES.has(hash)) return 10;
  if (TEST_PROMO_TOKEN_HASHES.has(hash)) return 2;
  return null;
}

function tokenHash(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,50}$/.test(token)) return null;
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  return campaignForHash(hash) ? hash : null;
}

function isPromoMetadata(metadata) {
  const hash = metadata?.promo_token_hash;
  return metadata?.promo_campaign === campaignForHash(hash) &&
    typeof metadata?.promo_token_hash === 'string' &&
    Boolean(campaignForHash(hash));
}

function isPromoPayment(payment, packageId) {
  if (packageId !== 'pdf' || !isPromoMetadata(payment?.metadata)) return false;
  const amount = Number(payment.amount);
  if (!Number.isFinite(amount)) return false;
  const expectedUsd = promoAmountForHash(payment.metadata.promo_token_hash);
  if (!expectedUsd) return false;
  if (payment.currency === 'USD') return amount === expectedUsd;
  if (payment.currency !== 'HTG') return false;
  const conversion = payment.metadata?.tranzak_conversion;
  return conversion?.original_currency === 'USD' &&
    Number(conversion.original_amount) === expectedUsd &&
    conversion.charged_currency === 'HTG' &&
    Number(conversion.charged_amount) === amount;
}

function claimPath(hash) {
  return `coding-from-zero/promotions/${campaignForHash(hash)}/${hash}.json`;
}

async function readClaim(hash) {
  const blob = await get(claimPath(hash), { access: 'private' });
  if (!blob || blob.statusCode !== 200) return null;
  return { record: JSON.parse(await new Response(blob.stream).text()), etag: blob.etag };
}

async function getPromoLinkStatus(token) {
  const hash = tokenHash(token);
  if (!hash) return { valid: false, available: false };
  const claim = await readClaim(hash);
  if (!claim) return { valid: true, available: true, state: 'available' };
  const paymentUrl = claim.record.status === 'pending' ? String(claim.record.paymentUrl || '') : '';
  let resumeUrl = '';
  try {
    const parsed = new URL(paymentUrl);
    if (parsed.protocol === 'https:') resumeUrl = parsed.toString();
  } catch { /* A pending claim without a valid payment URL cannot be resumed here. */ }
  return { valid: true, available: false, state: resumeUrl ? 'pending' : 'used', ...(resumeUrl ? { paymentUrl: resumeUrl } : {}) };
}

function emailDigest(email) {
  return crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
}

async function reservePromoCode({ hash, email, reference }) {
  const pathname = claimPath(hash);
  const record = {
    campaignId: campaignForHash(hash),
    emailHash: emailDigest(email),
    reference,
    status: 'creating',
    createdAt: new Date().toISOString(),
  };
  try {
    const created = await put(pathname, JSON.stringify(record), {
      access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false,
    });
    return { created: true, record, etag: created.etag };
  } catch (error) {
    let existing;
    try { existing = await readClaim(hash); } catch { throw error; }
    if (!existing) throw error;
    if (existing.record.emailHash !== emailDigest(email)) return { error: 'Lyen sa a deja rezève pou yon lòt achtè.' };
    return { error: 'Lyen pwomosyon sa a deja sèvi yon fwa. Chak lyen ka kòmanse yon sèl checkout.' };
  }
}

async function savePromoCheckout({ hash, reservation, paymentUrl }) {
  const next = { ...reservation.record, status: 'pending', paymentUrl };
  try {
    const saved = await put(claimPath(hash), JSON.stringify(next), {
      access: 'private', contentType: 'application/json', addRandomSuffix: false,
      allowOverwrite: true, ifMatch: reservation.etag,
    });
    return { ...next, etag: saved.etag };
  } catch (error) {
    if (error?.name !== 'BlobPreconditionFailedError') throw error;
    const current = await readClaim(hash);
    if (current?.record.reference === reservation.record.reference && current.record.paymentUrl === paymentUrl) return current.record;
    throw error;
  }
}

async function markPromoPaid({ hash, email, reference, transactionId }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await readClaim(hash);
    if (!current || current.record.reference !== reference || current.record.emailHash !== emailDigest(email)) return false;
    if (current.record.status === 'paid') return current.record.transactionId === transactionId;
    if (current.record.status !== 'pending') return false;
    const next = { ...current.record, status: 'paid', transactionId, paidAt: new Date().toISOString() };
    try {
      await put(claimPath(hash), JSON.stringify(next), {
        access: 'private', contentType: 'application/json', addRandomSuffix: false,
        allowOverwrite: true, ifMatch: current.etag,
      });
      return true;
    } catch (error) {
      if (error?.name !== 'BlobPreconditionFailedError') throw error;
    }
  }
  const latest = await readClaim(hash);
  return Boolean(latest?.record.status === 'paid' && latest.record.transactionId === transactionId);
}

module.exports = { CAMPAIGN_ID, campaignForHash, getPromoLinkStatus, isPromoMetadata, isPromoPayment, markPromoPaid, promoAmountForHash, reservePromoCode, savePromoCheckout, tokenHash };
