import { createHash, randomInt } from 'node:crypto';
import { productionConfig, PRODUCTION_CHECKOUT_READY } from './redsys-production.mjs';
import { CURRENCY, SIGNATURE_VERSION, sign, verifyNotification } from './redsys.mjs';
export const TRIAL_AMOUNT = '100';
export const trialOrderValid = order => typeof order === 'string' && /^0001\d{8}$/.test(order);
export function trialConfig(env = process.env) {
  const config = productionConfig(env);
  if (!config) return null;
  const accessCode = env.REDSYS_TRIAL_ACCESS_CODE;
  return {...config, accessCode, trialEnabled: !PRODUCTION_CHECKOUT_READY && !config.enabled && env.REDSYS_TRIAL_ENABLED === 'true' && /^[a-f0-9]{64}$/.test(accessCode || '')};
}
export function trialHash(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid reference');
  return createHash('sha256').update('als:live-trial:v1:' + token).digest('hex');
}
export function newTrialOrder() { return '0001' + String(randomInt(100000000)).padStart(8, '0'); }
export function trialFields(config, order) {
  if (!config.trialEnabled || !trialOrderValid(order)) throw Error('Trial disabled');
  const returnUrl = config.origin + '/register?trial=1';
  const values = { DS_MERCHANT_AMOUNT: TRIAL_AMOUNT, DS_MERCHANT_ORDER: order, DS_MERCHANT_MERCHANTCODE: config.merchant,
    DS_MERCHANT_CURRENCY: CURRENCY, DS_MERCHANT_TRANSACTIONTYPE: '0', DS_MERCHANT_TERMINAL: config.terminal,
    DS_MERCHANT_MERCHANTURL: config.origin + '/api/redsys-trial?action=notify', DS_MERCHANT_URLOK: returnUrl,
    DS_MERCHANT_URLKO: returnUrl, DS_MERCHANT_PRODUCTDESCRIPTION: 'A Local Summer - private EUR 1 live trial', DS_MERCHANT_CONSUMERLANGUAGE: '002' };
  const parameters = Buffer.from(JSON.stringify(values)).toString('base64');
  return { Ds_SignatureVersion: SIGNATURE_VERSION, Ds_MerchantParameters: parameters, Ds_Signature: sign(parameters, order, config.secret) };
}
export function verifyTrialNotice(body, config) {
  const notice = verifyNotification(body, config, TRIAL_AMOUNT);
  if (!trialOrderValid(notice.order)) throw Error('Not a trial order');
  return notice;
}
export function trialStore(query) {
  return {
    async reserve(token, order) {
      // Unique singleton enforces at most one checkout even across browsers.
      const rows = await query(`INSERT INTO als.production_trial (request_hash, redsys_order)
        SELECT $1, $2 FROM als.program_settings s WHERE s.program = 'mallorca-2027' AND NOT s.registration_open
        AND EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production')
        ON CONFLICT DO NOTHING RETURNING redsys_order`, [trialHash(token), order]);
      return rows.length === 1 && rows[0].redsys_order === order;
    },
    async get(token) {
      const [row] = await query(`SELECT redsys_order AS "order", status, sheet_synced_at IS NOT NULL AS sheet_synced,
        (SELECT count(*)::int FROM als.production_trial_email e WHERE e.status = 'accepted' AND e.redsys_order = t.redsys_order) AS emails_accepted
        FROM als.production_trial t WHERE request_hash = $1 AND EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production')`, [trialHash(token)]);
      return row || null;
    },
    async apply(notice) {
      // Single SQL statement: approved result and two email jobs commit together.
      const [row] = await query(`WITH updated AS (UPDATE als.production_trial SET
        status = CASE WHEN status = 'approved' THEN status ELSE $2 END,
        response_code = CASE WHEN status = 'approved' THEN response_code ELSE $3 END,
        verified_at = CASE WHEN status = 'approved' THEN verified_at ELSE now() END
        WHERE redsys_order = $1 AND amount_cents = 100 AND currency = '978'
        AND EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production') RETURNING redsys_order, status),
        seeded AS (INSERT INTO als.production_trial_email (kind, redsys_order)
        SELECT k.kind, u.redsys_order FROM updated u CROSS JOIN (VALUES ('family'),('internal')) k(kind)
        WHERE u.status = 'approved' ON CONFLICT (kind) DO NOTHING)
        SELECT count(*)::int AS count FROM updated`, [notice.order, notice.status, notice.response]);
      return row?.count === 1;
    },
  };
}
export async function trialQuery(config) {
  const {neon} = await import('@neondatabase/serverless');
  const sql = neon(config.databaseUrl);
  return (statement, params) => sql.query(statement, params, {fetchOptions:{signal:AbortSignal.timeout(8000)}});
}
