-- Preview-only email delivery ledger. No email is sent by running this migration.
BEGIN;
CREATE TABLE IF NOT EXISTS als.test_email_outbox (
  job_key text PRIMARY KEY,
  registration_id uuid REFERENCES als.registrations(id),
  redsys_order text REFERENCES als.payment_attempts(redsys_order),
  kind text NOT NULL CHECK (kind IN ('family', 'internal')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'accepted', 'retryable', 'review')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_attempt_at timestamptz,
  provider_message_id text,
  failure_stage text,
  CHECK ((registration_id IS NULL AND redsys_order IS NULL AND job_key = 'demo:' || kind)
    OR (registration_id IS NOT NULL AND redsys_order IS NOT NULL AND job_key = 'registration:' || registration_id::text || ':' || kind)),
  CHECK (status <> 'accepted' OR provider_message_id IS NOT NULL)
);
REVOKE ALL ON als.test_email_outbox FROM PUBLIC;
COMMIT;
