# A Local Summer website

React / TypeScript / Vite, deployed on Vercel. The home page and `/register` are separate HTML entry points.

## Local development

Install dependencies with `npm install`, then run `npm run dev`. `npm run build` builds the frontend; `npm run lint` type-checks it. `npm run test:payments` runs the isolated Node tests. The payment API needs a Vercel Preview deployment (it is deliberately unavailable in local Vite and in production).

## Redsys sandbox (Phase 1)

The test flow is intentionally unavailable on production, even if a test flag is accidentally configured there. It only uses the Redsys test gateway and HMAC_SHA256_V1 as instructed by CaixaBank. There is no live gateway, production signing, or real family registration yet. The former Stripe link is no longer used. Do not copy passwords or keys into source or commit `.env` files.

### Configure a test preview

1. Create a separate test branch and Vercel Preview deployment, leaving the current production deployment unchanged. Use a stable HTTPS preview hostname (without a trailing slash). It must be reachable by Redsys's notification server; if Vercel Deployment Protection blocks requests, configure an isolated publicly reachable preview or a supported narrow callback exception. Do not expose a Vercel bypass secret in the payment form. The test form is gated by a separate private access code and accepts only example.com emails. Do not use any real family details.
2. Connect a dedicated Neon PostgreSQL project in Frankfurt to Vercel Preview only, with sensitive credentials and automatic deployment branching off. In its SQL Editor, run `server/db/001-registration.sql` once on the new empty database. The sandbox stores only fictitious registration details, document acknowledgments and test payment attempts. The former Upstash-only test orders are not migrated and will expire under their original retention policy. No actual family data or payment card details should be entered. No email is sent in the sandbox.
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

Production payment functionality is intentionally not implemented. Add HMAC_SHA512_V2 signing and verification against actual production credentials, durable transactional registration records, capacity and duplicate payment controls, versioned agreement acceptance, proper privacy safeguards, confirmation emails, refund and reconciliation workflows, rate limiting, and controlled real-payment testing. Confirm international cards and charges with CaixaBank. The current €2,000 test amount is fixed; a referral discount needs a validated server-side eligibility or refund flow before it can affect checkout.

### Permanent data store (Neon test integration)

New test orders use Neon as the sole source of truth. The former Upstash sandbox is left untouched; its older records and browser status tokens are not compatible with this new flow. For production, provision a separate managed PostgreSQL project in an EU region, with a plan supporting scheduled backups and protected production branches. Never clone real family records into Preview deployments. The initial schema is `server/db/001-registration.sql`. It is not executed during builds. The test API requires the Preview-only `DATABASE_URL` and uses the Neon serverless driver with parameterized SQL. One atomic SQL statement creates both the registration and payment attempt before returning the checkout request. Verified callbacks update the payment atomically; duplicate callbacks preserve verified approval. The test status token is bound to the order and private test access code, and rotations invalidate old status tokens. Registration remains closed by default, with no capacity selected; the test adapter permits only that closed configuration. No real data, card numbers, CVVs, medical records or raw payment gateway payloads belong in this test database. Remove fictitious records when the test project is no longer needed. No production checkout is implemented.

After deploying to the test branch, repeat the approved, declined and cancelled Redsys tests using fictitious data. In Neon SQL Editor (test database), verify with these read-only queries:

```sql
SELECT redsys_order, status, response_code, amount_cents, verified_at
FROM als.payment_attempts ORDER BY created_at DESC;

SELECT registration_id, first_name, last_name, email, paid_cents, payment_status
FROM als.confirmed_family_tracker ORDER BY paid_at DESC;
```

Only approved test orders should appear in the confirmed view (including later reconciled refunds). Local automated tests mock the SQL transport; a real Vercel Preview/Neon test is required to verify the driver, schema and actual callback delivery.


The private `als.confirmed_family_tracker` view is the proposed source for a restricted Google Sheets tracker for Marta and Pilar: it includes verified paid registrations and reconciled refunds, and flags unexpected multiple successful payments. A spreadsheet is a read-only copy of payment data, not the source of truth. Keep manually managed camp and accommodation booking statuses separately keyed by `registration_id`, so future sync does not overwrite them. No spreadsheet connection or email sending is configured yet. Future work: create environment-specific least-privilege production database roles and production adapter; implement transactional capacity/idempotency and refund reconciliation; implement retryable one-way Sheet sync with separate test sheet; add transactional emails; confirm data handling/retention, test backup restoration and approve production launch. Do not enable payments until all of these are tested.
