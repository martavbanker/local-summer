import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emailConfig, emailPayload, sendTestEmail, reconcileTestEmails } from '../server/email-sync.mjs';

const env = { VERCEL_ENV: 'preview', REDSYS_TEST_ENABLED: 'true', MAILERSEND_API_KEY: 'test-key',
  MAILERSEND_TEST_FROM: 'hello@test-example123.mlsender.net', MAILERSEND_TEST_RECIPIENT: 'info@alocalsummer.com' };
const config = emailConfig(env);

test('email configuration refuses production, real sender domains and arbitrary recipients', () => {
  assert.ok(config);
  for (const overrides of [{ VERCEL_ENV: 'production' }, { REDSYS_TEST_ENABLED: 'false' }, { MAILERSEND_API_KEY: '' },
    { MAILERSEND_TEST_FROM: 'info@alocalsummer.com' }, { MAILERSEND_TEST_RECIPIENT: 'family@example.com' }]) {
    assert.equal(emailConfig({ ...env, ...overrides }), null);
  }
});
test('both demo and verified emails are explicitly test-only and use fixed business recipient', () => {
  for (const kind of ['family', 'internal']) {
    const demo = emailPayload(config, kind);
    assert.deepEqual(demo.to, [{ email: 'info@alocalsummer.com' }]);
    assert.match(demo.subject, /^\[TEST\]/);
    assert.match(demo.text, /No payment was attempted/);
    const paid = emailPayload(config, kind, '123456789012');
    assert.match(paid.text, /123456789012/);
    assert.match(paid.text, /No money was charged/);
    assert.match(paid.text, /€2,000/);
  }
});
test('provider acceptance, explicit rejection, and uncertain response are distinguished', async () => {
  const job = { kind: 'family', redsys_order: null };
  const good = await sendTestEmail(config, job, async (url, init) => {
    assert.equal(url, 'https://api.mailersend.com/v1/email');
    assert.equal(init.headers.Authorization, 'Bearer test-key');
    assert.deepEqual(JSON.parse(init.body).to, [{ email: 'info@alocalsummer.com' }]);
    return new Response(null, { status: 202, headers: { 'x-message-id': 'msg-123' } });
  });
  assert.deepEqual(good, { status: 'accepted', id: 'msg-123', stage: null });
  assert.equal((await sendTestEmail(config, job, async () => new Response(null, { status: 422 }))).status, 'retryable');
  assert.equal((await sendTestEmail(config, job, async () => new Response(null, { status: 503 }))).status, 'review');
  assert.equal((await sendTestEmail(config, job, async () => new Response(null, { status: 202 }))).status, 'review');
  assert.equal((await sendTestEmail(config, job, async () => { throw Error('timeout'); })).status, 'review');
});

test('outbox claims each demo once during concurrent calls; approved jobs are separate', async () => {
  const records = new Map();
  let approved = false;
  let sent = 0;
  async function query(sql, params) {
    if (sql.startsWith('INSERT')) {
      const demo = sql.includes("'demo:'");
      if (!demo) {
        assert.match(sql, /t.payment_status = 'paid'/);
        assert.match(sql, /p.verified_at IS NOT NULL/);
        if (!approved) return [];
      }
      for (const kind of ['family', 'internal']) {
        const job_key = (demo ? 'demo:' : 'registration:abc:') + kind;
        if (!records.has(job_key)) records.set(job_key, { kind, status: 'pending', job_key, redsys_order: demo ? null : '123456789012' });
      }
      return [];
    }
    if (sql.startsWith('SELECT job_key')) return [...records.values()].filter(r => (r.redsys_order === null) === params[0] && r.status === 'pending');
    if (sql.includes("SET status = 'sending'")) {
      const job = records.get(params[0]);
      if (job.status !== 'pending') return [];
      job.status = 'sending'; return [job];
    }
    if (sql.includes('SET status = $2')) {
      records.get(params[0]).status = params[1]; return [];
    }
    if (sql.startsWith('SELECT status')) {
      const rows = [...records.values()].filter(r => (r.redsys_order === null) === params[0]);
      return ['accepted', 'pending', 'sending'].map(status => ({ status, count: rows.filter(r => r.status === status).length }));
    }
    throw Error('Unexpected SQL');
  }
  const fetcher = async () => { sent++; return new Response(null, { status: 202, headers: { 'x-message-id': 'msg-' + sent } }); };
  assert.equal((await reconcileTestEmails(config, query, {}, fetcher)).accepted, 0);
  await Promise.all([reconcileTestEmails(config, query, { demo: true }, fetcher), reconcileTestEmails(config, query, { demo: true }, fetcher)]);
  assert.equal(sent, 2);
  assert.equal((await reconcileTestEmails(config, query, { demo: true }, fetcher)).accepted, 2);
  assert.equal(sent, 2);
  approved = true;
  assert.equal((await reconcileTestEmails(config, query, { order: '123456789012' }, fetcher)).accepted, 2);
  assert.equal((await reconcileTestEmails(config, query, {}, fetcher)).accepted, 2);
  assert.equal(sent, 4);
});
