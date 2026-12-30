---
id: meta-tracking-for-web-sign-ups-and-payments
title: Meta tracking for web sign-ups and payments
summary: Meta ads can see and optimise for sign-ups and paid memberships that happen on smartbell.app, with no ranch data sent and a real opt-out
verifiedAt: 2026-12-30
---

# Meta tracking for web sign-ups and payments

## Problem

The founder runs Meta ads, but smartbell.app sends Meta nothing, so web sign-ups and web payments can't be
measured or optimised. A search of `app/` for `fbq|facebook|meta pixel` finds nothing.

The old mobile app sends Facebook App Events: `app_launch`, and `logPurchase` with `'USD'` hard-coded
(`docs/spikes/flutterflow-audit.md` §5).

Proposed by the Clarity builder. The founder approved proposing it on 2026-12-30.

## Why

Card payments on the web shipped (#130), and onboarding plus the demo ranch are live. The web is now a real
acquisition path, and ads without conversion signals can't be tuned.

## What it touches

- **Two events only:**
  - `CompleteRegistration`, when sign-up completes (`app/web/src/features/auth/SignUpPage.tsx` → `signUp`);
  - `Purchase`, when a membership payment is confirmed, with the **real amount and currency** (MXN or USD, from
    RevenueCat). Never hard-code USD.
- Payment confirmation exists in two places:
  - in the browser: `app/web/src/features/billing/useCheckout.ts`, which can end "unconfirmed";
  - on the server: the RevenueCat webhook, `app/api/smartbell/routes/webhooks.py` → `revenuecat.apply_event`.
- **Destination:** Meta dataset "Smartbell" `807005971906747`, owned by the Smartbell business portfolio.
  - It already receives Facebook SDK events from the live mobile app. One dataset can hold web and app events,
    but web events must be distinguishable.
  - **Do not use** `3400790453492125` (owned by a former agency) or `786028552484429` (the old smartbell.com pixel).
- `app/firebase.json` CSP, if a browser pixel is used.
- Deploy secrets for any Conversions API token: the Secret Manager pattern in `scripts/deploy.sh`, created by the
  founder. Never in code or chat.
- The settings area shared with the Clarity switch (`public-privacy-and-terms-pages-with-a-switch-that-stops-clar`).

## Approach

1. **Choose the design first and write it in the PR.** The options are a browser pixel, the server-side
   Conversions API, or both. Lean:
   - send `Purchase` **from the server**, where the payment is certain (the webhook);
   - send `CompleteRegistration` from the server too, or from the browser.

   If both send an event, they share an `event_id` so Meta counts it once. RevenueCat's own Meta integration may
   cover web purchases, but its docs and its forum disagree for web-only customers. Test it before relying on it,
   and never let it and our code both send `Purchase` without deduplication.
2. **Privacy limits:**
   - no ranch or animal data;
   - no automatic advanced matching of personal data;
   - nothing loaded or sent on ranch pages, only on sign-up and checkout;
   - **a real opt-out**: off means zero requests to Meta from the browser **and** the server. It uses the same
     switch as Clarity or sits next to it; the worker decides with the Card 1 code and notes why.
3. **Before launch:** someone looks at the existing app events in Events Manager, so web events can be told apart
   from app events and existing app reports don't break.
4. **Blocked by** `public-privacy-and-terms-pages-with-a-switch-that-stops-clar`. The privacy policy says Meta
   covers only the mobile apps. The Spanish and English text must be changed and public before this is switched on.
5. **Out of scope:** more events, audience building, and changing the mobile app.

## Effort

M. Two events, but across the browser and the server, with deduplication, an opt-out on both sides, a deploy
secret, and a check in Events Manager.

## Acceptance

- [ ] One test sign-up and one test payment each appear **exactly once** in Events Manager (test events), with the right amount and currency for the payment.
- [ ] With the opt-out on: zero requests to Meta from the browser, and none from the server for that user.
- [ ] Ranch pages send nothing to Meta.
- [ ] Web events can be told apart from the mobile app's events in the dataset.
- [ ] No Conversions API token appears in the repository or in logs.
- [ ] CI green.
- [ ] (human) The founder creates the Conversions API token (if used) and stores it as a deploy secret, following the PR's steps.
- [ ] (human) The founder sees the test events in Events Manager and confirms that existing app events are unaffected.

## Verify

- `hc roadmap list --filter public-privacy`: are the privacy pages shipped? If not, this card waits.
- `grep -n "apply_event" app/api/smartbell/routes/webhooks.py`: is that still where payments are confirmed?
- RevenueCat's Meta integration docs: has web-only support become clear?
