import { checkoutHash } from './redsys-production.mjs';

export function productionStore(query) {
  return {
    async availability() {
      const [row] = await query(`SELECT s.registration_open AND s.family_capacity >
      (SELECT count(*) FROM als.registrations f WHERE f.program = s.program) AS enabled
      FROM als.program_settings s WHERE s.program = 'mallorca-2027'
      AND EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production')`, []);
      return row?.enabled === true;
    },
    async reserve(token, order, registration) {
      const [row] = await query('SELECT * FROM als.reserve_production_checkout($1, $2, $3::jsonb)',
        [checkoutHash(token), order, JSON.stringify(registration)]);
      if (!row || !['created', 'existing', 'closed', 'full', 'duplicate'].includes(row.result)) throw Error('Unexpected checkout response');
      if (['created', 'existing'].includes(row.result) && !/^\d{12}$/.test(row.order_reference || '')) throw Error('Unexpected order');
      return row;
    },
    async get(token) {
      const [row] = await query(`SELECT p.redsys_order AS "order", p.status, p.response_code AS response, p.verified_at AS "verifiedAt"
      FROM als.production_checkouts c JOIN als.payment_attempts p ON p.redsys_order = c.redsys_order
      AND p.registration_id = c.registration_id
      WHERE c.request_hash = $1 AND p.amount_cents = 200000 AND p.currency = '978'
      AND EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production')`, [checkoutHash(token)]);
      return row || null;
    },
    async apply(notice) {
      const [row] = await query('SELECT als.apply_production_notification($1, $2, $3) AS applied', [notice.order, notice.status, notice.response]);
      return row?.applied === true;
    },
  };
}

export async function openProductionStore(config) {
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(config.databaseUrl, { fetchOptions: { signal: AbortSignal.timeout(12000) } });
  return productionStore((statement, params) => sql.query(statement, params));
}
