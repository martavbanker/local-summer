import { productionSheetsConfig, sheetToken } from './sheets-sync.mjs';
import { productionEmailConfig, productionEmailPayload } from './production-email-sync.mjs';
import { sendEmailPayload } from './email-sync.mjs';
import { trialQuery, trialOrderValid } from './redsys-trial.mjs';
const TAB = "'Live trial'";
export const TRIAL_HEADERS = ['Type', 'Payment reference', 'Paid (EUR)', 'Status', 'Verified at (UTC)'];
export function trialSheetRows(row) {
  if (!trialOrderValid(row.redsys_order) || row.status !== 'approved' || Number(row.amount_cents) !== 100 || row.currency !== '978' || !row.verified_at) throw Error('Invalid trial');
  return [TRIAL_HEADERS, ['PRIVATE LIVE TRIAL — not a family registration', row.redsys_order, 1, 'approved', new Date(row.verified_at).toISOString()]];
}
export function trialEmailPayload(config, row, kind) {
  trialSheetRows(row);
  const sample = productionEmailPayload(config, { kind, redsys_order: row.redsys_order, email: config.recipient, first_name: 'Sample' });
  return {...sample, subject: '[LIVE TRIAL €1] ' + sample.subject,
    text: 'PRIVATE LIVE TRIAL: €1 real payment verified. No family registration or reservation was created.\n\n' + sample.text.replace('Your community fee payment of €2,000 per family has been confirmed.', 'The private €1 trial payment has been confirmed.').replace('A family registration has a verified community fee payment.', 'A private €1 trial has a verified payment.').replace('Community fee: €2,000', 'Trial payment: €1').replace('Check the private registration database and family tracker for details.', 'Check the private Live trial spreadsheet tab for details.')};
}
async function sheet(config, query, row, getOidc, fetcher) {
  if (!config) throw Error('No sheet config');
  const token = await sheetToken(config, getOidc, fetcher);
  const endpoint = 'https://sheets.googleapis.com/v4/spreadsheets/' + config.spreadsheetId + '/values/' + encodeURIComponent(TAB + '!A1:E2');
  const headers = {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'};
  const expected = trialSheetRows(row);
  const read = await fetcher(endpoint + '?valueRenderOption=UNFORMATTED_VALUE', {headers, signal:AbortSignal.timeout(8000), redirect:'error'});
  if (!read.ok) throw Error('Trial sheet read failed');
  const existing = (await read.json()).values || [];
  // Dedicated fixed cells; never overwrite unknown or manually changed content.
  if (existing.some((r,i) => r.some((v,j) => v !== '' && v !== expected[i]?.[j]))) throw Error('Unexpected trial sheet content');
  if (JSON.stringify(existing) !== JSON.stringify(expected)) {
    const write = await fetcher(endpoint + '?valueInputOption=RAW', {method:'PUT', headers, body:JSON.stringify({values:expected}), signal:AbortSignal.timeout(8000), redirect:'error'});
    if (!write.ok) throw Error('Trial sheet write failed');
  }
  await query('UPDATE als.production_trial SET sheet_synced_at = COALESCE(sheet_synced_at, now()) WHERE redsys_order = $1 AND status = \'approved\'', [row.redsys_order]);
}
async function emails(config, query, row, fetcher) {
  if (!config) throw Error('No email config');
  await query(`UPDATE als.production_trial_email SET status='review', failure_stage='interrupted-send' WHERE status='sending' AND last_attempt_at < now() - interval '10 minutes'`, []);
  for (const kind of ['family','internal']) {
    const [job] = await query(`UPDATE als.production_trial_email SET status='sending', attempts=attempts+1, last_attempt_at=now()
      WHERE kind=$1 AND redsys_order=$2 AND (status='pending' OR (status='retryable' AND last_attempt_at < now() - interval '1 minute')) AND attempts < 5
      AND EXISTS (SELECT 1 FROM als.production_trial WHERE redsys_order=$2 AND status='approved' AND verified_at IS NOT NULL)
      RETURNING attempts`, [kind,row.redsys_order]);
    if (!job) continue;
    const result = await sendEmailPayload(config, trialEmailPayload(config,row,kind), fetcher);
    const status = result.status === 'retryable' && job.attempts >= 5 ? 'review' : result.status;
    await query(`UPDATE als.production_trial_email SET status=$2, provider_message_id=$3, failure_stage=$4 WHERE kind=$1 AND status='sending'`, [kind,status,result.id,result.stage]);
  }
}
export async function reconcileTrial(config, { query, getOidc, sheetConfig = productionSheetsConfig(), emailConfig = productionEmailConfig(), fetcher = fetch } = {}) {
  query ??= await trialQuery(config);
  // Existing deployments without migration 006 must still reconcile normal records.
  const [marker] = await query("SELECT to_regclass('als.production_trial')::text AS trial WHERE EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production')", []);
  if (!marker?.trial) return {ok:true, active:false};
  const [row] = await query("SELECT redsys_order, amount_cents, currency, status, verified_at, sheet_synced_at FROM als.production_trial WHERE status = 'approved'", []);
  if (!row) return {ok:true, active:false};
  trialSheetRows(row);
  const outcomes = await Promise.allSettled([
    (async () => { if (!row.sheet_synced_at) await sheet(sheetConfig, query, row, getOidc ?? (await import('@vercel/oidc')).getVercelOidcToken, fetcher); })(),
    emails(emailConfig, query, row, fetcher)
  ]);
  const [counts] = await query("SELECT count(*) FILTER (WHERE status='accepted')::int AS accepted, count(*) FILTER (WHERE status='review')::int AS review FROM als.production_trial_email", []);
  return {ok:outcomes.every(r => r.status === 'fulfilled') && counts?.accepted === 2, active:true, sheet:outcomes[0].status === 'fulfilled', accepted:counts?.accepted ?? 0, review:counts?.review ?? 0};
}
export async function scheduleTrial(config) {
  const {waitUntil} = await import('@vercel/functions');
  waitUntil(reconcileTrial(config).then(report => {if (!report.ok) console.warn('Live trial needs review');}).catch(() => console.warn('Live trial reconciliation failed')));
}
