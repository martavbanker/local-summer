import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AMOUNT, SIGNATURE_VERSION, sign } from '../server/redsys.mjs';
import { PRODUCTION_CHECKOUT_READY, PRODUCTION_GATEWAY, productionConfig, productionPaymentFields, validateProductionRegistration, checkoutHash } from '../server/redsys-production.mjs';
import { productionStore } from '../server/production-store.mjs';
import { createProductionHandler } from '../api/redsys-production.js';
import { TERMS_VERSION } from '../shared/terms.mjs';
import { PRIVACY_VERSION } from '../shared/privacy.mjs';
const secret = Buffer.alloc(24, 42).toString('base64');
const env = { VERCEL_ENV: 'production', REDSYS_PROD_ENABLED: 'true', REDSYS_PROD_MERCHANT_CODE: '999999999', REDSYS_PROD_TERMINAL: '1', REDSYS_PROD_SECRET_KEY: secret, REDSYS_PROD_APP_ORIGIN: 'https://www.alocalsummer.com', DATABASE_URL: 'postgresql://test:test@ep-fake.eu-central-1.aws.neon.tech/neondb?sslmode=require' };
const config = productionConfig(env);
const token = 'ab'.repeat(32);
const form = { firstName: 'Sample', lastName: 'Family', email: 'family@example.net', phone: '+12025550142', country: 'US', adults: 2, children: 1, ages: [5], accommodation: 'independent', referredBy: '', comments: '', acceptedTerms: true, termsVersion: TERMS_VERSION, acknowledgedPrivacy: true, privacyVersion: PRIVACY_VERSION, token, amount: 1 };
function notice(order, overrides = {}) {
  const data = { Ds_Order: order, Ds_MerchantCode: config.merchant, Ds_Terminal: '001', Ds_Amount: AMOUNT, Ds_Currency: '978', Ds_TransactionType: '0', Ds_Response: '0000', ...overrides };
  const p = Buffer.from(JSON.stringify(data)).toString('base64url');
  return { Ds_SignatureVersion: SIGNATURE_VERSION, Ds_MerchantParameters: p, Ds_Signature: sign(p, order, secret) };
}
async function invoke(handler, action, body, origin = config.origin, method = 'POST') {
  const out = { code: 200, body: null };
  const res = { setHeader() {}, status(code) { out.code = code; return this; }, json(value) { out.body = value; }, send(value) { out.body = value; } };
  await handler({ method, headers: { origin }, query: { action }, body }, res);
  return out;
}
test('production config rejects preview, wrong origin/key/db and never uses test credentials', () => {
  assert.ok(config); assert.equal(PRODUCTION_CHECKOUT_READY, false);
  for (const change of [{ VERCEL_ENV: 'preview' }, { REDSYS_PROD_APP_ORIGIN: 'https://other.invalid' }, { REDSYS_PROD_APP_ORIGIN: 'https://alocalsummer.com' }, { REDSYS_PROD_SECRET_KEY: 'bad' }, { DATABASE_URL: '' }, { REDSYS_PROD_SECRET_KEY: undefined, REDSYS_SECRET_KEY: secret }]) assert.equal(productionConfig({...env, ...change}), null);
  assert.equal(productionConfig({...env, REDSYS_PROD_ENABLED: 'false'}).enabled, false);
  assert.throws(() => productionPaymentFields({...config, enabled: false}, '123456789012'));
});
test('production uses the fixed fee and correct signed callback; validates actual family form', () => {
  const fields = productionPaymentFields(config, '123456789012');
  const p = JSON.parse(Buffer.from(fields.Ds_MerchantParameters, 'base64'));
  assert.equal(p.DS_MERCHANT_MERCHANTURL, 'https://www.alocalsummer.com/api/redsys-production?action=notify');
  assert.equal(p.DS_MERCHANT_URLOK, 'https://www.alocalsummer.com/register?payment=return');
  assert.equal(p.DS_MERCHANT_URLKO, p.DS_MERCHANT_URLOK);
  assert.equal(p.DS_MERCHANT_AMOUNT, '200000'); assert.equal(p.DS_MERCHANT_CURRENCY, '978'); assert.equal(p.DS_MERCHANT_TRANSACTIONTYPE, '0');
  assert.equal(fields.Ds_Signature, sign(fields.Ds_MerchantParameters, '123456789012', secret));
  assert.equal(validateProductionRegistration(form).termsAcceptanceMode, 'production');
  assert.throws(() => validateProductionRegistration({...form, email: 'bad'}));
  assert.throws(() => validateProductionRegistration({...form, termsVersion: 'old'}));
  assert.throws(() => validateProductionRegistration({...form, acknowledgedPrivacy: false}));
  assert.notEqual(checkoutHash(token), token); assert.throws(() => checkoutHash('bad'));
});
test('launch lock blocks all starts independently of the flag; closed status and signed notice remain available', async () => {
  let accessed = 0;
  const handler = createProductionHandler(async () => { accessed++; return { get: async () => ({status: 'pending', order: '123456789012'}), apply: async () => true }; }, {getConfig: () => config, schedule: async () => {}});
  assert.deepEqual((await invoke(handler, 'availability', null, config.origin, 'GET')).body, {enabled: false});
  assert.equal((await invoke(handler, 'start', form)).code, 403); assert.equal(accessed, 0);
  assert.equal((await invoke(handler, 'status', {token})).body.status, 'pending');
  assert.equal((await invoke(handler, 'notify', notice('123456789012'))).code, 200);
  const paused = createProductionHandler(async () => ({ get: async () => ({status: 'approved', order: '123456789012'}), apply: async () => true }), {ready: true, getConfig: () => ({...config, enabled: false}), schedule: async () => {}});
  assert.equal((await invoke(paused, 'start', form)).code, 403);
  assert.equal((await invoke(paused, 'status', {token})).body.status, 'approved');
  assert.equal((await invoke(paused, 'notify', notice('123456789012'))).code, 200);
});
test('simulated enabled API: reserve before signing response, no second form on replay, verify callbacks and never reveal contact data', async () => {
  let stored; let state = 'pending'; let applied = 0; let forcedResult;
  const handler = createProductionHandler(async () => productionStore(async (sql, args) => {
    if (sql.includes('reserve_production_checkout')) {
      assert.equal(args[0], checkoutHash(token)); assert.equal(JSON.parse(args[2]).termsAcceptanceMode, 'production');
      assert.equal(JSON.parse(args[2]).amount, undefined); assert.equal(JSON.parse(args[2]).token, undefined);
      if (forcedResult) return [{result: forcedResult, order_reference: null}];
      if (stored) return [{result: 'existing', order_reference: stored}];
      stored = args[1]; return [{result: 'created', order_reference: stored}];
    }
    if (sql.includes('apply_production_notification')) { if (args[0] !== stored) return [{applied: false}]; applied++; if (state !== 'approved') state = args[1]; return [{applied: true}]; }
    if (sql.includes('c.request_hash')) return args[0] === checkoutHash(token) && stored ? [{order: stored, status: state, response: '0000', verifiedAt: null, email: form.email}] : [];
    return [{enabled: true}];
  }), {ready: true, getConfig: () => config, schedule: async () => {}});
  assert.equal((await invoke(handler, 'start', form, 'https://invalid.example')).code, 403);
  assert.equal((await invoke(handler, 'start', {...form, acceptedTerms: false})).code, 400);
  for (const result of ['full', 'closed', 'duplicate']) { forcedResult = result; assert.equal((await invoke(handler, 'start', form)).code, 409); }
  forcedResult = null;
  const start = await invoke(handler, 'start', form);
  assert.equal(start.code, 200); assert.equal(start.body.gateway, PRODUCTION_GATEWAY); assert.equal(start.body.order, stored);
  assert.equal((await invoke(handler, 'start', form)).body.fields, undefined);
  assert.equal((await invoke(handler, 'start', form)).body.existing, true);
  assert.deepEqual((await invoke(handler, 'status', {token})).body, {order: stored, status: 'pending'});
  assert.equal((await invoke(handler, 'status', {token: 'cd'.repeat(32)})).code, 404);
  assert.equal((await invoke(handler, 'notify', notice(stored, {Ds_Amount: '1'}))).code, 400);
  assert.equal((await invoke(handler, 'notify', {...notice(stored), Ds_Signature: 'AAAA'})).code, 400);
  assert.equal(applied, 0);
  assert.equal((await invoke(handler, 'notify', notice(stored))).code, 200);
  assert.equal((await invoke(handler, 'notify', notice(stored, {Ds_Response: '0190'}))).code, 200);
  assert.deepEqual((await invoke(handler, 'status', {token})).body, {order: stored, status: 'approved'});
});
