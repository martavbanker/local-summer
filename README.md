# A Local Summer website

React / TypeScript / Vite, deployed on Vercel. The home page and `/register` are separate HTML entry points.

## Local development

Install dependencies with `npm install`, then run `npm run dev`. `npm run build` builds the frontend; `npm run lint` type-checks it. `npm run test:payments` runs the isolated Node tests. The payment API needs a Vercel Preview deployment (it is deliberately unavailable in local Vite and in production).

## Redsys sandbox (Phase 1)

The test flow is intentionally unavailable on production, even if a test flag is accidentally configured there. It only uses the Redsys test gateway and HMAC_SHA256_V1 as instructed by CaixaBank. The separate production payment adapter exists but is hard-locked closed; no live payment or real family registration is currently enabled. The former Stripe link is no longer used. Do not copy passwords or keys into source or commit `.env` files.

### Configure a test preview

1. Create a separate test branch and Vercel Preview deployment, leaving the current production deployment unchanged. Use a stable HTTPS preview hostname (without a trailing slash). It must be reachable by Redsys's notification server; if Vercel Deployment Protection blocks requests, configure an isolated publicly reachable preview or a supported narrow callback exception. Do not expose a Vercel bypass secret in the payment form. The test form is gated by a separate private access code and accepts only example.com emails. Do not use any real family details.
2. Connect a dedicated Neon PostgreSQL project in Frankfurt to Vercel Preview only, with sensitive credentials and automatic deployment branching off. In its SQL Editor, run `server/db/001-registration.sql` once on the new empty database. The sandbox stores only fictitious registration details, document acknowledgments and test payment attempts. The former Upstash-only test orders are not migrated and will expire under their original retention policy. No actual family data or payment card details should be entered. Optional sandbox emails are sent only to the configured business test inbox.
3. Set the following environment variables in the Vercel project for Preview only (not Production), then redeploy:

| Variable | Value |
| --- | --- |
| `REDSYS_TEST_ENABLED` | `true` |
| `REDSYS_MERCHANT_CODE` | Merchant code from CaixaBank's test email |
| `REDSYS_TERMINAL` | Terminal from test email |
| `REDSYS_SECRET_KEY` | Test encryption key from email (server only) |
| `REDSYS_APP_ORIGIN` | Exact stable preview origin, e.g. `https://your-preview.vercel.app` |
| `REDSYS_TEST_ACCESS_CODE` | Your own random secret, at least 16 characters, not the bank portal password |
| `DATABASE_URL` | Automatically added by Neon to Vercel Preview; server-only pooled PostgreSQL connection with TLS |

4. Open `/register` on the preview. Enter fictitious contact and family details (including ages on June 20, 2027), optionally select accommodation and enter fictitious referral/comments, open the terms and privacy PDFs, tick both required test checkboxes and enter your private test access code. Submit, and enter the bank's accepted test card on Redsys (not on this website). The simulated amount is €2,000. The separate signed server-to-server notification must arrive before the browser shows verified payment. A redirect alone never marks a payment successful.
5. Repeat with the declined test card and with a cancelled/abandoned checkout. Verify order references in Redsys administration. On an abandoned checkout, the test record stays pending until a signed result arrives or an operator cleans up the test data. Also verify duplicate notifications do not change a successful result, and that tampered signatures or wrong amount/currency/merchant are rejected. The callback is `/api/redsys?action=notify` (POST). Check its delivery in Redsys if the result remains pending.
6. Once these end-to-end tests pass, contact CaixaBank as requested to obtain production access. Do not enable actual payment until the remaining production tasks are implemented and tested.

## Terms and privacy (before launch)

The approved Summer 2027 T&C PDF is included at `public/documents/terms-and-conditions-2027-v4.pdf`, linked from both footers and the sandbox checkout. `shared/terms.mjs` defines its version, URL and SHA-256 checksum for both the browser and server. When updating the terms, add a PDF at a new versioned URL, preserve previous PDFs, and update the shared version and checksum. The tests verify the checksum and reject missing, stale or unchecked acceptance before checkout. No extra Vercel environment variable is needed for the footer link. The sandbox records test acceptance with its document version, checksum and server timestamp in the isolated test database; it is NOT a real agreement. The privacy policy supplied for legal review is included at `public/documents/privacy-policy-2026-12-27-v1.pdf` and linked from the footer, waitlist and sandbox checkout. `shared/privacy.mjs` stores its version, URL and checksum. The checkout requires a separate privacy acknowledgment (not blanket consent), verifies the current version and stores the server timestamp and checksum as test-only records. The waitlist explains the requested Summer 2027 updates and includes the notice version with the existing Formspree submission; this does not add a marketing consent checkbox or change MailerLite subscriptions. Before production, finalize legal review, provider agreements, retention and transfer arrangements, tracking disclosures, legal notice, and durable agreement/acknowledgment records tied to actual registrations. Photography and WhatsApp permissions remain separate future onboarding tasks. Never collect actual customer data in this preview.

## Production blockers

Production checkout remains intentionally locked. The production-only HMAC_SHA256_V1 adapter, transaction primitives, and form are implemented, but not live-tested. Before opening, complete and test capacity concurrency, duplicate safeguards, versioned acceptance, privacy safeguards, confirmation email and Sheets reconciliation, refunds and safe slot release, anti-abuse limits, and controlled real-payment testing. Confirm international cards and charges with CaixaBank. The current €2,000 test amount is fixed; a referral discount needs a validated server-side eligibility or refund flow before it can affect checkout.

### Production configuration (keep registration closed)

CaixaBank confirmed production merchant code `372155960`, terminal `1`, currency `978` (EUR), SHA-256 signing. Configure only in Vercel Production: `REDSYS_PROD_MERCHANT_CODE`, `REDSYS_PROD_TERMINAL`, `REDSYS_PROD_SECRET_KEY`, `REDSYS_PROD_APP_ORIGIN` (`https://www.alocalsummer.com`) and `REDSYS_PROD_ENABLED=false`. Never commit the secret key. The production endpoint consumes these values, but checkout is hard-locked closed until launch readiness is established.

Use the separate Neon project `local-summer-registrations-prod`, connected only to Production. After applying `001-registration.sql` and `002-sheet-sync.sql`, apply `004-production-setup.sql` once in that project's SQL Editor. Do not apply `003-email-outbox.sql` (Preview only) to production. The new migration marks the database as production and sets the agreed initial capacity of 30 families while leaving registration closed. It refuses nonempty databases, databases with the test email outbox, and databases without the sheet-sync migration. Verify the selected Neon project before running it: an empty database without a test outbox cannot otherwise be identified conclusively. Verify afterwards:

```sql
SELECT program, registration_open, family_capacity FROM als.program_settings;
SELECT environment FROM als.production_environment;
```

Expected: `mallorca-2027`, `false`, `30`; environment `production`. Capacity enforcement is not implemented yet; do not open registration or change the Vercel flag until it is implemented and tested alongside the remaining launch prerequisites.

### Production checkout database and API (launch locked)

After `004-production-setup.sql` has been verified, apply `005-production-checkout.sql` on `local-summer-registrations-prod` only. It adds a production checkout ledger, atomic reservation function, and an approval function that creates durable, unique family/internal email jobs in the same transaction. It refuses to install on a test or nonempty database or while registration is open. No payment or email is triggered by the migration. The existing Preview email token has been revoked to free up the MailerSend Free plan's single token slot. The separate Production-only variables `MAILERSEND_API_KEY`, `MAILERSEND_PROD_FROM`, `MAILERSEND_PROD_RECIPIENT` are configured; both sender and internal recipient are `info@alocalsummer.com`. The production reconciliation module uses these values only in Production.

The reservation function serializes on the program settings row, stores only a hashed checkout capability, and rejects duplicate email or phone and reservations beyond the configured capacity. Until a bank-reconciled release procedure is implemented, all created registrations, even declined or incomplete, count toward capacity. Replayed capabilities return the original order, not a second authorization. Production must not serve another payment form for an existing reservation. The verified-payment function must only be invoked after signature/amount/currency/merchant/terminal validation by server code; it never reverses an approved payment and seeds at most two email jobs per family. The separate `/api/redsys-production` endpoint uses these functions. The default `PRODUCTION_CHECKOUT_READY = false` in `server/redsys-production.mjs` blocks checkout even if the Vercel flag and database setting are accidentally turned on. A valid signed bank notification and capability-bound status lookup remain available independently of the flag; neither can create a checkout. The browser stores only an opaque random capability in session storage before starting a checkout. Production email and Sheet processing are connected, tested with mocked transports, and still need verification on a production deployment. Local Node tests do not execute PostgreSQL; validate the migration and concurrent reservation behavior against PostgreSQL before launch (use an isolated disposable database, not production). Remaining work includes checkout/API/UI, anti-abuse controls, bank reconciliation and safe slot release, production Sheets/email processing and retries, controlled payment testing, least-privilege database access, and operational/legal review.

After installing, verify with read-only checks:

```sql
SELECT program, registration_open, family_capacity FROM als.program_settings;
SELECT to_regclass('als.production_checkouts') AS checkout_table,
       to_regclass('als.production_email_outbox') AS email_table,
       to_regprocedure('als.reserve_production_checkout(text,text,jsonb)') AS reservation_function,
       to_regprocedure('als.apply_production_notification(text,text,text)') AS notification_function;
```

### Permanent data store (Neon test integration)

New test orders use Neon as the sole source of truth. The former Upstash sandbox is left untouched; its older records and browser status tokens are not compatible with this new flow. For production, provision a separate managed PostgreSQL project in an EU region, with a plan supporting scheduled backups and protected production branches. Never clone real family records into Preview deployments. The initial schema is `server/db/001-registration.sql`. It is not executed during builds. The test API requires the Preview-only `DATABASE_URL` and uses the Neon serverless driver with parameterized SQL. One atomic SQL statement creates both the registration and payment attempt before returning the checkout request. Verified callbacks update the payment atomically; duplicate callbacks preserve verified approval. The test status token is bound to the order and private test access code, and rotations invalidate old status tokens. Registration remains closed by default, with no capacity selected; the test adapter permits only that closed configuration. No real data, card numbers, CVVs, medical records or raw payment gateway payloads belong in this test database. Remove fictitious records when the test project is no longer needed. Production checkout remains hard-locked closed.

After deploying to the test branch, repeat the approved, declined and cancelled Redsys tests using fictitious data. In Neon SQL Editor (test database), verify with these read-only queries:

```sql
SELECT redsys_order, status, response_code, amount_cents, verified_at
FROM als.payment_attempts ORDER BY created_at DESC;

SELECT registration_id, first_name, last_name, email, paid_cents, payment_status
FROM als.confirmed_family_tracker ORDER BY paid_at DESC;
```

Only approved test orders should appear in the confirmed view (including later reconciled refunds). Local automated tests mock the SQL transport; a real Vercel Preview/Neon test is required to verify the driver, schema and actual callback delivery.


The private `als.confirmed_family_tracker` view is the proposed source for a restricted Google Sheets tracker for Marta and Pilar: it includes verified paid registrations and reconciled refunds, and flags unexpected multiple successful payments. A spreadsheet is a read-only copy of payment data, not the source of truth. Keep manually managed camp and accommodation booking statuses separately keyed by `registration_id`, so future sync does not overwrite them. The Preview-only spreadsheet connection is described below. The Preview-only transactional email integration is described below. Future work: create environment-specific least-privilege production database roles and production adapter; implement transactional capacity/idempotency and refund reconciliation; configure a durable scheduled production spreadsheet reconciliation; add transactional emails; confirm data handling/retention, test backup restoration and approve production launch. Do not enable payments until all of these are tested.

### Google Sheets tracker (Preview only)

Use a separate private spreadsheet named A Local Summer – Family Registrations TEST with a blank tab named `Registrations`. Keep access Restricted and share only with authorized team members and the dedicated test Google service account as Editor. No Drive-wide access or permanent private key is required. Do not disable Google's service-account-key security policy.

- In Google Cloud, enable the Sheets API, IAM Service Account Credentials API, Security Token Service API and IAM API.
- Create a dedicated test service account (`als-registrations-test`) with no general project roles. Share only the test spreadsheet with its email.
- Configure a Workload Identity Federation OIDC provider with Vercel's team issuer, Google default audience, mapping `google.subject=assertion.sub`, and exact condition `assertion.sub == 'owner:local-summer:project:local-summer:environment:preview'` (adjust for the actual Vercel team slug only). Grant this exact subject Workload Identity User on the test service account, not the entire pool.
- On the isolated Neon test database, run `server/db/002-sheet-sync.sql` once. The lease serializes reconciliation across function instances; it contains no registration data.
- Add Preview-only, `test`-branch Vercel environment variables:

| Variable | Value |
| --- | --- |
| `GCP_AUDIENCE` | Google provider's canonical HTTPS audience URL (project number, pool ID and provider ID) |
| `GCP_SERVICE_ACCOUNT_EMAIL` | Dedicated test service account email |
| `GOOGLE_SHEETS_ID` | Test spreadsheet ID, not its URL |

Vercel OIDC supplies a temporary subject token; Google STS and IAM Credentials supply a short-lived access token scoped to Sheets. No token, family record, or raw provider error is logged. The read-only Neon source is `als.confirmed_family_tracker`, joined to payment references and registration date. Only fictitious example.com contacts are exported; optional free-text registration comments stay in Neon. Payment and refund amounts are numeric EUR. Use RAW input to avoid interpreting family details as formulas. The first manual sync creates all headers even if there are no verified payments. Later syncs update A:Q by registration ID and never write manual R:U cells. Do not rename/reorder headers, edit registration IDs, delete rows, or sort partial ranges; use filter views for sorting. Keep the spreadsheet under 900 records until a larger batching strategy is implemented. If a previously exported record disappears from the database, reconciliation stops for operator review rather than silently deleting a manually annotated row.

Test: after deployment, open the stable Preview registration page, enter the test access code and click Sync test spreadsheet without paying. Verify the headers and expected zero approved rows if no test payment has been authorized in Neon. After a successful signed Redsys notification, the backend schedules a best-effort background reconciliation; payment verification is never contingent on the Sheets API. Repeat the manual sync to recover from temporary failure or a concurrent sync. Check that the same ID appears only once and a manual note survives repeated sync. Declined, cancelled and pending orders never appear in the confirmed view. Check Vercel logs for safe stage labels if auth or sync fails. Tests mock Google and Neon; a real Vercel/Google exchange must be verified. No automatic retry schedule runs in Preview; production must use separate restricted credentials and a durable scheduled retry/reconciliation before launch. The Google Sheet is not a payment ledger or a backup.


### MailerSend transactional email (Preview only)

Use a domain-scoped token on the verified temporary MailerSend test domain with
only Email permission. Keep the token secret; add these variables only to
Vercel Preview for the test branch. Delete any unneeded general Preview copies.

| Variable | Value |
| --- | --- |
| `MAILERSEND_API_KEY` | Test domain API token (sensitive) |
| `MAILERSEND_TEST_FROM` | hello@ followed by the exact verified test domain ending in mlsender.net |
| `MAILERSEND_TEST_RECIPIENT` | info@alocalsummer.com |

Apply `server/db/003-email-outbox.sql` once to the isolated Neon test database.
It adds an email delivery ledger; it sends no mail. The API only accepts the
test sender domain and fixed business recipient, uses no customer email or
family details in messages, and labels all messages TEST. The test form's
**Send demo emails** action sends two examples once (family confirmation and
internal notice) without payment or creating any registration. Enter the test
access code and click this button after deploying. A subsequent click does not
resend accepted demo messages. **Sync verified payment emails** processes up
to two outstanding email jobs per click; only verified paid family records
are eligible. Signed payment approval also schedules the same reconciliation.
Duplicate callbacks and concurrent attempts cannot claim the same job twice.

An accepted job records MailerSend's message ID, not proof of inbox delivery.
Explicit provider rejections can be retried after correcting the cause and
waiting one minute. Ambiguous responses, network failures, or interrupted
sending jobs require manual review in MailerSend before any resend to avoid
duplicates. Do not reset jobs blindly. Inspect the ledger using:

```sql
SELECT job_key, kind, status, attempts, failure_stage, last_attempt_at
FROM als.test_email_outbox ORDER BY job_key;
```

No automatic retries are scheduled in Preview. For production, verify the real
sending domain without disrupting existing DNS, approve the sender account,
use separate credentials and production outbox, create the email jobs durably
with verified payments, implement scheduled reconciliation and delivery checks,
and obtain approval for the final customer-facing email copy. Do not enable
live payments solely because demo email delivery works.


### Production reconciliation (no checkout required)

Production Sheets uses the verified, dedicated `als-registrations-production` Google service account and production workload identity pool, with the restricted 2027 spreadsheet ID in `GOOGLE_SHEETS_ID`. It requires the production database marker before accessing Google and only selects confirmed registrations tied to production checkout records. Sheets updates use RAW values, preserve manual columns, and avoid re-writing unchanged rows. The production email worker uses only verified, fully paid production records, the approved sender `info@alocalsummer.com`, and sends the family confirmation to the recorded family email and a minimal internal notice to `MAILERSEND_PROD_RECIPIENT`. Job rows are generated in the same DB transaction as verified approval, and claimed atomically. Known provider rejections are retried up to five times; ambiguous or interrupted sends need manual review. A provider acceptance is not a delivery receipt. Review final customer-facing email copy before launch. The revoked Preview test token cannot send mail and must not be replaced with the production token in Preview.

Set a strong random `CRON_SECRET` in Vercel **Production only**, Sensitive, at least 32 characters. On macOS, `openssl rand -hex 32 | pbcopy` copies a random secret without displaying it; paste directly into Vercel, not chat or Git. `vercel.json` triggers authenticated `/api/production-reconcile` every 15 minutes on Production. It reconciles even with checkout disabled, so the first successful scheduled run can initialize the blank production Sheet. Verified callbacks also schedule best-effort reconciliation; processing failures never roll back a payment. Cron responses contain aggregate counts only. Check Vercel execution logs and the private sheet; no customer details should be logged. Inspect unresolved email jobs in Neon via the status, attempts, failure_stage and order columns of `als.production_email_outbox`; never blindly reset a sending/review job. No scheduled production execution will be verified until deployed with the secret configured. Cron Jobs are a legacy Vercel feature; migrate to Schedules if required by Vercel later.

### Controlled €1 production trial

Do not open normal registration. Keep `PRODUCTION_CHECKOUT_READY = false`,
`REDSYS_PROD_ENABLED=false` and `als.program_settings.registration_open=false`.
Before deployment, apply `server/db/006-live-trial.sql` to the closed **production**
Neon database only and add a blank `Live trial` tab in the restricted production
spreadsheet. Leave the existing `Registrations` tab intact. Add these sensitive
Production-only variables (no Preview values):

| Variable | Value |
| --- | --- |
| `REDSYS_TRIAL_ACCESS_CODE` | Separate 64-character random hex secret (`openssl rand -hex 32` piped to `pbcopy`) |
| `REDSYS_TRIAL_ENABLED` | `false` until production deployment, bank/amount confirmation and owner authorization; then `true` for the private trial only |

With the owner’s approval, deploy the closed application to the canonical production
origin. Verify the public registration remains closed and cron initializes the
production sheet. Confirm CaixaBank supports the €1 real charge and check refund
procedure/fees. Enable the trial only when ready and redeploy. Visit
`https://www.alocalsummer.com/register?trial=1` in the same browser tab throughout.
The access code, explicit consent and one-record database limit prevent a second
trial checkout. The amount is fixed at 100 EUR cents on the server. Pay personally
on the real Redsys page. Do not retry or clear the trial record after an uncertain
result: first reconcile the original order in the merchant portal. The browser
stores only a random status capability, not card details or the private code.

After returning, click Check trial status. Confirm `approved`, one row in the
`Live trial` tab, and two explicitly labeled trial emails delivered to the business
inbox. Background processing and cron retry known failures. No trial family record
or capacity slot is created. Disable `REDSYS_TRIAL_ENABLED` and redeploy; the
signed callback and status remain available in case of delayed responses. If a
refund is desired, perform it manually through the merchant portal against the
original €1 transaction and retain the reference; this trial ledger reports the
verified original payment rather than refund status.

This tests the real gateway, database connection, Google service account and
MailerSend sender, not the complete €2,000 registration/reservation workflow.
Local tests simulate integrations; successful production payment, database SQL
integration/concurrency checks and delivery verification remain outstanding.
