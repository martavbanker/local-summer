-- Test database: serialize spreadsheet reconciliation across Vercel functions.
-- No data is sent to Google by this migration.
BEGIN;
CREATE TABLE IF NOT EXISTS als.sheet_sync_lock (
  name text PRIMARY KEY,
  owner uuid,
  lease_until timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO als.sheet_sync_lock (name) VALUES ('registrations')
ON CONFLICT (name) DO NOTHING;
REVOKE ALL ON als.sheet_sync_lock FROM PUBLIC;
COMMIT;
