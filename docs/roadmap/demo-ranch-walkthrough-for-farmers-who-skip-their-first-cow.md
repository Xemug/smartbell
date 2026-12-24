---
id: demo-ranch-walkthrough-for-farmers-who-skip-their-first-cow
title: Demo ranch walkthrough for farmers who skip their first cow
summary: A new farmer who skips the first cow can load a separate sample ranch with a guided tour of the dashboard, Tareas and event logging, then move to their own ranch.
verifiedAt: 2026-12-24
---

# Demo ranch walkthrough for farmers who skip their first cow

## Problem

After onboarding, a farmer who skipped "registra tu primera vaca" lands on an empty dashboard. Every tile reads zero, so they never see what Smartbell does for them.

## Why

Founder's request (2026-12-23): "Users after onboarding should see at least 1 cow logged from their onboarding; if they skipped adding a cow, we should provide an option to load a mock ranch with data as a walkthrough tutorial to highlight the different features of the app."

**Depends on:** `onboarding-hub` (the first-cow flow, which this card adds the skip branch to).

## Founder decisions (interview 2026-12-23)

1. **Separate demo ranch.** The sample data lives in its own ranch, "Rancho de ejemplo", shown in the ranch switcher next to the farmer's own ranch, which stays empty. It is fully editable, so the farmer can practise. It does **not** count toward the free plan's one own ranch (`ranch_creation()` / `ranch_limit` in `services/ranches.py` must skip it).
2. **Moving to their own ranch: banner + delete.** Every screen in the demo ranch shows a banner: "Estás viendo un rancho de ejemplo · Ir a mi rancho". "Ir a mi rancho" switches to the farmer's own ranch. They can delete the demo at any time from the banner or from Configuración. It is also removed on its own once they register their first real cow (ask first: "¿Borrar el rancho de ejemplo?"; assumed by planner, confirm in the human check).
3. **Tour stops:** (a) the dashboard and heats: "A revisar hoy", "Seguimiento preñez" and the donut; (b) Tareas, the day's automatic tasks; (c) logging an event: record a heat or a service on a sample cow and see the task or tile change. Reports and milk are **not** in the tour.
4. **Excluded everywhere.** A demo ranch is flagged (`is_demo`). It is never counted as a real ranch, cow or paying user in reports, billing/RevenueCat, support counts, admin metrics or analytics. Activity in it is tracked only as a "tutorial used" event.

## What it touches

- **API:** an `is_demo` flag on `Ranch` (Alembic migration). `POST /ranches/demo` creates it for the caller, once per user, as DUENO. A delete route removes the demo ranch and everything in it. The `ranch_limit` exemption.
- **Seed:** reuse the herd builder in `app/api/smartbell/seed/fixture_herd.py` (39 animals, dates relative to today) through a production-safe entry point. The fixture is dev/test-only today, so move the builder or wrap it so it does not depend on `test_clock_enabled` or the dev settings. Use made-up IDs that cannot pass as real SINIIGA.
- **Exclusions:** every count or aggregate across ranches (admin, billing, analytics, support) filters `is_demo = false`. Add a test that fails if a new cross-ranch aggregate forgets the flag (in the spirit of the route classification test in `security-hardening-…`).
- **Web:** the skip branch in `app/web/src/features/onboarding/FirstCowPage.tsx` offers "Ver un rancho de ejemplo". A new `features/onboarding/tour/*` holds the step overlay. The demo banner goes in the app shell. The ranch switcher labels the demo. Copy goes in the es-MX catalog.
- **Spec fix:** `onboarding-hub` still ends "on the task home". Home is now the dashboard at `/` (Tareas is `/tareas`). Update that card's text and acceptance to end on `/`.

## Approach

Skip in onboarding → choice screen ("Registrar mi primera vaca" / "Ver un rancho de ejemplo") → create and seed the demo ranch → switch to it → the tour (3 stops, skippable, can be resumed from the banner) → banner always visible. The farmer's own ranch is created as today, so "Ir a mi rancho" always has somewhere to go. Build the tour with existing `app/web/src/ui` components, without a third-party tour library unless it is small and accessible. Mobile (<960px) and web (≥960px) in the same route. Screenshot at 375px before shipping.

Open, for the builder to decide and log as "assumed by the builder": the exact wording of each tour step, and whether a farmer who already registered a cow can still open the demo from Configuración (default: yes, from Configuración → Ayuda).

## Effort

L.

## Acceptance

- [ ] Skipping the first cow in onboarding offers "Ver un rancho de ejemplo". Choosing it creates a demo ranch with the sample herd and opens it.
- [ ] The demo ranch shows in the switcher as "Rancho de ejemplo", next to the farmer's own (empty) ranch, and does not hit the free plan's ranch limit.
- [ ] Every demo screen shows the banner. "Ir a mi rancho" switches ranches. Delete removes the demo and all its data.
- [ ] Registering the first real cow offers to delete the demo.
- [ ] The tour walks the dashboard tiles, Tareas and logging a heat or service, can be skipped, and can be resumed from the banner.
- [ ] Demo ranches are excluded from billing, admin/support counts and analytics; tests prove each aggregate filters them out.
- [ ] A user can have only one demo ranch; a second request returns the existing one.
- [ ] Walkthrough matches the founder's expectations on a phone at 375px and on web (human).
- [ ] Tests for the new code pass in CI.
