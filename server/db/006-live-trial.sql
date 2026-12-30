-- PRODUCTION ONLY. One private €1 real-payment trial; never a family registration.
-- No payment or emails are initiated by this migration.
BEGIN;
LOCK TABLE als.program_settings IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production')
     OR to_regclass('als.test_email_outbox') IS NOT NULL
     OR NOT EXISTS (SELECT 1 FROM als.program_settings WHERE program = 'mallorca-2027' AND NOT registration_open)
     OR to_regclass('als.production_checkouts') IS NULL THEN
    RAISE EXCEPTION 'Closed production database required';
  END IF;
END $$;
CREATE TABLE als.production_trial (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  request_hash text NOT NULL UNIQUE CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  redsys_order text NOT NULL UNIQUE CHECK (redsys_order ~ '^0001[0-9]{8}$'),
  amount_cents integer NOT NULL DEFAULT 100 CHECK (amount_cents = 100),
  currency text NOT NULL DEFAULT '978' CHECK (currency = '978'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined','cancelled')),
  response_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  sheet_synced_at timestamptz
);
CREATE TABLE als.production_trial_email (
  kind text PRIMARY KEY CHECK (kind IN ('family','internal')),
  redsys_order text NOT NULL REFERENCES als.production_trial(redsys_order),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','accepted','retryable','review')),
  attempts integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz,
  provider_message_id text,
  failure_stage text
);
REVOKE ALL ON als.production_trial, als.production_trial_email FROM PUBLIC;
COMMIT;
