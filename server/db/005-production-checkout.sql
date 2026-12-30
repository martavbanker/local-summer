-- PRODUCTION ONLY: apply once after 004-production-setup.sql.
-- Creates reservation and verified-payment functions. Does not open registration,
-- send mail, or initiate a payment. Do not execute against Preview.
BEGIN;
LOCK TABLE als.program_settings IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF to_regclass('als.test_email_outbox') IS NOT NULL OR to_regclass('als.production_environment') IS NULL THEN
    RAISE EXCEPTION 'Production marker required; migration refused';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production')
     OR NOT EXISTS (SELECT 1 FROM als.program_settings WHERE program = 'mallorca-2027' AND NOT registration_open AND family_capacity = 30)
     OR EXISTS (SELECT 1 FROM als.registrations) OR EXISTS (SELECT 1 FROM als.payment_attempts) THEN
    RAISE EXCEPTION 'Expected the new empty, closed production database';
  END IF;
END $$;

-- A high-entropy browser checkout capability is stored only as a SHA-256 hash.
-- One reservation is created with one order. No automatic expiry or resubmission.
CREATE TABLE als.production_checkouts (
  request_hash text PRIMARY KEY CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  registration_id uuid NOT NULL UNIQUE REFERENCES als.registrations(id),
  redsys_order text NOT NULL UNIQUE REFERENCES als.payment_attempts(redsys_order),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE als.production_email_outbox (
  registration_id uuid NOT NULL REFERENCES als.registrations(id),
  kind text NOT NULL CHECK (kind IN ('family', 'internal')),
  redsys_order text NOT NULL REFERENCES als.payment_attempts(redsys_order),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'accepted', 'retryable', 'review')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_attempt_at timestamptz,
  provider_message_id text,
  failure_stage text,
  PRIMARY KEY (registration_id, kind),
  CHECK (status <> 'accepted' OR provider_message_id IS NOT NULL)
);

-- All starts serialize on the same program row. Subsequent queries in this
-- VOLATILE function see the preceding transaction's committed reservations
-- under READ COMMITTED. No browser-supplied amount or acknowledgment timestamp.
-- A replay returns the prior order only (never a second payment authorization).
CREATE FUNCTION als.reserve_production_checkout(p_hash text, p_order text, p_registration jsonb)
RETURNS TABLE(result text, order_reference text)
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, als AS $$
DECLARE
  settings als.program_settings%ROWTYPE;
  existing_order text;
  family_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production') THEN
    RAISE EXCEPTION 'Production database required';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'READ COMMITTED required';
  END IF;
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_order IS NULL OR p_order !~ '^[0-9]{12}$' THEN
    RAISE EXCEPTION 'Invalid checkout identifiers';
  END IF;
  SELECT * INTO settings FROM als.program_settings WHERE program = 'mallorca-2027' FOR UPDATE;
  SELECT c.redsys_order INTO existing_order FROM als.production_checkouts c WHERE c.request_hash = p_hash;
  IF FOUND THEN RETURN QUERY SELECT 'existing'::text, existing_order; RETURN; END IF;
  IF settings.registration_open IS DISTINCT FROM true OR settings.family_capacity IS NULL THEN
    RETURN QUERY SELECT 'closed'::text, NULL::text; RETURN;
  END IF;
  -- Deliberately conservative: any checkout, even a declined/abandoned one,
  -- holds its slot until a future bank-reconciled release procedure is available.
  IF EXISTS (SELECT 1 FROM als.registrations f WHERE f.program = settings.program AND
    (lower(btrim(f.email)) = lower(btrim(p_registration->>'email')) OR f.phone = p_registration->>'phone')) THEN
    RETURN QUERY SELECT 'duplicate'::text, NULL::text; RETURN;
  END IF;
  IF (SELECT count(*) FROM als.registrations f WHERE f.program = settings.program) >= settings.family_capacity THEN
    RETURN QUERY SELECT 'full'::text, NULL::text; RETURN;
  END IF;
  INSERT INTO als.registrations (program, first_name, last_name, email, phone, country, adults, children,
    child_ages, accommodation_preference, referred_by, comments, terms_version, terms_sha256,
    terms_accepted_at, privacy_version, privacy_sha256, privacy_acknowledged_at)
  VALUES (settings.program, p_registration->>'firstName', p_registration->>'lastName', p_registration->>'email',
    p_registration->>'phone', p_registration->>'country', (p_registration->>'adults')::smallint,
    (p_registration->>'children')::smallint, ARRAY(SELECT value::smallint FROM jsonb_array_elements_text(p_registration->'ages')),
    p_registration->>'accommodation', p_registration->>'referredBy', p_registration->>'comments',
    p_registration->>'termsVersion', p_registration->>'termsSha256', now(),
    p_registration->>'privacyVersion', p_registration->>'privacySha256', now()) RETURNING id INTO family_id;
  INSERT INTO als.payment_attempts (redsys_order, registration_id, amount_cents, currency) VALUES (p_order, family_id, 200000, '978');
  INSERT INTO als.production_checkouts (request_hash, registration_id, redsys_order) VALUES (p_hash, family_id, p_order);
  RETURN QUERY SELECT 'created'::text, p_order;
END $$;

-- Only call after server-side verification of the signed Redsys message.
-- The payment update and email jobs commit together. Approval is irreversible
-- here; refunds are reconciled via the separate refund ledger.
CREATE FUNCTION als.apply_production_notification(p_order text, p_status text, p_response text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, als AS $$
DECLARE
  family_id uuid;
  payment_status text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM als.production_environment WHERE environment = 'production') THEN
    RAISE EXCEPTION 'Production database required';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('approved', 'declined', 'cancelled') OR p_response IS NULL OR p_response !~ '^[0-9]{4}$'
     OR (p_status = 'approved') IS DISTINCT FROM (p_response ~ '^00[0-9]{2}$')
     OR (p_status = 'cancelled') IS DISTINCT FROM (p_response = '9915') THEN
    RAISE EXCEPTION 'Invalid verified result';
  END IF;
  UPDATE als.payment_attempts AS p SET
    status = CASE WHEN p.status = 'approved' THEN p.status ELSE p_status END,
    response_code = CASE WHEN p.status = 'approved' THEN p.response_code ELSE p_response END,
    verified_at = CASE WHEN p.status = 'approved' OR (p.status = p_status AND p.response_code = p_response AND p.verified_at IS NOT NULL) THEN p.verified_at ELSE now() END,
    approved_at = CASE WHEN p.status = 'approved' THEN p.approved_at WHEN p_status = 'approved' THEN now() ELSE NULL END
  FROM als.production_checkouts c
  WHERE c.redsys_order = p_order AND p.redsys_order = p_order AND p.registration_id = c.registration_id
    AND p.amount_cents = 200000 AND p.currency = '978'
  RETURNING p.registration_id, p.status INTO family_id, payment_status;
  IF NOT FOUND THEN RETURN false; END IF;
  IF payment_status = 'approved' THEN
    INSERT INTO als.production_email_outbox (registration_id, kind, redsys_order)
    SELECT family_id, k.kind, p_order FROM (VALUES ('family'), ('internal')) AS k(kind)
    ON CONFLICT (registration_id, kind) DO NOTHING;
  END IF;
  RETURN true;
END $$;

REVOKE ALL ON als.production_checkouts, als.production_email_outbox FROM PUBLIC;
REVOKE ALL ON FUNCTION als.reserve_production_checkout(text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION als.apply_production_notification(text, text, text) FROM PUBLIC;
COMMIT;
