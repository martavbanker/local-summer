const ENDPOINT = 'https://api.mailersend.com/v1/email';
const RECIPIENT = 'info@alocalsummer.com';
const KINDS = ['family', 'internal'];

export function emailConfig(env = process.env) {
  if (env.VERCEL_ENV !== 'preview' || env.REDSYS_TEST_ENABLED !== 'true') return null;
  const { MAILERSEND_API_KEY: key, MAILERSEND_TEST_FROM: from, MAILERSEND_TEST_RECIPIENT: recipient } = env;
  if (!key || /\s/.test(key) || !/^hello@test-[a-z0-9]+\.mlsender\.net$/i.test(from || '') || recipient !== RECIPIENT) return null;
  return { key, from, recipient };
}

export function campBookingNextSteps(now = new Date()) {
  const reminder = now < new Date('2027-01-15T00:00:00-08:00') ? ' Early bird pricing ends on January 14 (Pacific Time).' : '';
  return 'Over the next few weeks, we will send you all the accommodation details so you can book your own stay. We will also share the next steps for booking camp.' + reminder;
}

export function emailPayload(config, kind, order = null) {
  if (!KINDS.includes(kind) || (order !== null && !/^\d{12}$/.test(order))) throw Error('Invalid email job');
  const reference = order || 'DEMO-ONLY';
  const notice = order
    ? 'TEST ONLY — a simulated payment was verified. No money was charged and no actual registration was created.'
    : 'DEMO ONLY — this is a sample email. No payment was attempted and no registration was created.';
  const lines = kind === 'family' ? [
    'Hi Sample,', '',
    'Welcome to A Local Summer! We are so excited to spend next summer with you in Mallorca.', '',
    'Your community fee payment of €2,000 per family has been confirmed.',
    'Program: June 20 – July 17, 2027',
    'Payment reference: ' + reference, '',
    'The community fee covers one community event per week throughout the program. Camp and accommodation are booked and paid for separately.',
    'What’s next?', '',
    campBookingNextSteps(), '',
    'If you have any questions, just reply to this email.', '',
    'See you in Mallorca!',
    'Marta & Pilar',
    'A Local Summer',
  ] : [
    'Hi Marta and Pilar,', '',
    'A family registration has a verified community fee payment.',
    'Program: Mallorca 2027',
    'Community fee: €2,000',
    'Payment reference: ' + reference, '',
    order ? 'Check the private registration database and family tracker for details.' : 'This is a demo; there is no corresponding family tracker record.',
    '', 'A Local Summer',
  ];
  return {
    from: { email: config.from, name: 'A Local Summer (TEST)' },
    to: [{ email: config.recipient }],
    reply_to: { email: RECIPIENT, name: 'A Local Summer' },
    subject: '[TEST] ' + (kind === 'family' ? 'Welcome to A Local Summer — registration confirmation' : 'New family registration — community fee verified'),
    text: notice + '\n\n' + lines.join('\n'),
  };
}

// A provider acceptance is not a delivery receipt. Ambiguous results must be
// reviewed manually rather than resent automatically (the provider may have
// accepted the message even if our connection timed out).
export async function sendTestEmail(config, job, fetcher = fetch) {
  const payload = emailPayload(config, job.kind, job.redsys_order);
  return sendEmailPayload(config, payload, fetcher);
}

export async function sendEmailPayload(config, payload, fetcher = fetch) {
  try {
    const response = await fetcher(ENDPOINT, {
      method: 'POST', headers: { Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(8000), cache: 'no-store', redirect: 'error',
    });
    const id = response.headers.get('x-message-id');
    if (response.status === 202 && /^[a-zA-Z0-9_-]{1,128}$/.test(id || '')) return { status: 'accepted', id, stage: null };
    // These explicit rejections can safely be retried after correcting the cause.
    if ([400, 401, 403, 404, 422, 429].includes(response.status)) return { status: 'retryable', id: null, stage: 'provider-' + response.status };
    return { status: 'review', id: null, stage: 'provider-' + response.status };
  } catch {
    return { status: 'review', id: null, stage: 'provider-uncertain' };
  }
}

const SEED_DEMO = `INSERT INTO als.test_email_outbox (job_key, kind)
SELECT 'demo:' || kind, kind FROM (VALUES ('family'), ('internal')) AS kinds(kind)
WHERE EXISTS (SELECT 1 FROM als.program_settings WHERE program = 'mallorca-2027' AND NOT registration_open AND family_capacity IS NULL)
ON CONFLICT (job_key) DO NOTHING`;
const ELIGIBLE = `SELECT p.redsys_order, t.registration_id
FROM als.confirmed_family_tracker t
JOIN als.registrations f ON f.id = t.registration_id
JOIN als.program_settings s ON s.program = f.program
JOIN als.payment_attempts p ON p.registration_id = f.id AND p.status = 'approved'
WHERE f.program = 'mallorca-2027' AND NOT s.registration_open AND s.family_capacity IS NULL
AND t.payment_status = 'paid' AND p.verified_at IS NOT NULL AND p.amount_cents = 200000 AND p.currency = '978'
AND f.email ~* '^[^@[:space:]]+@example[.]com$'
AND ($1::text IS NULL OR p.redsys_order = $1)`;
const SEED_PAID = `INSERT INTO als.test_email_outbox (job_key, registration_id, redsys_order, kind)
SELECT 'registration:' || e.registration_id::text || ':' || kind, e.registration_id, e.redsys_order, kind
FROM (${ELIGIBLE}) e CROSS JOIN (VALUES ('family'), ('internal')) AS kinds(kind)
ON CONFLICT (job_key) DO NOTHING`;
const SCOPE = `(( $1::boolean AND registration_id IS NULL) OR
(NOT $1::boolean AND registration_id IS NOT NULL AND ($2::text IS NULL OR redsys_order = $2)))`;

// Per-job atomic claim prevents concurrent or repeated notifications from
// sending twice. A crashed 'sending' job is intentionally not reclaimed.
export async function reconcileTestEmails(config, query, { demo = false, order = null } = {}, fetcher = fetch) {
  if (demo && order !== null) throw Error('Invalid scope');
  if (order !== null && !/^\d{12}$/.test(order)) throw Error('Invalid order');
  if (demo) await query(SEED_DEMO, []);
  else await query(SEED_PAID, [order]);
  const keys = await query(`SELECT job_key FROM als.test_email_outbox WHERE ${SCOPE}
    AND (status = 'pending' OR (status = 'retryable' AND last_attempt_at < now() - interval '1 minute'))
    ORDER BY job_key LIMIT 2`, [demo, order]);
  for (const { job_key } of keys) {
    // Re-check the active test configuration and payment eligibility immediately
    // before claiming; no demo job can modify registration or payment state.
    const [job] = await query(`UPDATE als.test_email_outbox SET status = 'sending', attempts = attempts + 1,
      last_attempt_at = now(), failure_stage = NULL
      WHERE job_key = $1 AND (status = 'pending' OR (status = 'retryable' AND last_attempt_at < now() - interval '1 minute'))
      AND EXISTS (SELECT 1 FROM als.program_settings WHERE program = 'mallorca-2027' AND NOT registration_open AND family_capacity IS NULL)
      AND (registration_id IS NULL OR redsys_order IN (SELECT e.redsys_order FROM (${ELIGIBLE.replaceAll('$1', '$2')}) e))
      RETURNING kind, redsys_order`, [job_key, order]);
    if (!job) continue;
    const result = await sendTestEmail(config, job, fetcher);
    await query(`UPDATE als.test_email_outbox SET status = $2, provider_message_id = $3, failure_stage = $4
      WHERE job_key = $1 AND status = 'sending'`, [job_key, result.status, result.id, result.stage]);
  }
  const rows = await query(`SELECT status, count(*)::integer AS count FROM als.test_email_outbox WHERE ${SCOPE} GROUP BY status`, [demo, order]);
  const counts = { accepted: 0, pending: 0, sending: 0, retryable: 0, review: 0 };
  for (const row of rows) if (Object.hasOwn(counts, row.status)) counts[row.status] = Number(row.count);
  return counts;
}

export async function syncTestEmails(paymentConfig, options = {}) {
  const config = emailConfig();
  if (!config) throw Error('Email configuration unavailable');
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(paymentConfig.databaseUrl);
  return reconcileTestEmails(config, (statement, params) => sql.query(statement, params, {
    fetchOptions: { signal: AbortSignal.timeout(8000) },
  }), options);
}

export async function scheduleTestEmails(paymentConfig, order) {
  if (!emailConfig()) return;
  try {
    const { waitUntil } = await import('@vercel/functions');
    waitUntil(syncTestEmails(paymentConfig, { order }).catch(() => console.warn('Test email outbox processing failed')));
  } catch {
    console.warn('Test email processing could not be scheduled');
  }
}
