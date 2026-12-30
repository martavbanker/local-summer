import { AMOUNT, CURRENCY } from './redsys.mjs';

// A single statement, hence a single atomic PostgreSQL transaction: either both
// the family and its pending payment exist, or neither does. No customer fields
// are included in the Redsys request. The test database stays closed to live
// registrations; this explicitly scoped test adapter never opens it.
const CREATE = `WITH family AS (
  INSERT INTO als.registrations (
    program, first_name, last_name, email, phone, country, adults, children,
    child_ages, accommodation_preference, referred_by, comments,
    terms_version, terms_sha256, terms_accepted_at,
    privacy_version, privacy_sha256, privacy_acknowledged_at
  )
  SELECT program, $2, $3, $4, $5, $6, $7::smallint, $8::smallint,
    $9::smallint[], $10, $11, $12, $13, $14, $15::timestamptz,
    $16, $17, $18::timestamptz
  FROM als.program_settings
  WHERE program = 'mallorca-2027' AND NOT registration_open AND family_capacity IS NULL
  RETURNING id
)
INSERT INTO als.payment_attempts (redsys_order, registration_id, amount_cents, currency)
SELECT $1, id, $19::integer, $20 FROM family
RETURNING redsys_order`;

const READ = `SELECT p.status, p.response_code AS response, p.verified_at AS "verifiedAt"
FROM als.payment_attempts p JOIN als.registrations f ON f.id = p.registration_id
WHERE p.redsys_order = $1 AND f.program = 'mallorca-2027' AND p.amount_cents = $2::integer
AND p.currency = $3`;

// One atomic update handles duplicate and out-of-order notifications. An existing
// approval is never downgraded; duplicate results preserve the original timestamp.
const APPLY = `UPDATE als.payment_attempts AS p SET
  status = CASE WHEN p.status = 'approved' THEN p.status ELSE $2 END,
  response_code = CASE WHEN p.status = 'approved' THEN p.response_code ELSE $3 END,
  verified_at = CASE WHEN p.status = 'approved' OR
    (p.status = $2 AND p.response_code = $3 AND p.verified_at IS NOT NULL)
    THEN p.verified_at ELSE now() END,
  approved_at = CASE WHEN p.status = 'approved' THEN p.approved_at
    WHEN $2 = 'approved' THEN now() ELSE NULL END
FROM als.registrations f
WHERE p.registration_id = f.id AND f.program = 'mallorca-2027'
  AND p.redsys_order = $1 AND p.amount_cents = $4::integer AND p.currency = $5
RETURNING p.redsys_order`;

export function neonStore(query) {
  return {
    async create(order, r) {
      // Numeric ages already validated by server. Pass the array as a parameter,
      // not interpolated into SQL; PostgreSQL casts the array literal.
      const ages = '{' + r.ages.join(',') + '}';
      try {
        const rows = await query(CREATE, [
          order, r.firstName, r.lastName, r.email, r.phone, r.country, r.adults, r.children,
          ages, r.accommodation, r.referredBy, r.comments,
          r.termsVersion, r.termsSha256, r.termsAcceptedAt,
          r.privacyVersion, r.privacySha256, r.privacyAcknowledgedAt, AMOUNT, CURRENCY,
        ]);
        if (rows.length !== 1) throw new Error('Test database is not configured for closed-mode tests');
        return true;
      } catch (error) {
        if (error.code === '23505' && error.constraint === 'payment_attempts_pkey') return false;
        throw error;
      }
    },
    async get(order) {
      const rows = await query(READ, [order, AMOUNT, CURRENCY]);
      return rows[0] || null;
    },
    async apply(notification) {
      const rows = await query(APPLY, [notification.order, notification.status, notification.response, AMOUNT, CURRENCY]);
      return rows.length === 1;
    },
  };
}

export async function openNeonStore(config) {
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(config.databaseUrl, { fetchOptions: { signal: AbortSignal.timeout(12000) } });
  return neonStore((statement, params) => sql.query(statement, params));
}
