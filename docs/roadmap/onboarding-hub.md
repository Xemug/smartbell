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

- **API:** `routes/onboarding.py` and `services/onboarding.py` (`GET /onboarding/status`, `PUT /onboarding/ranch`, `POST /onboarding/offer/seen`); one migration with `users.offer_seen_at` and `ranch_settings.declared_liters_per_day`.
- **Web:** `app/web/src/features/onboarding/*` (`/tu-rancho`, `/primera-vaca`, `/oferta`, `/membresia`), the `happy-cows` illustration, `paymentFor` in `app/support.ts`.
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
- **The migration is approved** (now `0022`, after #105 and #107).
- **The offer lists what the membership includes and has "Agenda un demo"**, as the live app's onboarding paywall does. The demo opens the live app's booking page and doesn't end the offer. Two live lines are left out because they aren't true here yet: production drops per group (there is no milk per group) and automatic renewal (WhatsApp sales don't renew).
- **Card payments on the web are their own card:** `card-payments-on-the-web-stripe-through-revenuecat`.

### Revised flow, approved by the founder (2026-12-28 and 29)

The first build followed the V4 frames, which dropped the questions the live app's newer onboarding asks. In Mixpanel (April to December 2026, small numbers, possibly with test accounts) 146 of 175 farmers answered those questions, while 23 of the 65 who opened the first-cow form registered a cow and 29 skipped it. So the questions and their result come first, and the cow after.

1. **Sign up.** "Mi rancho" is still created automatically.
2. **"Cuéntanos de tu rancho":** ranch name, cows in production, litres a day for the whole ranch, price per litre.
3. **"Así se ve tu rancho hoy":** litres per cow against the references below, and what the difference is worth a month.
4. **First cow,** with the SINIIGA question moved here from the start.
5. **Felicidades** with "Llevas 1 de N vacas", then the offer, then home, where the existing progress banner now shows.
6. **Skipping the cow** asks "¿Quieres ver un rancho de ejemplo con datos?". That question ships with `demo-ranch-walkthrough-for-farmers-who-skip-their-first-cow`, the next card. Until then skipping goes home. Whoever adds a first cow later sees Felicidades and the offer then.

- **References (founder):** 18 to 22 L a cow a day is the regional level of small farms; 23 to 25 L is above it but still underperforming; high performers reach 30 to 33 L (Danone's Margarita project). So 23 to 25 is not called an average or a goal reached. The figures are the founder's and weren't checked against a published source.
- **The money is unsold milk, not a loss:** the live formula is `(25 - litres per cow) x price x 30 x cows`, with no feed cost. Say "leche que podrías estar vendiendo", never "pérdida".
- **One estimate only:** onboarding drops the $2,100 per cow a year from Felicidades, because it contradicts the monthly figure.
- **Data:** cows go to `ranch_settings.target_cow_count` (nothing in the new app sets it today, so new accounts never see the banner), the price to `milk_prices`, and the litres to **one new column, approved by the founder**, in this card's migration. The litres are what the farmer says, not a day's milk log, so they never enter reports.
- **Left out of the live flow:** choosing a goal, creating a first task, and comparing one cow with the herd.
- **The money compares with the next level up (founder, 2026-12-29):** a ranch at 18 L sees what reaching 23 is worth, one at 25 what reaching 30 is worth. The formula is the live one with that level in place of 25.
- **Extra milk sales are the only money estimate (founder, 2026-12-29):** the $2,100 per cow of extra profit is gone from the Tareas banner too, because profit varies with each farmer's feed cost, taxes and accounting. The banner says "Llevas 1 de 80 vacas". `value_per_registered_cow_mxn` stays in the database, unused.
- **At 30 L or more there is no money (founder, 2026-12-29):** a message encourages them to keep up the good work and their standards.

### Assumed

- **Assumed (planner, 2026-12-29):** only EMAIL (plus IN_APP) is on by default. Push, its permission prompt and the install prompt belong to `web-push-pwa`, which landed as a card on Tareas, so onboarding has no step for it.
- **Assumed by the builder:**
  - Below 18 L the next level is 18, and between the references (26 to 29 L) it is 30.
  - The questions live at `/tu-rancho`, only for the ranch's owner, and can be skipped: "Omitir por ahora" goes on to the first cow. Nothing asks them again later except opening that address, and only until the first animal is registered.
  - The declared herd can be corrected later in Datos Rancho; otherwise a typing mistake would stay on the progress banner for good.
  - The price starts empty instead of the live app's 10.50, so a price nobody typed never enters the ranch's finances.
  - Below 3 L or above 60 L a cow, the result asks to check the numbers instead of showing money: the likeliest mistake is giving one cow's litres as the herd's.
  - The offer is one per person, kept on the user, and only for a ranch's owner without a plan. Skipping and choosing a price both end it. Leaving without answering doesn't: `/primera-vaca` resumes there.
  - "Contratar" is the two price buttons, as drawn. Each opens WhatsApp with the plan typed in and leaves the farmer at home (founder, 2026-12-28: keep the paywall, skip the second screen). `/membresia` shows the same plans at any time; nothing links to it until `plans-billing` does.
  - The frames' "Pago electrónico… se acredita en menos de 1 hora" is left out: there is no electronic payment yet. The support agent's photo is left out too.
  - The App Store's price is the one shown, since the web app can show only one and the stores differ.
  - A first animal that isn't a cow is congratulated by its kind, with no progress towards the herd: only cows count.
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
- [x] A new account answers the ranch questions, sees its result, and then registers its first cow.
- [x] The declared herd turns on the progress banner, and Felicidades says "Llevas 1 de N vacas".
- [x] A ranch at or above the reference sees a result that makes sense, never $0 or a negative.
- [x] A first cow added after skipping still leads to Felicidades and the offer.
- [x] Tests for the new code pass in CI.
