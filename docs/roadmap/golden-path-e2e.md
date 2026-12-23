---
id: golden-path-e2e
title: End-to-end golden path test
summary: Golden path harness + partial path — a CI Playwright job walking sign-up → first cow → home → heat → pregnancy → calving at 360 and 1280 on a test-only clock; milk, dashboard and tasks steps wait as test.fixme.
---

# End-to-end golden path test

## Problem

Individual cards test their slice; nothing proves the whole cycle works together.

## Why

Release gate for v1.

**Depends on:** `tasks-home`, `dashboard`, `milk-screens`, `calving-flow`, `health-flows`, `abortion-flow`, `mobile-store-release`.

## Scope (groomed 2026-12-19)

Four of the seven dependencies had not shipped when this was picked up: `tasks-home` (building),
`milk-screens` (up next), `dashboard` (backlog; `/reportes` is a placeholder) and
`mobile-store-release` (backlog). The first-cow step (`/primera-vaca`) is also still a placeholder
held for `onboarding-hub`. The planner chose to narrow this card to **the harness plus the partial
path** that exists today; the rest is the follow-up card "Golden path: fill milk, dashboard, tasks
steps" (backlog).

Built here:

- the walk sign-up → first-cow step → home → heat → pregnancy → calving (with calf), on fixed
  dates from 1 March to 13 December 2027, at 360 px (Playwright `mobile` project) and 1280 px
  (`desktop`);
- `test.fixme` entries for heat via its automatic task (`tasks-home`), the milk log
  (`milk-screens`), the General dashboard (`dashboard`; now a real step, built with that card) and
  the store builds (`mobile-store-release`);
- the API's test-only clock and the CI `e2e` job.

## What it touches

`app/web/e2e/golden-path.spec.ts`; `app/api/smartbell/settings.py` (`TEST_CLOCK_ENABLED`) and
`app/api/smartbell/routes/animals.py` (`get_today` honours `X-Test-Today`), with tests in
`app/api/tests/test_test_clock.py` and `test_settings.py`; the `e2e` job in
`.github/workflows/ci.yml` (Postgres service + `scripts/dev.sh` with the Auth emulator; no
docker-compose in CI).

**Figma:** n/a (no UI)
**Inventory:** n/a (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Use the API clock override (test-only header or env) to jump time across windows. Run at 360 and 1280 widths.

As built: `TEST_CLOCK_ENABLED=1` lets an `X-Test-Today: YYYY-MM-DD` header set the ranch's date
for one request; settings refuse it when `ENV=prod` and no deploy sets it. The spec adds the header
to every `/api` call from the page and moves the browser's clock (`page.clock.setSystemTime`) to
the same day, midday in Mexico City.

Assumptions (logged, not asked):

- The cow is registered through `/vacas/nueva` until `onboarding-hub` builds the first-cow form;
  "home" is checked as reachable (the health placeholder) until `tasks-home` replaces it.
- The browser clock ticks (`setSystemTime`) rather than freezing (`setFixedTime`), so nothing in
  the page that waits for time to pass can stall. (A local run with a frozen clock stalled in the
  launcher, but the Mac may have slept during it, so that is not proof either way.)
- The job runs only `golden-path`; the other e2e specs need a seeded fixture herd and stay manual.

## Effort

M.

## Acceptance

- [ ] The suite passes in CI at both widths.
- [x] A broken projection rule makes it fail (verified by temporarily changing gestation_days):
      with the calving window one day later, the run failed on "Parto estimado entre los días 10
      al 16 de diciembre de 2027" (got 11 al 17).
- [ ] Tests for the new code pass in CI.
