---
id: card-payments-on-the-web-stripe-through-revenuecat
title: Card payments on the web: Stripe through RevenueCat
summary: Farmers pay $99 a month or $999 a year by card in the web app and get Pro at once, in the apps too. Includes setting up the Stripe account and products step by step with the founder; WhatsApp stays for everyone else.
---

# Card payments on the web: Stripe through RevenueCat

## Problem

The new web app shows two prices (`/oferta`, `/membresia`), but nobody can pay there: each price opens WhatsApp and support has to finish the sale by hand. The live app only sells inside the iPhone and Android apps.

## Why

The web app is the first version farmers will use, before the Capacitor build. RevenueCat already decides who has Pro (`sync-the-pro-entitlement-from-revenuecat-into-the-new-api`), so a web sale through RevenueCat unlocks the same Pro without a second system.

**Decided by the founder (2026-12-28):** its own card, separate from `plans-billing`, and the founder needs help with the Stripe setup because no Stripe products exist. The builder of `onboarding-hub` recommended RevenueCat Billing with Stripe as the card processor.

**Depends on:** `onboarding-hub` (PR #104: the two screens), `sync-the-pro-entitlement-from-revenuecat-into-the-new-api` (built).

## What it touches

- **RevenueCat** (project `projca1c5dee`): a new web app of type `rc_billing`, two products, the `Pro` entitlement, and the `$rc_monthly` and `$rc_annual` packages of the `default` offering.
- **Web:** `app/web/src/features/onboarding/PlanCard.tsx`, `usePlanLink.ts`, `OfferPage.tsx`, `MembershipPage.tsx`; a new purchase module (new); `@revenuecat/purchases-js` (new dependency); the copy in `i18n/locales/{es-MX,en}.json`; `src/app/config.ts` for the public key.
- **Build settings:** the public key goes in the `web-build-env` secret, one per environment (`docs/hosting.md`, `scripts/deploy.sh`).
- **API:** expected to need no change. `POST /api/webhooks/revenuecat` rereads the subscriber on every event and doesn't look at the store. Tests to add in the RevenueCat webhook suite.
- **Links that open WhatsApp today and should open `/membresia`:** `TasksHomePage.tsx` ("Contratar mi plan"), `AddRanchDialog.tsx`, `UpsellState.tsx`.

## Approach

### Set up with the founder first

Do this together, one step at a time. The founder does the parts that need their identity or login; the agent does the rest and checks each step through the RevenueCat connector.

1. **Founder:** use the existing Stripe account named Smartbell (decided 2026-12-29) and complete the business and bank details Stripe asks for. Never paste keys or bank details into a chat.
2. **Founder:** in RevenueCat, **Account settings**, choose **Connect Stripe account**, and install the RevenueCat app in Stripe. Only the owner of the RevenueCat project can do this.
3. **Agent:** create the RevenueCat Billing web app (type `rc_billing`).
4. **Founder, with the agent's exact values:** in RevenueCat's **Product catalog**, create the two products below. They are made in RevenueCat, **not in Stripe**. Most fields lock after saving, so read them back before saving.

   | Product | Type | Duration | Price |
   |---|---|---|---|
   | Monthly | Auto-renewing subscription | 1 month | $99 MXN |
   | Yearly | Auto-renewing subscription | 1 year | $999 MXN |

5. **Agent:** attach both to `Pro`, and each to its package in the `default` offering. This is the live app's offering, so show the founder the change and get a yes first, then check that the store products are still attached.
6. **Together:** buy on staging with a Stripe test card. RevenueCat already has a sandbox webhook to staging and a production one to `smartbell.app`.
7. **Founder:** one real purchase on production, then a refund.

### Build

- Configure the SDK once with `appUserId` = the Firebase uid, as the live app does. That shared id is what makes Pro the same everywhere. Never an anonymous id.
- Only the ranch's owner can buy, and only without Pro (`GET /ranch/plan`), so a store subscriber isn't charged twice.
- Read prices from the offering in MXN instead of the catalog text. If they can't be read, fall back to today's WhatsApp links.
- After paying, wait for the API to say Pro before showing success: the webhook takes a moment. Never trust the browser alone. If it takes too long, say the payment was received and is being activated.
- WhatsApp stays as "otro método de pago". RevenueCat's checkout doesn't take OXXO.
- Say that the membership renews automatically and can be cancelled at any time, and link RevenueCat's customer portal for cancelling.
- A closed checkout is not an error and doesn't end the one-time offer.
- Load the SDK only on the purchase screens.

### Out of scope

- The lifetime plan, plan limits and extra-user prices (`plans-billing`).
- Purchases in the iPhone and Android builds, which stay store purchases (`mobile-store-release`). Those builds must not show the web checkout.

### Founder decisions (2026-12-29)

- **IVA:** prices include IVA, so $99 and $999 are what the farmer pays. RevenueCat's paid automatic tax
  calculation is not turned on.
- **Facturas:** issued by hand to clients who ask. Other income is declared under the generic RFC.
  Facturas don't block this card, and the app doesn't collect tax IDs.
- **Stripe account:** reuse the existing Stripe account named Smartbell. Step 1 means connecting that
  account and completing anything Stripe still asks for, not opening a new one.

- **Price:** $99 MXN a month and $999 MXN a year on the web, IVA included. The app reads the prices
  live from RevenueCat (the offering's packages), never from fixed text. That includes the onboarding
  offer and `/membresia`, which today show the prices as fixed text from #104.
- **Prices outside Mexico (2026-12-29):** USD $4.99 a month and $49.99 a year for farmers outside
  Mexico. RevenueCat Billing doesn't convert currencies. Each product has one fixed price per currency,
  chosen by the customer's location, and a saved price can't be edited
  ([multi-currency](https://www.revenuecat.com/docs/web/web-billing/multi-currency-support)). So set the
  MXN and USD prices on each product when it's created, and show whatever price RevenueCat returns.

### Checked (2026-12-28)

- The RevenueCat account is on the Pro plan, which its API requires for web billing. It has an App Store and a Play Store app, and no web app.
- RevenueCat charges nothing extra for web sales beyond its usual 1% in months over $2,500 USD. Stripe Mexico lists 3.6% + $3 MXN per payment with a Mexican card.
- Sources: [web overview](https://www.revenuecat.com/docs/web/overview), [connect Stripe](https://www.revenuecat.com/docs/web/connect-stripe-account), [products](https://www.revenuecat.com/docs/web/web-billing/product-setup), [web SDK](https://www.revenuecat.com/docs/web/web-billing/web-sdk), [payment methods](https://www.revenuecat.com/docs/web/web-billing/payment-methods), [tax](https://www.revenuecat.com/docs/web/web-billing/tax), [webhook fields](https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields), [Stripe Mexico prices](https://stripe.com/mx/pricing).

### Set up (2026-12-29)

Steps 1 to 5 are done, with the founder's OK on the products and prices. `VITE_REVENUECAT_WEB_KEY` is in
`web-build-env`: the test key on staging (version 3), the live key on production (version 2). Each
environment's next deploy turns card payments on.

- Web app "Smartbell web" (`app35884617d4`, default currency USD), on the Stripe account Smartbell,
  which is Mexican and has payouts on.
- `smartbell_web_monthly` ($99 MXN / $4.99 USD) and `smartbell_web_yearly` ($999 MXN / $49.99 USD),
  without a trial. Both unlock `Pro` and are in `$rc_monthly` and `$rc_annual` of `default`.
- The store products are still in every package, unchanged. Read back through the connector.
- A test card bought the monthly plan from a local build with the test key. RevenueCat has `Pro` active
  under that person's Firebase uid.

### Built (2026-12-29)

Without `VITE_REVENUECAT_WEB_KEY` the plans open WhatsApp, as before, but with no price, since prices are
never fixed text.

- `app/web/src/features/billing/`: `billing.ts` (the only file that touches the SDK), `useCheckout.ts`
  (from the prices to the API saying Pro) and `money.ts`. `PlanCard.tsx` draws each state.
- **Never charged twice:** before the checkout opens, both the API and RevenueCat are asked again
  whether the owner has Pro. The SDK reports a checkout closed in the middle of a payment as cancelled,
  and may never answer if the signal drops right after paying. So any end that isn't a clear yes is
  followed by about 10 seconds of asking RevenueCat, and only then by a message. A payment that can't
  be confirmed hides the prices for 2 minutes, also after a reload or in another tab (`attempt.ts`).
- **Audit, before the setup:** the files and the premise held. RevenueCat had no web app, the `default`
  offering's packages held only store products, and both webhooks existed. OXXO is still not a payment method.

Assumed:

- A test purchase doesn't count as Pro in the build with the live key, as in the API. Otherwise the
  founder, after testing on staging, couldn't make the real purchase of step 7.
- Someone who isn't the ranch's owner sees that only the owner can buy, not the plans. If they own
  another ranch, a button switches to it.
- A closed checkout never says that nothing was charged, since the SDK can't tell.
- For the real purchase of step 7, use an account without an active test purchase: RevenueCat could
  otherwise point `Pro` at the test one, which production ignores.
- Choosing WhatsApp on the one-time offer still ends it. Closing the checkout doesn't.
- RevenueCat's analytics and UTM collection are off.
- The payments SDK (about 1 MB) isn't stored for offline use.
- The Capacitor builds are recognised by Capacitor's own `isNativePlatform()`, and get WhatsApp.
  `mobile-store-release` replaces that with store purchases.

## Effort

M. The Pro sync, webhooks and screens exist; the work is the setup, the checkout and its failure cases.

## Acceptance

- [ ] On staging, a test card buys the monthly and the yearly plan, and the ranch has Pro without a reload (human: needs the setup).
- [x] The same person has Pro in RevenueCat under their Firebase uid (checked with a test-card purchase from a local build).
- [x] A cancelled membership keeps Pro until it ends, then loses it (test).
- [x] A declined card, a closed checkout and a slow webhook each say what happened, and nobody is charged twice (tests).
- [x] An owner with Pro, and a member who isn't the owner, can't buy (test).
- [ ] The live app still shows its store products after the offering changes (human).
- [ ] One real purchase and refund on production (human).
- [x] Tests for the new code pass in CI.

## Verify

- `list-apps` and `list-packages` on the RevenueCat connector: is there a web app yet, and what do the packages hold?
- `app/api/smartbell/services/revenuecat.py` still ignores the store.
- The payment methods page: has OXXO been added?
