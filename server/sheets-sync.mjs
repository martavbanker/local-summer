import { randomUUID } from 'node:crypto';

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
export const AUTO_HEADERS = [
  'Registration ID', 'First name', 'Last name', 'Email', 'Phone', 'Country',
  'Adults', 'Children', 'Child ages', 'Accommodation preference', 'Referred by',
  'Registration date (UTC)', 'Paid at (UTC)', 'Payment reference(s)', 'Paid (EUR)',
  'Refunded (EUR)', 'Payment status',
];
export const MANUAL_HEADERS = ['Camp status', 'Accommodation status', 'Follow-up status', 'Internal notes'];
export const HEADERS = [...AUTO_HEADERS, ...MANUAL_HEADERS];
const MAX_ROWS = 900;
const TAB = "'Registrations'";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

class SyncError extends Error {
  constructor(stage) { super(stage); this.stage = stage; }
}
export const syncStage = (error) => error instanceof SyncError ? error.stage : 'database';

export function sheetsConfig(env = process.env) {
  if (env.VERCEL_ENV !== 'preview' || env.REDSYS_TEST_ENABLED !== 'true') return null;
  const { GCP_AUDIENCE: audience, GCP_SERVICE_ACCOUNT_EMAIL: serviceAccount, GOOGLE_SHEETS_ID: spreadsheetId } = env;
  if (!/^https:\/\/iam\.googleapis\.com\/projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/.test(audience || '') ||
    !/^als-registrations-test@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(serviceAccount || '') ||
    !/^[A-Za-z0-9_-]{20,150}$/.test(spreadsheetId || '')) return null;
  return { audience, serviceAccount, spreadsheetId };
}

export function productionSheetsConfig(env = process.env) {
  if (env.VERCEL_ENV !== 'production') return null;
  const { GCP_AUDIENCE: audience, GCP_SERVICE_ACCOUNT_EMAIL: serviceAccount, GOOGLE_SHEETS_ID: spreadsheetId } = env;
  if (audience !== 'https://iam.googleapis.com/projects/806255318160/locations/global/workloadIdentityPools/als-vercel-production/providers/vercel' ||
    serviceAccount !== 'als-registrations-production@a-local-summer-registrations.iam.gserviceaccount.com' ||
    !/^[A-Za-z0-9_-]{20,150}$/.test(spreadsheetId || '')) return null;
  return { audience, serviceAccount, spreadsheetId, mode: 'production' };
}

async function request(fetcher, url, init, stage) {
  try {
    const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(8000), cache: 'no-store', redirect: 'error' });
    if (!response.ok) throw new SyncError(stage + '-' + response.status);
    return await response.json();
  } catch (error) {
    if (error instanceof SyncError) throw error;
    throw new SyncError(stage);
  }
}

// No permanent Google private key: Vercel OIDC -> Google STS -> Sheets-scoped
// service-account access token. Neither tokens nor raw API errors are logged.
export async function sheetToken(config, getOidc, fetcher = fetch) {
  let oidc;
  try { oidc = await getOidc({ audience: config.audience, signal: AbortSignal.timeout(8000) }); }
  catch { throw new SyncError('vercel-oidc'); }
  const sts = await request(fetcher, 'https://sts.googleapis.com/v1/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      audience: config.audience.replace(/^https:/, ''),
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      subject_token: oidc,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
    }),
  }, 'google-sts');
  if (typeof sts.access_token !== 'string') throw new SyncError('google-sts');
  const credentials = await request(fetcher, 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/' +
    encodeURIComponent(config.serviceAccount) + ':generateAccessToken', {
    method: 'POST', headers: { Authorization: 'Bearer ' + sts.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope: [SHEETS_SCOPE], lifetime: '900s' }),
  }, 'google-impersonation');
  if (typeof credentials.accessToken !== 'string') throw new SyncError('google-impersonation');
  return credentials.accessToken;
}

function printableDate(value) {
  return value == null ? '' : new Date(value).toISOString();
}
function toCells(row, mode) {
  const values = [
    row.registration_id, row.first_name, row.last_name, row.email, row.phone, row.country,
    Number(row.adults), Number(row.children), row.child_ages || '', row.accommodation_preference,
    row.referred_by, printableDate(row.created_at), printableDate(row.paid_at), row.payment_references,
    Number(row.paid_cents) / 100, Number(row.refunded_cents) / 100, row.payment_status,
  ];
  if (!UUID.test(row.registration_id || '') || !(mode === 'production' ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/ : /^[^\s@]+@example\.com$/i).test(row.email || '') ||
    values.some(value => typeof value !== 'string' && !Number.isFinite(value))) throw new SyncError(mode === 'production' ? 'invalid-production-record' : 'invalid-test-record');
  return values;
}

// Calculate an idempotent update for managed columns only. Manual columns R:U
// are written only as header labels on an empty spreadsheet. Never append using
// Sheets' auto-append API, overwrite an unknown ID or silently delete a family.
export function planSheetUpdate(existing, registrations, mode = 'test') {
  if (mode !== 'test' && mode !== 'production') throw new SyncError('invalid-mode');
  if (!Array.isArray(existing) || existing.length > MAX_ROWS + 1 || registrations.length > MAX_ROWS) throw new SyncError('sheet-size');
  const header = existing[0] || [];
  const blank = existing.every(row => row.every(value => value === '' || value == null));
  if (!blank && HEADERS.some((value, i) => value !== header[i])) throw new SyncError('sheet-headers');
  const rowNumbers = new Map();
  for (let i = 1; i < existing.length; i++) {
    const row = existing[i];
    const id = row[0];
    if (!id && row.every(value => value === '' || value == null)) continue;
    if (!UUID.test(id || '') || rowNumbers.has(id)) throw new SyncError('sheet-rows');
    rowNumbers.set(id, i + 1);
  }
  const data = blank ? [{ range: TAB + '!A1:U1', values: [HEADERS] }] : [];
  let next = Math.max(2, existing.length + 1);
  const seen = new Set();
  for (const reg of registrations) {
    const cells = toCells(reg, mode);
    const id = cells[0];
    if (seen.has(id)) throw new SyncError('duplicate-record');
    seen.add(id);
    const row = rowNumbers.get(id) || next++;
    if (row > MAX_ROWS + 1) throw new SyncError('sheet-size');
    if (mode !== 'production' || !rowNumbers.has(id) || cells.some((value, i) => value !== (existing[row - 1]?.[i] ?? ''))) {
      data.push({ range: TAB + '!A' + row + ':Q' + row, values: [cells] });
    }
  }
  // An existing row that vanished from the verified view needs operator review
  // (e.g. intentional test-data deletion); never leave an apparently fresh copy.
  if ([...rowNumbers.keys()].some(id => !seen.has(id))) throw new SyncError('sheet-record-missing');
  return data;
}

const CONFIRMED = `SELECT t.registration_id, t.first_name, t.last_name, t.email, t.phone, t.country,
  t.adults, t.children, array_to_string(t.child_ages, ', ') AS child_ages,
  t.accommodation_preference, t.referred_by, f.created_at, t.paid_at,
  (SELECT string_agg(p.redsys_order, ', ' ORDER BY p.redsys_order)
    FROM als.payment_attempts p WHERE p.registration_id = t.registration_id AND p.status = 'approved') AS payment_references,
  t.paid_cents, t.refunded_cents, t.payment_status
FROM als.confirmed_family_tracker t JOIN als.registrations f ON f.id = t.registration_id
JOIN als.program_settings s ON s.program = f.program
WHERE f.program = 'mallorca-2027' AND NOT s.registration_open AND s.family_capacity IS NULL
ORDER BY t.paid_at, t.registration_id LIMIT 901`;

const PRODUCTION_CONFIRMED = CONFIRMED.replace('AND NOT s.registration_open AND s.family_capacity IS NULL',
  `AND EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production')
   AND EXISTS (SELECT 1 FROM als.production_checkouts c WHERE c.registration_id = f.id)`);

export async function reconcileSheets(config, query, getOidc, fetcher = fetch) {
  const production = config.mode === 'production';
  const owner = randomUUID();
  const locked = await query(`UPDATE als.sheet_sync_lock SET owner = $1::uuid, lease_until = now() + interval '5 minutes'
    WHERE name = 'registrations' AND lease_until < now() ${production ? "AND EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production')" : ''} RETURNING name`, [owner]);
  if (locked.length !== 1) throw new SyncError('sync-busy');
  try {
    const rows = await query(production ? PRODUCTION_CONFIRMED : CONFIRMED, []);
    if (rows.length > MAX_ROWS) throw new SyncError('sheet-size');
    const token = await sheetToken(config, getOidc, fetcher);
    const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + config.spreadsheetId;
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const existing = await request(fetcher, base + '/values/' + encodeURIComponent(TAB + '!A:U') + '?valueRenderOption=UNFORMATTED_VALUE', { headers }, 'sheets-read');
    const data = planSheetUpdate(existing.values || [], rows, production ? 'production' : 'test');
    if (data.length) await request(fetcher, base + '/values:batchUpdate', {
      method: 'POST', headers, body: JSON.stringify({ valueInputOption: 'RAW', data }),
    }, 'sheets-write');
    return { count: rows.length };
  } finally {
    await query("UPDATE als.sheet_sync_lock SET owner = NULL, lease_until = '-infinity' WHERE name = 'registrations' AND owner = $1::uuid", [owner]);
  }
}

export async function syncTestSheet(paymentConfig) {
  const config = sheetsConfig();
  if (!config) throw new SyncError('sheets-config');
  const { neon } = await import('@neondatabase/serverless');
  const { getVercelOidcToken } = await import('@vercel/oidc');
  const sql = neon(paymentConfig.databaseUrl);
  return reconcileSheets(config, (statement, params) => sql.query(statement, params, {
    fetchOptions: { signal: AbortSignal.timeout(8000) },
  }), getVercelOidcToken);
}

export async function scheduleTestSheet(paymentConfig) {
  if (!sheetsConfig()) return;
  try {
    const { waitUntil } = await import('@vercel/functions');
    waitUntil(syncTestSheet(paymentConfig).catch(error => {
      // Only a safe stage label, never contact data, credentials or response bodies.
      console.warn('Test spreadsheet sync failed:', syncStage(error));
    }));
  } catch {
    console.warn('Test spreadsheet sync could not be scheduled');
  }
}

export async function syncProductionSheet(paymentConfig) {
  const config = productionSheetsConfig();
  if (!config) throw new SyncError('production-sheets-config');
  const { neon } = await import('@neondatabase/serverless');
  const { getVercelOidcToken } = await import('@vercel/oidc');
  const sql = neon(paymentConfig.databaseUrl);
  return reconcileSheets(config, (statement, params) => sql.query(statement, params, {
    fetchOptions: { signal: AbortSignal.timeout(8000) },
  }), getVercelOidcToken);
}
