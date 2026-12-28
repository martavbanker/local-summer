import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TERMS_VERSION, TERMS_URL, TERMS_SHA256 } from '../shared/terms.mjs';
import { PRIVACY_VERSION, PRIVACY_URL, PRIVACY_SHA256 } from '../shared/privacy.mjs';
import { sign, paymentFields, testConfig, verifyNotification, validateTestRegistration, AMOUNT, SIGNATURE_VERSION } from '../server/redsys.mjs';

const secret = Buffer.alloc(24, 0x42).toString('base64');
const config = { merchant: '999999999', terminal: '1', secret, origin: 'https://example.vercel.app', accessCode: 'a-test-code-at-least-16', redisUrl: 'https://example.upstash.io', redisToken: 'test-token' };
const order = '123456789012';
function notification(overrides = {}) {
  const data = { Ds_Order: order, Ds_MerchantCode: config.merchant, Ds_Terminal: '001', Ds_Amount: AMOUNT, Ds_Currency: '978', Ds_TransactionType: '0', Ds_Response: '0000', ...overrides };
  const p = Buffer.from(JSON.stringify(data)).toString('base64url');
  return { Ds_SignatureVersion: SIGNATURE_VERSION, Ds_MerchantParameters: p, Ds_Signature: Buffer.from(sign(p, data.Ds_Order, secret), 'base64').toString('base64url') };
}

test('SHA256 matches independently derived OpenSSL 3DES key', () => {
  const padded = Buffer.alloc(16); padded.write(order);
  const derived = execFileSync('openssl', ['enc', '-des-ede3-cbc', '-K', Buffer.from(secret, 'base64').toString('hex'), '-iv', '0000000000000000', '-nopad'], { input: padded });
  assert.equal(sign('test-parameters', order, secret), createHmac('sha256', derived).update('test-parameters').digest('base64'));
});
test('payment request fixes EUR and 2000 amount, and points to callback', () => {
  const fields = paymentFields(config, order); const p = JSON.parse(Buffer.from(fields.Ds_MerchantParameters, 'base64'));
  assert.equal(p.DS_MERCHANT_AMOUNT, '200000'); assert.equal(p.DS_MERCHANT_CURRENCY, '978'); assert.equal(p.DS_MERCHANT_TRANSACTIONTYPE, '0');
  assert.equal(p.DS_MERCHANT_MERCHANTURL, 'https://example.vercel.app/api/redsys?action=notify');
  assert.equal(fields.Ds_Signature, sign(fields.Ds_MerchantParameters, order, secret));
});
test('signed approval and decline', () => {
  assert.equal(verifyNotification(notification(), config).status, 'approved');
  assert.equal(verifyNotification(notification({ Ds_Response: '0190' }), config).status, 'declined');
});
test('reject bad signatures, amount, terminal, merchant, currency and transaction type', () => {
  assert.throws(() => verifyNotification({ ...notification(), Ds_Signature: Buffer.alloc(32).toString('base64') }, config));
  for (const override of [{ Ds_Amount: '1' }, { Ds_Terminal: '2' }, { Ds_MerchantCode: '888888888' }, { Ds_Currency: '840' }, { Ds_TransactionType: '3' }]) assert.throws(() => verifyNotification(notification(override), config));
});
test('production and incomplete config are blocked', () => {
  const env = { VERCEL_ENV: 'preview', REDSYS_TEST_ENABLED: 'true', REDSYS_MERCHANT_CODE: config.merchant, REDSYS_TERMINAL: config.terminal, REDSYS_SECRET_KEY: secret, REDSYS_APP_ORIGIN: config.origin, REDSYS_TEST_ACCESS_CODE: config.accessCode, UPSTASH_REDIS_REST_URL: config.redisUrl, UPSTASH_REDIS_REST_TOKEN: config.redisToken };
  assert.ok(testConfig(env));
  const marketplace = { ...env, UPSTASH_REDIS_REST_URL: undefined, UPSTASH_REDIS_REST_TOKEN: undefined, KV_REST_API_URL: config.redisUrl, KV_REST_API_TOKEN: config.redisToken };
  assert.equal(testConfig(marketplace).redisUrl, config.redisUrl); assert.equal(testConfig(marketplace).redisToken, config.redisToken);
  assert.equal(testConfig({ ...env, VERCEL_ENV: 'production' }), null); assert.equal(testConfig({ ...env, REDSYS_SECRET_KEY: '' }), null);
});
test('published terms PDF matches the version and recorded checksum', () => {
  const pdf = readFileSync(new URL(`../public${TERMS_URL}`, import.meta.url));
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.equal(createHash('sha256').update(pdf).digest('hex'), TERMS_SHA256);
});
test('privacy policy PDF matches the version and recorded checksum', () => {
  const pdf = readFileSync(new URL(`../public${PRIVACY_URL}`, import.meta.url));
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.equal(createHash('sha256').update(pdf).digest('hex'), PRIVACY_SHA256);
});
test('only test email, correct child ages, current terms and privacy acknowledgment; no contact data persisted', () => {
  const sample = { firstName: 'Test', lastName: 'Family', email: 'test@example.com', phone: '+1 202 555 0142', country: 'United States', adults: 2, children: 2, ages: [3, 5], accommodation: 'independent', referredBy: 'Example Family', comments: 'Test comment', acceptedTerms: true, termsVersion: TERMS_VERSION, acknowledgedPrivacy: true, privacyVersion: PRIVACY_VERSION };
  const record = validateTestRegistration(sample); assert.equal(record.email, undefined); assert.equal(record.firstName, undefined); assert.ok(record.termsAcceptedAt);
  assert.equal(record.termsVersion, TERMS_VERSION); assert.equal(record.termsSha256, TERMS_SHA256); assert.equal(record.termsAcceptanceMode, 'test');
  assert.equal(record.privacyVersion, PRIVACY_VERSION); assert.equal(record.privacySha256, PRIVACY_SHA256); assert.equal(record.privacyAcknowledgmentMode, 'test'); assert.ok(record.privacyAcknowledgedAt);
  assert.throws(() => validateTestRegistration({ ...sample, email: 'real@domain.com' })); assert.throws(() => validateTestRegistration({ ...sample, ages: [3] })); assert.throws(() => validateTestRegistration({ ...sample, acceptedTerms: false }));
  assert.throws(() => validateTestRegistration({ ...sample, termsVersion: undefined }));
  assert.throws(() => validateTestRegistration({ ...sample, termsVersion: 'older-version' }));
  assert.throws(() => validateTestRegistration({ ...sample, acknowledgedPrivacy: false }));
  assert.throws(() => validateTestRegistration({ ...sample, acknowledgedPrivacy: undefined }));
  assert.throws(() => validateTestRegistration({ ...sample, privacyVersion: undefined }));
  assert.throws(() => validateTestRegistration({ ...sample, privacyVersion: 'older-version' }));
  for (const field of ['firstName', 'lastName', 'email', 'phone', 'country', 'accommodation', 'referredBy', 'comments']) assert.equal(Object.hasOwn(record, field), false);
  assert.throws(() => validateTestRegistration({ ...sample, phone: '5551234' }));
  assert.throws(() => validateTestRegistration({ ...sample, phone: '' }));
  assert.throws(() => validateTestRegistration({ ...sample, country: ' ' }));
  assert.throws(() => validateTestRegistration({ ...sample, accommodation: 'unknown' }));
  assert.throws(() => validateTestRegistration({ ...sample, referredBy: 'a'.repeat(161) }));
  assert.throws(() => validateTestRegistration({ ...sample, comments: 'a'.repeat(501) }));
  assert.doesNotThrow(() => validateTestRegistration({ ...sample, accommodation: '', referredBy: '', comments: '' }));
});

test('API sandbox checks origin, test password and verified callback before status changes', async () => {
  const { default: handler } = await import('../api/redsys.js');
  const env = { VERCEL_ENV: 'preview', REDSYS_TEST_ENABLED: 'true', REDSYS_MERCHANT_CODE: config.merchant, REDSYS_TERMINAL: config.terminal, REDSYS_SECRET_KEY: secret, REDSYS_APP_ORIGIN: config.origin, REDSYS_TEST_ACCESS_CODE: config.accessCode, UPSTASH_REDIS_REST_URL: config.redisUrl, UPSTASH_REDIS_REST_TOKEN: config.redisToken };
  const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const oldFetch = globalThis.fetch;
  const records = new Map();
  Object.assign(process.env, env);
  globalThis.fetch = async (url, options) => {
    assert.equal(url, config.redisUrl);
    const [operation, ...args] = JSON.parse(options.body); let result;
    if (operation === 'SET') { if (records.has(args[0])) result = null; else { records.set(args[0], args[1]); result = 'OK'; } }
    else if (operation === 'GET') result = records.get(args[0]) || null;
    else if (operation === 'EVAL') {
      const [, , key, status, response, verifiedAt] = args;
      if (!records.has(key)) result = 0;
      else { const record = JSON.parse(records.get(key)); if (record.status !== 'approved') records.set(key, JSON.stringify({ ...record, status, response, verifiedAt })); result = 1; }
    } else throw Error('Unexpected mocked command');
    return Response.json({ result });
  };
  async function invoke(action, body, origin = config.origin) {
    const output = { code: 200, body: undefined };
    const res = { setHeader() {}, status(code) { output.code = code; return this; }, json(value) { output.body = value; }, send(value) { output.body = value; } };
    await handler({ method: 'POST', headers: { origin }, query: { action }, body }, res);
    return output;
  }
  try {
    const registration = { firstName: 'Test', lastName: 'Family', email: 'test@example.com', phone: '+1 202 555 0142', country: 'United States', adults: 2, children: 1, ages: [5], accommodation: 'independent', referredBy: 'Example Family', comments: 'Test only', acceptedTerms: true, termsVersion: TERMS_VERSION, acknowledgedPrivacy: true, privacyVersion: PRIVACY_VERSION, accessCode: config.accessCode };
    assert.equal((await invoke('start', registration, 'https://other.invalid')).code, 403);
    assert.equal((await invoke('start', { ...registration, accessCode: 'wrong' })).code, 403);
    assert.equal((await invoke('start', { ...registration, acceptedTerms: false })).code, 400);
    assert.equal((await invoke('start', { ...registration, termsVersion: 'older-version' })).code, 400);
    assert.equal((await invoke('start', { ...registration, acknowledgedPrivacy: false })).code, 400);
    assert.equal((await invoke('start', { ...registration, privacyVersion: 'older-version' })).code, 400);
    assert.equal((await invoke('start', { ...registration, phone: '' })).code, 400);
    assert.equal((await invoke('start', { ...registration, country: '' })).code, 400);
    assert.equal(records.size, 0);
    const start = await invoke('start', registration); assert.equal(start.code, 200);
    const stored = JSON.parse([...records.values()][0]);
    for (const field of ['firstName', 'lastName', 'email', 'phone', 'country', 'accommodation', 'referredBy', 'comments']) assert.equal(Object.hasOwn(stored, field), false);
    const params = JSON.parse(Buffer.from(start.body.fields.Ds_MerchantParameters, 'base64'));
    assert.equal(params.DS_MERCHANT_AMOUNT, AMOUNT);
    assert.equal(JSON.stringify(params).includes('Example Family'), false);
    assert.equal(stored.termsVersion, TERMS_VERSION); assert.equal(stored.termsSha256, TERMS_SHA256); assert.ok(stored.termsAcceptedAt); assert.equal(stored.termsAcceptanceMode, 'test');
    assert.equal(stored.privacyVersion, PRIVACY_VERSION); assert.equal(stored.privacySha256, PRIVACY_SHA256); assert.ok(stored.privacyAcknowledgedAt); assert.equal(stored.privacyAcknowledgmentMode, 'test');
    const { order: orderId, token } = start.body;
    assert.equal((await invoke('status', { order: orderId, token })).body.status, 'pending');
    assert.equal((await invoke('notify', notification({ Ds_Order: orderId, Ds_Amount: '1' }))).code, 400);
    assert.equal((await invoke('status', { order: orderId, token })).body.status, 'pending');
    assert.equal((await invoke('notify', notification({ Ds_Order: orderId }))).code, 200);
    assert.equal((await invoke('notify', notification({ Ds_Order: orderId }))).code, 200);
    assert.equal((await invoke('status', { order: orderId, token })).body.status, 'approved');
    assert.equal((await invoke('status', { order: orderId, token: '0'.repeat(64) })).code, 404);
    assert.equal((await invoke('notify', notification({ Ds_Order: orderId, Ds_Response: '0190' }))).code, 200);
    assert.equal((await invoke('status', { order: orderId, token })).body.status, 'approved');
  } finally {
    globalThis.fetch = oldFetch;
    for (const [k,v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
