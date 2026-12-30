import { campBookingNextSteps, sendEmailPayload } from './email-sync.mjs';
const BUSINESS = 'info@alocalsummer.com';
export function productionEmailConfig(env = process.env) {
  if (env.VERCEL_ENV !== 'production') return null;
  const { MAILERSEND_API_KEY: key, MAILERSEND_PROD_FROM: from, MAILERSEND_PROD_RECIPIENT: recipient } = env;
  if (!key || /\s/.test(key) || from !== BUSINESS || recipient !== BUSINESS) return null;
  return { key, from, recipient };
}
export function productionEmailPayload(config, job, now = new Date()) {
  if (!['family', 'internal'].includes(job.kind) || !/^\d{12}$/.test(job.redsys_order || '') ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(job.email || '') || job.email.length > 120 ||
      config.from !== BUSINESS || config.recipient !== BUSINESS) throw Error('Invalid production job');
  const family = job.kind === 'family';
  const firstName = typeof job.first_name === 'string' ? job.first_name.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80) : '';
  const lines = family ? [
    firstName ? `Hi ${firstName},` : 'Dear family,', '',
    'Welcome to A Local Summer! We are so excited to spend next summer with you in Mallorca.', '',
    'Your community fee payment of €2,000 per family has been confirmed.',
    'Program: June 20 – July 17, 2027', 'Payment reference: ' + job.redsys_order, '',
    'The community fee covers one community event per week throughout the program. Camp and accommodation are booked and paid for separately.',
    'What’s next?', '',
    campBookingNextSteps(now), '',
    'If you have any questions, just reply to this email.', '', 'See you in Mallorca!', 'Marta & Pilar', 'A Local Summer',
  ] : [
    'Hi Marta and Pilar,', '', 'A family registration has a verified community fee payment.',
    'Program: Mallorca 2027', 'Community fee: €2,000', 'Payment reference: ' + job.redsys_order, '',
    'Check the private registration database and family tracker for details.', '', 'A Local Summer',
  ];
  return { from: { email: config.from, name: 'A Local Summer' }, to: [{ email: family ? job.email : config.recipient }],
    reply_to: { email: BUSINESS, name: 'A Local Summer' },
    subject: family ? 'Welcome to A Local Summer — registration confirmation' : 'New family registration — community fee verified',
    text: lines.join('\n') };
}

const ELIGIBLE = `SELECT c.registration_id, c.redsys_order, f.email, f.first_name
FROM als.production_checkouts c
JOIN als.registrations f ON f.id = c.registration_id
JOIN als.payment_attempts p ON p.redsys_order = c.redsys_order AND p.registration_id = c.registration_id
JOIN als.confirmed_family_tracker t ON t.registration_id = c.registration_id
WHERE f.program = 'mallorca-2027' AND p.status = 'approved' AND p.verified_at IS NOT NULL
AND p.amount_cents = 200000 AND p.currency = '978' AND t.payment_status = 'paid'
AND EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production')`;
const READY = `(j.status = 'pending' OR (j.status = 'retryable' AND j.last_attempt_at < now() - interval '1 minute')) AND j.attempts < 5`;
export async function reconcileProductionEmails(config, query, { order = null } = {}, fetcher = fetch) {
  if (order !== null && !/^\d{12}$/.test(order)) throw Error('Invalid order');
  const [marker] = await query("SELECT environment FROM als.production_environment WHERE environment = 'production'", []);
  if (marker?.environment !== 'production') throw Error('Production database required');
  // Jobs that could have sent mail before an interrupted invocation are never
  // retried blindly. Flag for operator inspection after the invocation deadline.
  await query(`UPDATE als.production_email_outbox SET status = 'review', failure_stage = 'interrupted-send'
  WHERE status = 'sending' AND last_attempt_at < now() - interval '10 minutes'`, []);
  const keys = await query(`SELECT j.registration_id, j.kind FROM als.production_email_outbox j
    JOIN (${ELIGIBLE}) e ON e.registration_id = j.registration_id AND e.redsys_order = j.redsys_order
    WHERE ${READY} AND ($1::text IS NULL OR j.redsys_order = $1) ORDER BY j.last_attempt_at NULLS FIRST, j.registration_id, j.kind LIMIT 2`, [order]);
  for (const key of keys) {
    // Atomic claim and eligibility check: concurrent cron/notification workers
    // cannot send the same job. Refunded/otherwise ineligible jobs stay visible.
    const [job] = await query(`UPDATE als.production_email_outbox j SET status = 'sending', attempts = j.attempts + 1,
      last_attempt_at = now(), failure_stage = NULL
      FROM (${ELIGIBLE}) e WHERE j.registration_id = $1::uuid AND j.kind = $2 AND ${READY}
      AND e.registration_id = j.registration_id AND e.redsys_order = j.redsys_order
      RETURNING j.kind, j.redsys_order, e.email, e.first_name, j.attempts`, [key.registration_id, key.kind]);
    if (!job) continue;
    let result;
    try { result = await sendEmailPayload(config, productionEmailPayload(config, job), fetcher); }
    catch { result = { status: 'review', id: null, stage: 'invalid-job' }; }
    const status = result.status === 'retryable' && Number(job.attempts) >= 5 ? 'review' : result.status;
    await query(`UPDATE als.production_email_outbox SET status = $3, provider_message_id = $4, failure_stage = $5
      WHERE registration_id = $1::uuid AND kind = $2 AND status = 'sending'`, [key.registration_id, key.kind, status, result.id, result.stage]);
  }
  const rows = await query(`SELECT status, count(*)::integer AS count FROM als.production_email_outbox
      WHERE ($1::text IS NULL OR redsys_order = $1) GROUP BY status`, [order]);
  const counts = { accepted: 0, pending: 0, sending: 0, retryable: 0, review: 0 };
  for (const row of rows) if (Object.hasOwn(counts, row.status)) counts[row.status] = Number(row.count);
  return counts;
}
export async function syncProductionEmails(paymentConfig, options = {}) {
  const config = productionEmailConfig();
  if (!config) throw Error('Production email configuration unavailable');
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(paymentConfig.databaseUrl);
  return reconcileProductionEmails(config, (statement, params) => sql.query(statement, params, {
    fetchOptions: { signal: AbortSignal.timeout(8000) },
  }), options);
}
