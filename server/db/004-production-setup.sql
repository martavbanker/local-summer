-- PRODUCTION ONLY: local-summer-registrations-prod, after 001 and 002.
-- Never run against neon-teal-mirror (Preview). No payments or emails are sent.
-- Apply once to the new, empty production database. Any guard failure rolls back.
BEGIN;
LOCK TABLE als.program_settings, als.registrations, als.payment_attempts, als.refunds IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('als.test_email_outbox') IS NOT NULL THEN
    RAISE EXCEPTION 'Test database detected; migration refused';
  END IF;
  IF (SELECT count(*) FROM als.program_settings) <> 1 OR NOT EXISTS (
    SELECT 1 FROM als.program_settings WHERE program = 'mallorca-2027'
      AND NOT registration_open AND family_capacity IS NULL
  ) OR EXISTS (SELECT 1 FROM als.registrations)
    OR EXISTS (SELECT 1 FROM als.payment_attempts)
    OR EXISTS (SELECT 1 FROM als.refunds) THEN
    RAISE EXCEPTION 'Expected an empty, closed production database; migration refused';
  END IF;
  IF to_regclass('als.sheet_sync_lock') IS NULL THEN
    RAISE EXCEPTION 'Apply 002-sheet-sync.sql first';
  END IF;
END $$;

-- Explicit marker for the future production-only payment adapter.
CREATE TABLE als.production_environment (
  environment text PRIMARY KEY CHECK (environment = 'production')
);
INSERT INTO als.production_environment VALUES ('production');
REVOKE ALL ON als.production_environment FROM PUBLIC;

UPDATE als.program_settings SET family_capacity = 30
WHERE program = 'mallorca-2027';
-- registration_open remains false. Capacity alone does not enable checkout.
COMMIT;
