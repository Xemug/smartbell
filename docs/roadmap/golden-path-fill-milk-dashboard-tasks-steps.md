---
id: golden-path-fill-milk-dashboard-tasks-steps
title: Golden path: fill milk, dashboard, tasks steps
summary: "Replace the test.fixme steps in app/web/e2e/golden-path.spec.ts as tasks-home, milk-screens and dashboard ship."
verifiedAt: 2026-12-22
---


# Golden path: fill milk, dashboard, tasks steps

## Problem

`app/web/e2e/golden-path.spec.ts` lines 188–190 still hold three `test.fixme` steps. The milk step is already in the main walk (lines 165–182, added with #79). The tasks-home step is a placeholder, although tasks-home shipped (#80). So CI doesn't check that a heat can be recorded from its automatic task.

## Why

The golden path is the one end-to-end walk CI runs at 360 and 1280 px. Every shipped card on the path should be in it, so a regression in the tasks home fails CI instead of reaching the founder.

## What it touches

- `app/web/e2e/golden-path.spec.ts`: replace the tasks-home `fixme` with real steps inside the main walk, at the day the heat task is due, using the test clock (`X-Test-Today`, see `e2e/support/`). Record the heat from the task on the tasks home, not from the profile.
- `app/web/e2e/support/`: helpers if needed.
- `.github/workflows/ci.yml`: no change expected.

## Approach

- The heat is recorded through the task on `/` (the tasks home). If the walk currently records the heat from the profile, switch that step to the task route so the path isn't walked twice.
- Leave the dashboard `fixme` (the `dashboard` card isn't built) and the store-build `fixme` as they are, and update the comment so it doesn't list milk.
- Selectors use roles and the es-MX text, as the existing steps do.
- Test-only: no app code change. If a step can't be written without an app change (a missing accessible name, say), make the smallest one and say so in the PR.

As built (audited 2026-12-22; the files and the premise held):

- The walk already listed the heat task under Vencidas on 5 March 2027, then recorded the heat from the profile. It now taps that task, which opens the same "Registro de celo" form, and checks that the task leaves the list.
- Assumption: the walk stays on 5 March, inside the heat window (2 to 8 March), not on the task's own due date of 2 March. Moving the service date would shift every later date in the walk.
- The comment over the `fixme`s already didn't list milk, so it is unchanged. No helper or app change was needed.

## Effort

S. One step in one existing spec.

## Acceptance

- [x] The golden path records the heat from its tasks-home task at both 360 and 1280 px, and the e2e CI job is green.
- [x] Only the dashboard and store-build `fixme`s remain.
- [x] Tests for the new code pass in CI.

## Verify

- `grep -n "test.fixme" app/web/e2e/golden-path.spec.ts`
