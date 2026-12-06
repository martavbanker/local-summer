<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/430492ea-1f59-459f-b3d8-a1056bdd68b6

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

Open [the homepage](http://localhost:3000/) or [the registration page](http://localhost:3000/register). To preview the production build locally, run `npm run build` and `npm run preview`, then visit `/register` on the URL printed by Vite.

## Stripe payment link

Set `VITE_STRIPE_PAYMENT_LINK` in `.env.local` for local development and in the Vercel environment for the build you want to enable. Use the public HTTPS Stripe Payment Link from `buy.stripe.com` or a hosted Stripe Checkout URL from `checkout.stripe.com`. Restart Vite or rebuild after changing the value. Until a supported URL is set, the registration button is disabled and the waitlist remains available.
