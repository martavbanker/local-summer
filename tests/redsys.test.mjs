import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TERMS_VERSION, TERMS_URL, TERMS_SHA256 } from '../shared/terms.mjs';
import { PRIVACY_VERSION, PRIVACY_URL, PRIVACY_SHA256 } from '../shared/privacy.mjs';
import { sign, paymentFields, testConfig, verifyNotification, validateTestRegistration, AMOUNT, SIGNATURE_VERSION } from '../server/redsys.mjs';

const secret = Buffer.alloc(24, 0x42).toString('base64');
const config = { merchant: '999999999', terminal: '1', secret, origin: 'https://example.vercel.app', accessCode: 'a-test-code-at-least-16', databaseUrl: 'postgresql://test:test@ep-fake.eu-central-1.aws.neon.tech/neondb?sslmode=require' };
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
  const env = { VERCEL_ENV: 'preview', REDSYS_TEST_ENABLED: 'true', REDSYS_MERCHANT_CODE: config.merchant, REDSYS_TERMINAL: config.terminal, REDSYS_SECRET_KEY: secret, REDSYS_APP_ORIGIN: config.origin, REDSYS_TEST_ACCESS_CODE: config.accessCode, DATABASE_URL: config.databaseUrl };
  assert.ok(testConfig(env));
  assert.equal(testConfig(env).databaseUrl, config.databaseUrl);
  assert.equal(testConfig({ ...env, DATABASE_URL: '' }), null);
  assert.equal(testConfig({ ...env, DATABASE_URL: 'postgresql://u:p@other.invalid/db?sslmode=require' }), null);
  assert.equal(testConfig({ ...env, DATABASE_URL: config.databaseUrl.replace('require', 'disable') }), null);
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
test('only test email, correct child ages, current terms and privacy acknowledgment; normalized test contact data', () => {
  const sample = { firstName: 'Test', lastName: 'Family', email: 'test@example.com', phone: '+1 202 555 0142', country: 'United States', adults: 2, children: 2, ages: [3, 5], accommodation: 'independent', referredBy: 'Example Family', comments: 'Test comment', acceptedTerms: true, termsVersion: TERMS_VERSION, acknowledgedPrivacy: true, privacyVersion: PRIVACY_VERSION };
  const record = validateTestRegistration(sample); assert.equal(record.email, sample.email); assert.equal(record.firstName, sample.firstName); assert.equal(record.phone, '+12025550142'); assert.ok(record.termsAcceptedAt);
  assert.equal(record.termsVersion, TERMS_VERSION); assert.equal(record.termsSha256, TERMS_SHA256); assert.equal(record.termsAcceptanceMode, 'test');
  assert.equal(record.privacyVersion, PRIVACY_VERSION); assert.equal(record.privacySha256, PRIVACY_SHA256); assert.equal(record.privacyAcknowledgmentMode, 'test'); assert.ok(record.privacyAcknowledgedAt);
  assert.throws(() => validateTestRegistration({ ...sample, email: 'real@domain.com' })); assert.throws(() => validateTestRegistration({ ...sample, ages: [3] })); assert.throws(() => validateTestRegistration({ ...sample, acceptedTerms: false }));
  assert.throws(() => validateTestRegistration({ ...sample, termsVersion: undefined }));
  assert.throws(() => validateTestRegistration({ ...sample, termsVersion: 'older-version' }));
  assert.throws(() => validateTestRegistration({ ...sample, acknowledgedPrivacy: false }));
  assert.throws(() => validateTestRegistration({ ...sample, acknowledgedPrivacy: undefined }));
  assert.throws(() => validateTestRegistration({ ...sample, privacyVersion: undefined }));
  assert.throws(() => validateTestRegistration({ ...sample, privacyVersion: 'older-version' }));
  for (const field of ['firstName', 'lastName', 'email', 'phone', 'country', 'accommodation', 'referredBy', 'comments']) assert.equal(Object.hasOwn(record, field), true);
  assert.throws(() => validateTestRegistration({ ...sample, phone: '5551234' }));
  assert.throws(() => validateTestRegistration({ ...sample, phone: '' }));
  assert.throws(() => validateTestRegistration({ ...sample, country: ' ' }));
  assert.throws(() => validateTestRegistration({ ...sample, accommodation: 'unknown' }));
  assert.throws(() => validateTestRegistration({ ...sample, referredBy: 'a'.repeat(161) }));
  assert.throws(() => validateTestRegistration({ ...sample, comments: 'a'.repeat(501) }));
  assert.doesNotThrow(() => validateTestRegistration({ ...sample, accommodation: '', referredBy: '', comments: '' }));
});

test('API sandbox checks origin, test password and verified callback before status changes', async () => {
  const { createHandler } = await import('../api/redsys.js');
  const { neonStore } = await import('../server/neon-store.mjs');
  const env = { VERCEL_ENV: 'preview', REDSYS_TEST_ENABLED: 'true', REDSYS_MERCHANT_CODE: config.merchant, REDSYS_TERMINAL: config.terminal, REDSYS_SECRET_KEY: secret, REDSYS_APP_ORIGIN: config.origin, REDSYS_TEST_ACCESS_CODE: config.accessCode, DATABASE_URL: config.databaseUrl };
  const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const records = new Map();
  let failStorage = false;
  Object.assign(process.env, env);
  let manualSyncs = 0;
  let scheduledSyncs = 0;
  let scheduledEmails = 0;
  let manualEmails = 0;
  const handler = createHandler(async cfg => {
    assert.equal(cfg.databaseUrl, config.databaseUrl);
    return neonStore(async (sql, args) => {
      if (failStorage) throw Error('mock database unavailable');
      const [orderId] = args;
      if (sql.startsWith('WITH family')) {
        assert.match(sql, /INSERT INTO als.registrations/);
        assert.match(sql, /INSERT INTO als.payment_attempts/);
        assert.match(sql, /NOT registration_open AND family_capacity IS NULL/);
        assert.equal(args.length, 20);
        assert.equal(args[18], AMOUNT);
        assert.equal(args[19], '978');
        assert.equal(sql.includes('Example Family'), false);
        if (records.has(orderId)) throw Object.assign(Error('collision'), { code: '23505', constraint: 'payment_attempts_pkey' });
        const [, firstName, lastName, email, phone, country, adults, children, ages, accommodation, referredBy, comments,
          termsVersion, termsSha256, termsAcceptedAt, privacyVersion, privacySha256, privacyAcknowledgedAt] = args;
        records.set(orderId, { firstName, lastName, email, phone, country, adults, children, ages, accommodation, referredBy,
          comments, termsVersion, termsSha256, termsAcceptedAt, privacyVersion, privacySha256, privacyAcknowledgedAt, status: 'pending' });
        return [{ redsys_order: orderId }];
      }
      const record = records.get(orderId);
      if (!record) return [];
      if (sql.startsWith('SELECT')) return [{ status: record.status, response: record.response, verifiedAt: record.verifiedAt }];
      assert.match(sql, /UPDATE als.payment_attempts/);
      const [, status, response] = args;
      if (record.status !== 'approved' && !(record.status === status && record.response === response)) {
        Object.assign(record, { status, response, verifiedAt: new Date().toISOString() });
      }
      return [{ redsys_order: orderId }];
    });
  }, async () => { manualSyncs++; return { count: 0 }; }, async () => { scheduledSyncs++; throw Error('mock sync outage'); }, async (_, options) => { manualEmails++; return { demo: options.demo }; }, async (_, orderId) => { assert.equal(records.get(orderId).status, 'approved'); scheduledEmails++; throw Error('mock email outage'); });
  async function invoke(action, body, origin = config.origin) {
    const output = { code: 200, body: undefined };
    const res = { setHeader() {}, status(code) { output.code = code; return this; }, json(value) { output.body = value; }, send(value) { output.body = value; } };
    await handler({ method: 'POST', headers: { origin }, query: { action }, body }, res);
    return output;
  }
  try {
    const registration = { firstName: 'Test', lastName: 'Family', email: 'test@example.com', phone: '+1 202 555 0142', country: 'United States', adults: 2, children: 1, ages: [5], accommodation: 'independent', referredBy: 'Example Family', comments: 'Test only', acceptedTerms: true, termsVersion: TERMS_VERSION, acknowledgedPrivacy: true, privacyVersion: PRIVACY_VERSION, accessCode: config.accessCode };
    assert.equal((await invoke('sync-sheet', { accessCode: config.accessCode }, 'https://other.invalid')).code, 403);
    assert.equal((await invoke('sync-sheet', { accessCode: 'wrong' })).code, 403);
    assert.equal(manualSyncs, 0);
    assert.deepEqual((await invoke('sync-sheet', { accessCode: config.accessCode })).body, { count: 0 });
    assert.equal(manualSyncs, 1);
    assert.equal((await invoke('send-demo-emails', { accessCode: 'wrong' })).code, 403);
    assert.equal((await invoke('sync-emails', { accessCode: config.accessCode }, 'https://other.invalid')).code, 403);
    assert.equal(manualEmails, 0);
    assert.deepEqual((await invoke('send-demo-emails', { accessCode: config.accessCode })).body, { demo: true });
    assert.equal(manualEmails, 1);
    assert.equal(records.size, 0);
    assert.equal((await invoke('start', registration, 'https://other.invalid')).code, 403);
    assert.equal((await invoke('start', { ...registration, accessCode: 'wrong' })).code, 403);
    assert.equal((await invoke('start', { ...registration, acceptedTerms: false })).code, 400);
    assert.equal((await invoke('start', { ...registration, termsVersion: 'older-version' })).code, 400);
    assert.equal((await invoke('start', { ...registration, acknowledgedPrivacy: false })).code, 400);
    assert.equal((await invoke('start', { ...registration, privacyVersion: 'older-version' })).code, 400);
    assert.equal((await invoke('start', { ...registration, phone: '' })).code, 400);
    assert.equal((await invoke('start', { ...registration, country: '' })).code, 400);
    assert.equal(records.size, 0);
    failStorage = true;
    assert.equal((await invoke('start', registration)).code, 503);
    assert.equal(records.size, 0);
    failStorage = false;
    const start = await invoke('start', registration); assert.equal(start.code, 200);
    const stored = [...records.values()][0];
    for (const field of ['firstName', 'lastName', 'email', 'country', 'accommodation', 'referredBy', 'comments']) assert.equal(stored[field], registration[field]);
    assert.equal(stored.phone, '+12025550142');
    assert.equal(stored.ages, '{5}');
    const params = JSON.parse(Buffer.from(start.body.fields.Ds_MerchantParameters, 'base64'));
    assert.equal(params.DS_MERCHANT_AMOUNT, AMOUNT);
    assert.equal(JSON.stringify(params).includes('Example Family'), false);
    assert.equal(stored.termsVersion, TERMS_VERSION); assert.equal(stored.termsSha256, TERMS_SHA256); assert.ok(stored.termsAcceptedAt);
    assert.equal(stored.privacyVersion, PRIVACY_VERSION); assert.equal(stored.privacySha256, PRIVACY_SHA256); assert.ok(stored.privacyAcknowledgedAt);
    const { order: orderId, token } = start.body;
    assert.equal((await invoke('status', { order: orderId, token })).body.status, 'pending');
    assert.equal((await invoke('notify', notification({ Ds_Order: orderId, Ds_Amount: '1' }))).code, 400);
    assert.equal((await invoke('status', { order: orderId, token })).body.status, 'pending');
    assert.equal((await invoke('notify', notification({ Ds_Order: orderId }))).code, 200);
    assert.equal((await invoke('notify', notification({ Ds_Order: orderId }))).code, 200);
    assert.equal(scheduledSyncs, 2);
    assert.equal(scheduledEmails, 2);
    assert.equal((await invoke('status', { order: orderId, token })).body.status, 'approved');
    assert.equal((await invoke('status', { order: orderId, token: '0'.repeat(64) })).code, 404);
    assert.equal((await invoke('notify', notification({ Ds_Order: orderId, Ds_Response: '0190' }))).code, 200);
    assert.equal((await invoke('status', { order: orderId, token })).body.status, 'approved');
    const declined = (await invoke('start', registration)).body;
    assert.equal((await invoke('notify', notification({ Ds_Order: declined.order, Ds_Response: '0180' }))).code, 200);
    assert.equal((await invoke('status', declined)).body.status, 'declined');
    const cancelled = (await invoke('start', registration)).body;
    assert.equal((await invoke('notify', notification({ Ds_Order: cancelled.order, Ds_Response: '9915' }))).code, 200);
    assert.equal((await invoke('status', cancelled)).body.status, 'cancelled');
    assert.equal(scheduledEmails, 2);
    assert.equal((await invoke('status', { order: declined.order, token: cancelled.token })).code, 404);
    assert.equal((await invoke('notify', notification())).code, 404);
    assert.deepEqual(Object.keys((await invoke('status', declined)).body).sort(), ['response', 'status', 'verifiedAt']);
  } finally {

    for (const [k,v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
