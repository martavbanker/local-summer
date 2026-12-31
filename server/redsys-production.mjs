import { createHash } from 'node:crypto';
import { AMOUNT, CURRENCY, SIGNATURE_VERSION, sign, verifyNotification, validateRegistration } from './redsys.mjs';

export const PRODUCTION_GATEWAY = 'https://sis.redsys.es/sis/realizarPago';
// Deliberate additional launch lock until production reconciliation, anti-abuse
// controls, and an isolated PostgreSQL integration test are completed.
export const PRODUCTION_CHECKOUT_READY = false;
export function productionConfig(env = process.env) {
  if (env.VERCEL_ENV !== 'production') return null;
  const { REDSYS_PROD_MERCHANT_CODE: merchant, REDSYS_PROD_TERMINAL: terminal, REDSYS_PROD_SECRET_KEY: secret,
    REDSYS_PROD_APP_ORIGIN: origin, DATABASE_URL: databaseUrl } = env;
  if (!/^\d{9}$/.test(merchant || '') || !/^\d{1,3}$/.test(terminal || '') || !/^[A-Za-z0-9+/]{32}$/.test(secret || '') ||
    origin !== 'https://www.alocalsummer.com') return null;
  try {
    const db = new URL(databaseUrl);
    if (!['postgres:', 'postgresql:'].includes(db.protocol) || !db.hostname.endsWith('.neon.tech') ||
        !db.username || !db.password || !['require', 'verify-full'].includes(db.searchParams.get('sslmode'))) return null;
  } catch { return null; }
  return { merchant, terminal, secret, origin, databaseUrl, enabled: env.REDSYS_PROD_ENABLED === 'true' };
}

export function productionPaymentFields(config, order) {
  if (!config.enabled || !/^\d{12}$/.test(order)) throw Error('Checkout disabled or invalid order');
  const returnUrl = `${config.origin}/register?payment=return`;
  const values = {
    DS_MERCHANT_AMOUNT: AMOUNT, DS_MERCHANT_ORDER: order,
    DS_MERCHANT_MERCHANTCODE: config.merchant, DS_MERCHANT_CURRENCY: CURRENCY,
    DS_MERCHANT_TRANSACTIONTYPE: '0', DS_MERCHANT_TERMINAL: config.terminal,
    DS_MERCHANT_MERCHANTURL: new URL('/api/redsys-production?action=notify', config.origin).href,
    DS_MERCHANT_URLOK: returnUrl, DS_MERCHANT_URLKO: returnUrl,
    DS_MERCHANT_PRODUCTDESCRIPTION: 'A Local Summer - Community Fee',
    DS_MERCHANT_CONSUMERLANGUAGE: '002',
  };
  const parameters = Buffer.from(JSON.stringify(values), 'utf8').toString('base64');
  return { Ds_SignatureVersion: SIGNATURE_VERSION, Ds_MerchantParameters: parameters,
    Ds_Signature: sign(parameters, order, config.secret) };
}
export function verifyProductionNotification(body, config) { return verifyNotification(body, config); }
export function validateProductionRegistration(body) { return validateRegistration(body, 'production'); }
export function checkoutHash(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid checkout reference');
  return createHash('sha256').update('als:production:checkout:v1:' + token, 'ascii').digest('hex');
}
