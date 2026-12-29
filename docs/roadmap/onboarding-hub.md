---
id: onboarding-hub
title: Onboarding (V4): first cow, congratulations, one-time offer
summary: The V4 onboarding: after sign-up, register the first cow with the 4-field quick form, the Felicidades modal with the value estimate, and the skippable one-time membership offer, ending on the dashboard home (`/`).
verifiedAt: 2026-12-24
---

# Onboarding (V4): first cow, congratulations, one-time offer

## Problem

New users need to reach value fast; V4 replaces the old task-card hub and the alert-channel step with a first-cow flow.

## Why

It is the first thing every new user sees, and it seeds the automatic tasks.

**Depends on:** `ranch-tenancy-permissions`, `animal-forms`, `tasks-engine`.

## What it touches

- **API:** `routes/onboarding.py` and `services/onboarding.py` (`GET /onboarding/status`, `POST /onboarding/offer/seen`); `users.offer_seen_at` (migration 0020); the estimate reads `ranch_settings.value_per_registered_cow_mxn`.
- **Web:** `app/web/src/features/onboarding/*` (`/primera-vaca`, `/oferta`, `/membresia`), the `happy-cows` illustration, `paymentFor` in `app/support.ts`.
- **Notification preferences:** nothing to build. `DEFAULT_CHANNELS` is already IN_APP + EMAIL.

**Figma:** [V 2901-5972](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=2901-5972), [V 2951-8750](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=2951-8750), [V 2913-12490](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=2913-12490), [V 2901-5613](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=2901-5613), [V 2901-6385](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=2901-6385), [V 2951-8498](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=2951-8498)
**Inventory:** v4-onboarding-dashboard-tasks.md §1.6–1.8, §3.5 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route. Smartbell 4.0 (V links) supersedes the older Mobile/Web frames where both exist; see `docs/reconciliation-v4.md` §2.
Per v4-onboarding-dashboard-tasks.md §1.6–1.8 and §3.5. The first-cow form reuses the animal form in quick mode (animal-forms card); if that has not landed, build against the API and swap in later. Felicidades shows registered × $2,100 MXN. OTO: the membership at its store prices (the frame's 50% code is dropped, see Decided), "Contratar" goes to the membership screen (a stub until billing is decided), "Saltar" goes to the dashboard home (`/`). A farmer who skips the first cow is offered the demo ranch (see `demo-ranch-walkthrough-for-farmers-who-skip-their-first-cow`). Notification preferences default to in-app + email; there is no channel step (V4 dropped it). Push belongs to `web-push-pwa`.

### Checked against the code (2026-12-28)

- `animal-forms`, `tasks-engine` and `ranch-tenancy-permissions` have landed: the page uses the real `AnimalForm`, and `sync_ranch_rules` already opens FIRST_EVENT.
- `/primera-vaca` existed with only the SINIIGA question (`siniiga-compliance`), which stays as the first step; the form now opens in the same page.
- V 2901-5613 is a hidden, empty frame (it renders 1×1). Felicidades is drawn in V 2901-5972.

### Decided by the founder (2026-12-28)

- **Prices are RevenueCat's, not the frames'.** Live for Mexico: App Store $99 a month and $999 a year (shown); Google Play $89 and $889. They are fixed text until `plans-billing` reads them live.
- **Support will not honour `50Primero`,** and neither store has a discount set up, so the 50% and its code are not shown. The offer stays as a one-time membership screen.
- **Migration 0020 is approved.**
- **The offer lists what the membership includes and has "Agenda un demo"**, as the live app's onboarding paywall does. The demo opens the live app's booking page and doesn't end the offer. Two live lines are left out because they aren't true here yet: production drops per group (there is no milk per group) and automatic renewal (WhatsApp sales don't renew).
- **Card payments on the web are their own card:** `card-payments-on-the-web-stripe-through-revenuecat`.

### Assumed

- **Assumed (planner, 2026-12-29):** only EMAIL (plus IN_APP) is on by default. Push, its permission prompt and the install prompt belong to `web-push-pwa`; a TODO in `FirstCowPage.tsx` marks where the "Activar notificaciones" step goes, between Felicidades and the offer.
- **Assumed by the builder:**
  - The offer is one per person, kept on the user, and only for a ranch's owner without a plan. Skipping and choosing a price both end it. Leaving without answering doesn't: `/primera-vaca` resumes there.
  - "Contratar" is the two price buttons, as drawn. Each opens WhatsApp with the plan typed in and leaves the farmer at home (founder, 2026-12-28: keep the paywall, skip the second screen). `/membresia` shows the same plans at any time; nothing links to it until `plans-billing` does.
  - The frames' "Pago electrónico… se acredita en menos de 1 hora" is left out: there is no electronic payment yet. The support agent's photo is left out too.
  - The App Store's price is the one shown, since the web app can show only one and the stores differ.
  - A first animal that isn't a cow is congratulated by its kind, with no estimate: only cows count.
  - "Omitir por ahora" on the first cow goes home; the demo ranch card adds its choice there.
  - The screens keep the app's header and tabs, as V 2913-12490 draws, instead of the logo.
  - The "Contratar mi plan" task keeps its own WhatsApp modal; pointing it at `/membresia` is for `plans-billing`.

## Effort

M.

## Acceptance

- [x] A new account goes sign-up → first cow → Felicidades → OTO → dashboard home (`/`).
- [x] Skipping the OTO never shows it again.
- [x] The first cow appears in Vacas and creates a FIRST_EVENT task.
- [ ] Matches V 2901-5972, V 2901-5613 and V 2901-6385 (human).
- [x] Tests for the new code pass in CI.
