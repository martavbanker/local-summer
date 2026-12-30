import { createCipheriv, createHmac, timingSafeEqual, randomInt } from 'node:crypto';
import { TERMS_VERSION, TERMS_SHA256 } from '../shared/terms.mjs';
import { PRIVACY_VERSION, PRIVACY_SHA256 } from '../shared/privacy.mjs';
import { ACCOMMODATION_PREFERENCES } from '../shared/registration.mjs';

export const TEST_GATEWAY = 'https://sis-t.redsys.es:25443/sis/realizarPago';
export const SIGNATURE_VERSION = 'HMAC_SHA256_V1';
export const AMOUNT = '200000';
export const CURRENCY = '978';
export const RECORD_TTL = 7 * 86400;

export function testConfig(env = process.env) {
  // Deliberately fail closed: no production checkout or signature algorithm here.
  if (env.REDSYS_TEST_ENABLED !== 'true' || env.VERCEL_ENV !== 'preview') return null;
  const { REDSYS_MERCHANT_CODE: merchant, REDSYS_TERMINAL: terminal, REDSYS_SECRET_KEY: secret,
    REDSYS_APP_ORIGIN: origin, REDSYS_TEST_ACCESS_CODE: accessCode } = env;
  const databaseUrl = env.DATABASE_URL;
  if (!/^\d{9}$/.test(merchant || '') || !/^\d{1,3}$/.test(terminal || '') || !secret ||
    Buffer.from(secret, 'base64').length !== 24 || !accessCode || accessCode.length < 16) return null;
  try {
    const app = new URL(origin); const db = new URL(databaseUrl);
    if (app.protocol !== 'https:' || app.origin !== origin || app.username || app.password ||
      !['postgres:', 'postgresql:'].includes(db.protocol) || !db.hostname.endsWith('.neon.tech') ||
      !db.username || !db.password || !['require', 'verify-full'].includes(db.searchParams.get('sslmode'))) return null;
  } catch { return null; }
  return { merchant, terminal, secret, origin, accessCode, databaseUrl };
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function sign(parameters, order, secret) {
  if (!/^\d{4}[A-Za-z0-9]{0,8}$/.test(order)) throw new Error('Invalid order');
  const key = Buffer.from(secret, 'base64');
  if (key.length !== 24) throw new Error('Invalid signing key');
  const input = Buffer.from(order, 'ascii');
  const padded = Buffer.alloc(Math.ceil(input.length / 8) * 8);
  input.copy(padded);
  const cipher = createCipheriv('des-ede3-cbc', key, Buffer.alloc(8));
  cipher.setAutoPadding(false);
  const diversified = Buffer.concat([cipher.update(padded), cipher.final()]);
  return createHmac('sha256', diversified).update(parameters, 'ascii').digest('base64');
}

export function newOrder() {
  return String(randomInt(100000000000, 1000000000000));
}
// Test-only, order-bound capability. Rotating the private access code invalidates
// old browser status tokens. Never expose the code or this HMAC key to the client.
export function testStatusToken(config, order) {
  return createHmac('sha256', config.accessCode).update('als:neon:test:status:v1:' + order).digest('hex');
}

export function paymentFields(config, order) {
  const notify = new URL('/api/redsys?action=notify', config.origin);
  const returnUrl = `${config.origin}/register?payment=return`;
  const values = {
    DS_MERCHANT_AMOUNT: AMOUNT, DS_MERCHANT_ORDER: order,
    DS_MERCHANT_MERCHANTCODE: config.merchant, DS_MERCHANT_CURRENCY: CURRENCY,
    DS_MERCHANT_TRANSACTIONTYPE: '0', DS_MERCHANT_TERMINAL: config.terminal,
    DS_MERCHANT_MERCHANTURL: notify.href, DS_MERCHANT_URLOK: returnUrl,
    DS_MERCHANT_URLKO: returnUrl, DS_MERCHANT_PRODUCTDESCRIPTION: 'A Local Summer - Community Fee (TEST)',
    DS_MERCHANT_CONSUMERLANGUAGE: '002',
  };
  const parameters = Buffer.from(JSON.stringify(values), 'utf8').toString('base64');
  return { Ds_SignatureVersion: SIGNATURE_VERSION, Ds_MerchantParameters: parameters,
    Ds_Signature: sign(parameters, order, config.secret) };
}

export function verifyNotification(body, config, expectedAmount = AMOUNT) {
  if (body?.Ds_SignatureVersion !== SIGNATURE_VERSION || typeof body.Ds_MerchantParameters !== 'string' ||
    typeof body.Ds_Signature !== 'string' || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(body.Ds_MerchantParameters) ||
    !/^[A-Za-z0-9+/_-]+={0,2}$/.test(body.Ds_Signature) || body.Ds_MerchantParameters.length > 20000) throw new Error('Invalid notification');
  const data = JSON.parse(Buffer.from(body.Ds_MerchantParameters, 'base64').toString('utf8'));
  const order = data.Ds_Order;
  if (typeof order !== 'string' || !/^\d{12}$/.test(order)) throw new Error('Invalid order');
  const expected = Buffer.from(sign(body.Ds_MerchantParameters, order, config.secret), 'base64');
  const received = Buffer.from(body.Ds_Signature, 'base64');
  if (received.length !== expected.length || !timingSafeEqual(expected, received)) throw new Error('Invalid signature');
  if (String(data.Ds_MerchantCode) !== config.merchant || !/^\d{1,3}$/.test(String(data.Ds_Terminal)) ||
    Number(data.Ds_Terminal) !== Number(config.terminal) || String(data.Ds_Amount) !== expectedAmount ||
    String(data.Ds_Currency) !== CURRENCY || String(data.Ds_TransactionType) !== '0' ||
    !/^\d{4}$/.test(String(data.Ds_Response))) throw new Error('Unexpected transaction parameters');
  const response = String(data.Ds_Response);
  return { order, response, status: Number(response) <= 99 ? 'approved' : response === '9915' ? 'cancelled' : 'declined' };
}

export function validateRegistration(body, mode) {
  if (mode !== 'test' && mode !== 'production') throw new Error('Invalid registration mode');
  const test = mode === 'test';
  const clean = (s) => typeof s === 'string' ? s.trim() : '';
  const firstName = clean(body?.firstName), lastName = clean(body?.lastName), email = clean(body?.email);
  const phone = clean(body?.phone), country = clean(body?.country);
  const accommodation = body?.accommodation ?? '', referredBy = body?.referredBy ?? '', comments = body?.comments ?? '';
  const adults = body?.adults, children = body?.children, ages = body?.ages;
  if (!firstName || firstName.length > 80 || !lastName || lastName.length > 80 || !(test ? /^[^\s@]+@example\.com$/i : /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/).test(email) || email.length > 120 ||
    !Number.isInteger(adults) || adults < 1 || adults > 10 || !Number.isInteger(children) || children < 0 || children > 10 ||
    !Array.isArray(ages) || ages.length !== children || ages.some(a => !Number.isInteger(a) || a < 0 || a > 17) ||
    body.acceptedTerms !== true) throw new Error(test ? 'Invalid test registration. Use fictitious details and an @example.com address.' : 'Please review your family details and accept the Terms & Conditions.');
  if (!/^\+[1-9][\d\s()-]*$/.test(phone) || phone.length > 30 || !/^\+[1-9]\d{6,14}$/.test(phone.replace(/[\s()-]/g, '')) || !country || country.length > 80) throw new Error('Please enter a phone number with country code and your country of residence' + (test ? ' (test details only).' : '.'));
  if (!ACCOMMODATION_PREFERENCES.some(option => option.value === accommodation) || typeof referredBy !== 'string' || referredBy.length > 160 || typeof comments !== 'string' || comments.length > 500) throw new Error('Please review the optional registration details.');
  if (body.termsVersion !== TERMS_VERSION) throw new Error('Terms & Conditions have changed. Refresh the page and review them before continuing.');
  if (body.acknowledgedPrivacy !== true) throw new Error('Please read and acknowledge the Privacy Policy before continuing.');
  if (body.privacyVersion !== PRIVACY_VERSION) throw new Error('The Privacy Policy has changed. Refresh the page and review it before continuing.');
  // The selected server-side mode determines the acknowledgment context.
  const acknowledgedAt = new Date().toISOString();
  return { firstName, lastName, email, phone: phone.replace(/[\s()-]/g, ''), country, accommodation, referredBy, comments, adults, children, ages, termsVersion: TERMS_VERSION, termsSha256: TERMS_SHA256, termsAcceptedAt: acknowledgedAt, termsAcceptanceMode: mode, privacyVersion: PRIVACY_VERSION, privacySha256: PRIVACY_SHA256, privacyAcknowledgedAt: acknowledgedAt, privacyAcknowledgmentMode: mode };
}

export function validateTestRegistration(body) { return validateRegistration(body, 'test'); }
