# A Local Summer website

React / TypeScript / Vite, deployed on Vercel. The home page and `/register` are separate HTML entry points.

## Local development

Install dependencies with `npm install`, then run `npm run dev`. `npm run build` builds the frontend; `npm run lint` type-checks it. `npm run test:payments` runs the isolated Node tests. The payment API needs a Vercel Preview deployment (it is deliberately unavailable in local Vite and in production).

## Redsys sandbox (Phase 1)

The test flow is intentionally unavailable on production, even if a test flag is accidentally configured there. It only uses the Redsys test gateway and HMAC_SHA256_V1 as instructed by CaixaBank. There is no live gateway, production signing, or real family registration yet. The former Stripe link is no longer used. Do not copy passwords or keys into source or commit `.env` files.

### Configure a test preview

1. Create a separate test branch and Vercel Preview deployment, leaving the current production deployment unchanged. Use a stable HTTPS preview hostname (without a trailing slash). It must be reachable by Redsys's notification server; if Vercel Deployment Protection blocks requests, configure an isolated publicly reachable preview or a supported narrow callback exception. Do not expose a Vercel bypass secret in the payment form. The test form is gated by a separate private access code and accepts only example.com emails. Do not use any real family details.
2. In Vercel Marketplace, create/connect a dedicated Upstash Redis database for the preview. Use an EU region and do not connect production data. Set the REST URL and token for Preview only. The store records a test order, party counts/ages and test agreement and privacy acknowledgment (document versions, checksums and times), status token, signed result and timestamps, retaining them for seven days. It does not retain names, emails, phone numbers, country, accommodation preference, referral names or free-text comments. These additional form fields are validated in the sandbox but deliberately discarded until a production data store is implemented. No contact or referral information is sent to Redsys. No email is sent in the sandbox.
3. Set the following environment variables in the Vercel project for Preview only (not Production), then redeploy:

| Variable | Value |
| --- | --- |
| `REDSYS_TEST_ENABLED` | `true` |
| `REDSYS_MERCHANT_CODE` | Merchant code from CaixaBank's test email |
| `REDSYS_TERMINAL` | Terminal from test email |
| `REDSYS_SECRET_KEY` | Test encryption key from email (server only) |
| `REDSYS_APP_ORIGIN` | Exact stable preview origin, e.g. `https://your-preview.vercel.app` |
| `REDSYS_TEST_ACCESS_CODE` | Your own random secret, at least 16 characters, not the bank portal password |
| `KV_REST_API_URL` | Automatically added by Vercel Marketplace (or `UPSTASH_REDIS_REST_URL`) |
| `KV_REST_API_TOKEN` | Automatically added by Vercel Marketplace (or `UPSTASH_REDIS_REST_TOKEN`); server only |

4. Open `/register` on the preview. Enter fictitious contact and family details (including ages on June 20, 2027), optionally select accommodation and enter fictitious referral/comments, open the terms and privacy PDFs, tick both required test checkboxes and enter your private test access code. Submit, and enter the bank's accepted test card on Redsys (not on this website). The simulated amount is €2,000. The separate signed server-to-server notification must arrive before the browser shows verified payment. A redirect alone never marks a payment successful.
5. Repeat with the declined test card and with a cancelled/abandoned checkout. Verify order references in Redsys administration. On an abandoned checkout, the test record stays pending until a signed result arrives or expires. Also verify duplicate notifications do not change a successful result, and that tampered signatures or wrong amount/currency/merchant are rejected. The callback is `/api/redsys?action=notify` (POST). Check its delivery in Redsys if the result remains pending.
6. Once these end-to-end tests pass, contact CaixaBank as requested to obtain production access. Do not enable actual payment until the remaining production tasks are implemented and tested.

## Terms and privacy (before launch)

The approved Summer 2027 T&C PDF is included at `public/documents/terms-and-conditions-2027-v4.pdf`, linked from both footers and the sandbox checkout. `shared/terms.mjs` defines its version, URL and SHA-256 checksum for both the browser and server. When updating the terms, add a PDF at a new versioned URL, preserve previous PDFs, and update the shared version and checksum. The tests verify the checksum and reject missing, stale or unchecked acceptance before checkout. No extra Vercel environment variable is needed for the footer link. The sandbox records test acceptance with its document version, checksum and server timestamp (seven-day retention); it is NOT a real agreement. The privacy policy supplied for legal review is included at `public/documents/privacy-policy-2026-12-27-v1.pdf` and linked from the footer, waitlist and sandbox checkout. `shared/privacy.mjs` stores its version, URL and checksum. The checkout requires a separate privacy acknowledgment (not blanket consent), verifies the current version and stores the server timestamp and checksum as test-only records. The waitlist explains the requested Summer 2027 updates and includes the notice version with the existing Formspree submission; this does not add a marketing consent checkbox or change MailerLite subscriptions. Before production, finalize legal review, provider agreements, retention and transfer arrangements, tracking disclosures, legal notice, and durable agreement/acknowledgment records tied to actual registrations. Photography and WhatsApp permissions remain separate future onboarding tasks. Never collect actual customer data in this preview.

## Production blockers

Production payment functionality is intentionally not implemented. Add HMAC_SHA512_V2 signing and verification against actual production credentials, durable transactional registration records, capacity and duplicate payment controls, versioned agreement acceptance, proper privacy safeguards, confirmation emails, refund and reconciliation workflows, rate limiting, and controlled real-payment testing. Confirm international cards and charges with CaixaBank. The current €2,000 test amount is fixed; a referral discount needs a validated server-side eligibility or refund flow before it can affect checkout.
