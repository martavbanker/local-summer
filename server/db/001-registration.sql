-- Initial PostgreSQL schema. Apply manually to a NEW, isolated database.
-- No customer data, credentials, or live payment configuration in this file.
-- Payment endpoints must use transactions and verified Redsys notifications;
-- this migration alone does not enable checkout or implement those endpoints.
BEGIN;

CREATE SCHEMA als;
REVOKE ALL ON SCHEMA als FROM PUBLIC;

CREATE TABLE als.program_settings (
  program text PRIMARY KEY,
  registration_open boolean NOT NULL DEFAULT false,
  family_capacity integer CHECK (family_capacity > 0)
);
-- Fail closed until Marta and Pilar confirm the capacity and approve launch.
INSERT INTO als.program_settings (program) VALUES ('mallorca-2027');

CREATE TABLE als.registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program text NOT NULL REFERENCES als.program_settings(program),
  created_at timestamptz NOT NULL DEFAULT now(),
  first_name text NOT NULL CHECK (char_length(btrim(first_name)) BETWEEN 1 AND 80),
  last_name text NOT NULL CHECK (char_length(btrim(last_name)) BETWEEN 1 AND 80),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 120),
  phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  country text NOT NULL CHECK (char_length(btrim(country)) BETWEEN 1 AND 80),
  adults smallint NOT NULL CHECK (adults BETWEEN 1 AND 10),
  children smallint NOT NULL CHECK (children BETWEEN 0 AND 10),
  child_ages smallint[] NOT NULL CHECK (cardinality(child_ages) = children AND array_position(child_ages, NULL) IS NULL AND 0 <= ALL(child_ages) AND 17 >= ALL(child_ages)),
  accommodation_preference text NOT NULL DEFAULT '' CHECK (accommodation_preference IN ('', 'apartment', 'suite', 'villa', 'independent')),
  referred_by text NOT NULL DEFAULT '' CHECK (char_length(referred_by) <= 160),
  comments text NOT NULL DEFAULT '' CHECK (char_length(comments) <= 500),
  terms_version text NOT NULL CHECK (char_length(terms_version) > 0),
  terms_sha256 text NOT NULL CHECK (terms_sha256 ~ '^[0-9a-f]{64}$'),
  terms_accepted_at timestamptz NOT NULL,
  privacy_version text NOT NULL CHECK (char_length(privacy_version) > 0),
  privacy_sha256 text NOT NULL CHECK (privacy_sha256 ~ '^[0-9a-f]{64}$'),
  privacy_acknowledged_at timestamptz NOT NULL
);
-- Lookup for duplicate-registration checks; not unique because an operator may
-- need to resolve multiple legitimate family registrations using one email.
CREATE INDEX registration_contact_lookup ON als.registrations(program, lower(btrim(email)));

CREATE TABLE als.payment_attempts (
  redsys_order text PRIMARY KEY CHECK (redsys_order ~ '^[0-9]{12}$'),
  registration_id uuid NOT NULL REFERENCES als.registrations(id),
  amount_cents integer NOT NULL CHECK (amount_cents = 200000),
  currency text NOT NULL CHECK (currency = '978'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'cancelled')),
  response_code text CHECK (response_code ~ '^[0-9]{4}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  approved_at timestamptz,
  CHECK (status <> 'approved' OR (approved_at IS NOT NULL AND verified_at IS NOT NULL AND response_code IS NOT NULL AND response_code ~ '^00[0-9]{2}$')),
  CHECK (status = 'approved' OR approved_at IS NULL)
);
CREATE INDEX payment_registration_lookup ON als.payment_attempts(registration_id);
-- An ambiguous/incomplete attempt must be reconciled, not automatically retried.
CREATE UNIQUE INDEX one_pending_attempt_per_registration ON als.payment_attempts(registration_id) WHERE status = 'pending';

-- Refunds are entered ONLY after the bank confirms the refund. The future
-- reconciliation service must lock the payment and check the cumulative amount.
CREATE TABLE als.refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  redsys_order text NOT NULL REFERENCES als.payment_attempts(redsys_order),
  refund_reference text NOT NULL UNIQUE,
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 200000),
  refunded_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

-- Operational tracker: only registrations with a verified successful payment.
-- Keep this private. Amounts are cents to avoid rounding errors. Manual camp
-- and housing statuses belong in a separate tracker keyed by registration_id.
CREATE VIEW als.confirmed_family_tracker AS
WITH paid AS (
  SELECT registration_id, min(approved_at) AS paid_at, sum(amount_cents) AS paid_cents,
         count(*) AS successful_payments
  FROM als.payment_attempts WHERE status = 'approved' GROUP BY registration_id
), returned AS (
  SELECT p.registration_id, sum(r.amount_cents) AS refunded_cents
  FROM als.refunds r JOIN als.payment_attempts p USING (redsys_order)
  WHERE p.status = 'approved' GROUP BY p.registration_id
)
SELECT f.id AS registration_id, f.first_name, f.last_name, f.email, f.phone, f.country,
       f.adults, f.children, f.child_ages, f.accommodation_preference, f.referred_by,
       p.paid_at, p.paid_cents, coalesce(r.refunded_cents, 0) AS refunded_cents,
       CASE WHEN p.successful_payments > 1 OR coalesce(r.refunded_cents, 0) > p.paid_cents THEN 'needs_review'
            WHEN coalesce(r.refunded_cents, 0) = p.paid_cents THEN 'refunded'
            WHEN coalesce(r.refunded_cents, 0) > 0 THEN 'partially_refunded'
            ELSE 'paid' END AS payment_status
FROM als.registrations f JOIN paid p ON p.registration_id = f.id
LEFT JOIN returned r ON r.registration_id = f.id;

REVOKE ALL ON ALL TABLES IN SCHEMA als FROM PUBLIC;
COMMIT;
