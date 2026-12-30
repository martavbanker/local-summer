import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productionSheetsConfig, planSheetUpdate, reconcileSheets, HEADERS } from '../server/sheets-sync.mjs';
import { productionEmailConfig, productionEmailPayload, reconcileProductionEmails } from '../server/production-email-sync.mjs';
import { createReconcileHandler } from '../api/production-reconcile.js';
const env = { VERCEL_ENV: 'production', GCP_AUDIENCE: 'https://iam.googleapis.com/projects/806255318160/locations/global/workloadIdentityPools/als-vercel-production/providers/vercel', GCP_SERVICE_ACCOUNT_EMAIL: 'als-registrations-production@a-local-summer-registrations.iam.gserviceaccount.com', GOOGLE_SHEETS_ID: 'abcdefghijklmnopqrstuvwxyz0123456789', MAILERSEND_API_KEY: 'mock-key', MAILERSEND_PROD_FROM: 'info@alocalsummer.com', MAILERSEND_PROD_RECIPIENT: 'info@alocalsummer.com' };
const sheet = productionSheetsConfig(env);
const email = productionEmailConfig(env);
const familyId = '12345678-1234-1234-1234-123456789012';
const order = '123456789012';
const row = {registration_id: familyId, first_name: 'Sample', last_name: 'Family', email: 'family@example.net', phone: '+12025550142', country: 'US', adults: 2, children: 1, child_ages: '5', accommodation_preference: 'independent', referred_by: '', created_at: '2026-12-30T15:00:00Z', paid_at: '2026-12-30T15:05:00Z', payment_references: order, paid_cents: '200000', refunded_cents: '0', payment_status: 'paid'};
test('production Sheets and email credentials reject test environment, test account or incorrect recipients', () => {
  assert.ok(sheet); assert.ok(email);
  assert.equal(productionSheetsConfig({...env, VERCEL_ENV: 'preview'}), null);
  assert.equal(productionSheetsConfig({...env, GCP_SERVICE_ACCOUNT_EMAIL: env.GCP_SERVICE_ACCOUNT_EMAIL.replace('als-registrations-production', 'als-registrations-test')}), null);
  assert.equal(productionSheetsConfig({...env, GCP_AUDIENCE: env.GCP_AUDIENCE.replace('als-vercel-production', 'als-vercel-test')}), null);
  assert.equal(productionEmailConfig({...env, VERCEL_ENV: 'preview'}), null);
  assert.equal(productionEmailConfig({...env, MAILERSEND_PROD_FROM: 'hello@test-example.mlsender.net'}), null);
  assert.equal(productionEmailConfig({...env, MAILERSEND_PROD_RECIPIENT: 'external@example.com'}), null);
});
test('production Sheets maps real contacts and preserves manual columns, avoids unchanged updates', async () => {
  assert.throws(() => planSheetUpdate([], [row]));
  const plan = planSheetUpdate([], [row], 'production');
  assert.equal(plan[1].values[0][3], row.email);
  const existing = [HEADERS, [...plan[1].values[0], 'Camp status']];
  assert.deepEqual(planSheetUpdate(existing, [row], 'production'), []);
  assert.equal(planSheetUpdate(existing, [{...row, refunded_cents: 500}], 'production')[0].range, "'Registrations'!A2:Q2");
  const calls = [];
  const query = async sql => {
    calls.push(sql);
    if (sql.includes("lease_until < now()")) { assert.match(sql, /production_environment/); return [{name: 'registrations'}]; }
    if (sql.startsWith('SELECT')) { assert.match(sql, /production_checkouts/); assert.doesNotMatch(sql, /NOT s.registration_open/); return [row]; }
    return [];
  };
  const fetcher = async (url, init) => {
    if (url.includes('sts.googleapis.com')) return Response.json({access_token:'sts'});
    if (url.includes('iamcredentials.googleapis.com')) return Response.json({accessToken: 'access'});
    if (url.includes('/values/')) return Response.json({values: []});
    const body = JSON.parse(init.body); assert.equal(body.valueInputOption, 'RAW'); assert.equal(body.data[1].values[0][3], row.email); return Response.json({});
  };
  assert.deepEqual(await reconcileSheets(sheet, query, async () => 'oidc', fetcher), {count: 1});
  assert.equal(calls.length, 3);
  let touched = false;
  await assert.rejects(reconcileSheets(sheet, async () => [], async () => { touched = true; }, fetcher));
  assert.equal(touched, false);
});
test('confirmation email only addressed to the verified family; internal message has no contact details', () => {
  const job = {redsys_order: order, kind: 'family', email: row.email, first_name: 'Sofía'};
  assert.deepEqual(productionEmailPayload(email, job).to, [{email: row.email}]);
  assert.match(productionEmailPayload(email, job).text, /€2,000/);
  assert.match(productionEmailPayload(email, job).text, /^Hi Sofía,/);
  assert.match(productionEmailPayload(email, job).text, /one community event per week/);
  assert.match(productionEmailPayload(email, job).text, /What’s next\?/);
  assert.match(productionEmailPayload(email, job).text, /book your own stay/);
  assert.match(productionEmailPayload(email, job, new Date('2027-01-15T07:59:00Z')).text, /Early bird pricing ends on January 14/);
  assert.doesNotMatch(productionEmailPayload(email, job, new Date('2027-01-15T08:00:00Z')).text, /Early bird pricing ends/);
  assert.match(productionEmailPayload(email, {...job, first_name: undefined}).text, /^Dear family,/);
  const internal = productionEmailPayload(email, {...job, kind: 'internal'});
  assert.deepEqual(internal.to, [{email: email.recipient}]);
  assert.ok(!JSON.stringify(internal).includes(row.email));
  assert.ok(!JSON.stringify(internal).includes(job.first_name));
  assert.throws(() => productionEmailPayload(email, {...job, redsys_order: 'DEMO-ONLY'}));
});
test('simulated production email reconciliation claims jobs once across repeated calls and flags uncertain deliveries', async () => {
  const jobs = new Map(['family','internal'].map(kind => [kind, {registration_id:familyId, kind, status:'pending', attempts:0}]));
  let sent = 0;
  const query = async (sql, args) => {
    if (sql.startsWith('SELECT environment')) return [{environment:'production'}];
    if (sql.includes('interrupted-send')) return [];
    if (sql.startsWith('SELECT j.registration_id')) { assert.match(sql,/p.status = 'approved'/); return [...jobs.values()].filter(j => j.status === 'pending'); }
    if (sql.startsWith('UPDATE als.production_email_outbox j')) {
      assert.match(sql,/j.status = 'pending'/); assert.match(sql,/production_environment/); assert.match(sql,/e.first_name/);
      const job = jobs.get(args[1]);
      if (job.status !== 'pending') return [];
      job.status = 'sending'; job.attempts++;
      return [{kind: job.kind, redsys_order: order, attempts:job.attempts, email: row.email, first_name: row.first_name}];
    }
    if (sql.startsWith('UPDATE als.production_email_outbox SET status = $3')) { jobs.get(args[1]).status = args[2]; return []; }
    return [...jobs.values()].map(j => ({status:j.status,count:1}));
  };
  const fetcher = async (_, init) => { sent++; const payload = JSON.parse(init.body); if (payload.to[0].email === row.email) return new Response(null,{status:202,headers:{'x-message-id':'id-family'}}); throw Error('uncertain'); };
  await Promise.all([reconcileProductionEmails(email, query, {}, fetcher),reconcileProductionEmails(email, query, {}, fetcher)]);
  await reconcileProductionEmails(email, query, {}, fetcher);
  assert.equal(sent, 2); assert.equal(jobs.get('family').status,'accepted'); assert.equal(jobs.get('internal').status,'review');
  await assert.rejects(reconcileProductionEmails(email, async () => [], {}, fetcher)); assert.equal(sent, 2);
});
test('cron requires production config and full bearer secret and returns only aggregate output', async () => {
  const secret = 'a'.repeat(64); let runs = 0;
  const handler = createReconcileHandler(async () => { runs++; return {spreadsheet:{ok:true,count:0},email:{ok:true,accepted:0}}; }, () => ({}), () => secret);
  async function invoke(authorization, method='GET') {
    const out = {code:200};
    await handler({method,headers:{authorization}}, {setHeader(){},status(code){out.code=code;return this;},json(body){out.body=body;}});
    return out;
  }
  assert.equal((await invoke('Bearer wrong')).code,401); assert.equal((await invoke('Bearer '+secret,'POST')).code,405); assert.equal(runs,0);
  assert.equal((await invoke('Bearer '+secret)).code,200); assert.equal(runs,1);
});
