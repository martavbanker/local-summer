import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HEADERS, AUTO_HEADERS, sheetsConfig, planSheetUpdate, reconcileSheets, syncStage } from '../server/sheets-sync.mjs';

const env = {
  VERCEL_ENV: 'preview', REDSYS_TEST_ENABLED: 'true',
  GCP_AUDIENCE: 'https://iam.googleapis.com/projects/123456789/locations/global/workloadIdentityPools/als-vercel-test/providers/vercel',
  GCP_SERVICE_ACCOUNT_EMAIL: 'als-registrations-test@fake-project.iam.gserviceaccount.com',
  GOOGLE_SHEETS_ID: 'abcdefghijklmnopqrstuvwxyz0123456789',
};
const config = sheetsConfig(env);
const row = {
  registration_id: '12345678-1234-1234-1234-123456789012',
  first_name: '=TEST()', last_name: 'Family', email: 'fake@example.com', phone: '+12025550142', country: 'US',
  adults: 2, children: 1, child_ages: '5', accommodation_preference: 'independent', referred_by: 'Example',
  created_at: '2026-12-28T15:00:00Z', paid_at: '2026-12-28T15:03:00Z', payment_references: '123456789123',
  paid_cents: '200000', refunded_cents: '0', payment_status: 'paid',
};
test('spreadsheet configuration fails closed outside preview and refuses wrong service-account type', () => {
  assert.ok(config);
  for (const change of [{ VERCEL_ENV: 'production' }, { REDSYS_TEST_ENABLED: 'false' }, { GCP_AUDIENCE: 'https://fake.invalid' },
    { GCP_SERVICE_ACCOUNT_EMAIL: 'production@fake-project.iam.gserviceaccount.com' }, { GOOGLE_SHEETS_ID: 'https://docs.google.com/' }])
    assert.equal(sheetsConfig({ ...env, ...change }), null);
});
test('empty sheet gets header, approved family gets a stable row and updates preserve manual cells', () => {
  assert.deepEqual(planSheetUpdate([], []), [{ range: "'Registrations'!A1:U1", values: [HEADERS] }]);
  const plan = planSheetUpdate([], [row]);
  assert.equal(plan[1].range, "'Registrations'!A2:Q2");
  assert.equal(plan[1].values[0].length, AUTO_HEADERS.length);
  assert.equal(plan[1].values[0][1], '=TEST()');
  assert.equal(plan[1].values[0][14], 2000);
  const existing = [HEADERS, [...plan[1].values[0], 'Booked', 'Confirmed', 'Sent', 'Manual note']];
  const next = planSheetUpdate(existing, [{ ...row, refunded_cents: '100000', payment_status: 'partially_refunded' }]);
  assert.equal(next.length, 1);
  assert.equal(next[0].range, "'Registrations'!A2:Q2");
  assert.equal(next[0].values[0][15], 1000);
  const newFamily = { ...row, registration_id: '12345678-1234-1234-1234-123456789013' };
  const again = planSheetUpdate(existing, [row, newFamily]);
  assert.deepEqual(again.map(r => r.range), ["'Registrations'!A2:Q2", "'Registrations'!A3:Q3"]);
});
test('invalid headers, duplicate IDs, orphan manual cells and unexpected non-test contact fail closed', () => {
  const values = planSheetUpdate([], [row])[1].values[0];
  for (const [sheet, records] of [
    [[['wrong header']], [row]],
    [[HEADERS, values, values], [row]],
    [[HEADERS, [...Array(17).fill(''), 'Manual']], [row]],
    [[HEADERS, values], []],
    [[], [row, row]],
    [[], [{ ...row, email: 'real@invalid.com' }]],
  ]) assert.throws(() => planSheetUpdate(sheet, records));
});
test('reconciliation uses STS, narrowly scoped temporary token, RAW batch update and releases lease', async () => {
  const operations = [];
  let existing = [];
  const query = async (sql, args) => {
    operations.push(sql);
    if (sql.includes("lease_until < now()")) return [{ name: 'registrations' }];
    if (sql.startsWith('SELECT')) {
      assert.match(sql, /als.confirmed_family_tracker/);
      assert.match(sql, /NOT s.registration_open/);
      return [row];
    }
    assert.match(sql, /owner = \$1::uuid/);
    return [];
  };
  const fetcher = async (url, init) => {
    if (url === 'https://sts.googleapis.com/v1/token') {
      assert.equal(init.body.get('subject_token'), 'fake-oidc-token');
      assert.equal(init.body.get('audience'), config.audience.replace(/^https:/, ''));
      return Response.json({ access_token: 'fake-sts' });
    }
    if (url.startsWith('https://iamcredentials.googleapis.com/')) {
      assert.equal(init.headers.Authorization, 'Bearer fake-sts');
      assert.deepEqual(JSON.parse(init.body).scope, ['https://www.googleapis.com/auth/spreadsheets']);
      return Response.json({ accessToken: 'fake-sheet' });
    }
    assert.equal(init.headers.Authorization, 'Bearer fake-sheet');
    if (url.includes('/values/')) return Response.json({ values: existing });
    assert.ok(url.endsWith('/values:batchUpdate'));
    const body = JSON.parse(init.body);
    assert.equal(body.valueInputOption, 'RAW');
    if (!existing.length) existing = [HEADERS, body.data[1].values[0]];
    else assert.equal(body.data.length, 1);
    return Response.json({});
  };
  const oidc = async options => { assert.equal(options.audience, config.audience); return 'fake-oidc-token'; };
  assert.deepEqual(await reconcileSheets(config, query, oidc, fetcher), { count: 1 });
  assert.deepEqual(await reconcileSheets(config, query, oidc, fetcher), { count: 1 });
  assert.equal(operations.filter(s => s.includes("lease_until = '-infinity'")).length, 2);
});
test('Google failure releases lease; concurrent batch does not touch Google', async () => {
  let released = false;
  const query = async sql => {
    if (sql.includes('lease_until < now()')) return [{ name: 'registrations' }];
    if (sql.startsWith('SELECT')) return [];
    released = true;
    return [];
  };
  await assert.rejects(reconcileSheets(config, query, async () => 'fake', async () => new Response('private error', {status: 403})),
    error => syncStage(error) === 'google-sts-403');
  assert.equal(released, true);
  await assert.rejects(reconcileSheets(config, async () => [], async () => { throw Error('Must not call OIDC'); }),
    error => syncStage(error) === 'sync-busy');
});
