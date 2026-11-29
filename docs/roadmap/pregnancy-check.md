---
id: pregnancy-check
title: ID06 Pregnancy check (Registro de preñez)
summary: Pregnancy diagnosis by tacto or ultrasonido with positive/negative result, optional diet and group change, description required when negative.
---

# ID06 Pregnancy check (Registro de preñez)

## Problem

Confirming pregnancy sets the expected calving and dry-off dates.

## Why

Produces GESTANTE cows and calving alerts.

**Depends on:** `event-launcher`.

## What it touches

`app/web/src/features/events/pregnancy/*`.

**Figma:** [M 2160-215331](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2160-215331), [M 2160-217861](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2160-217861), [M 1866-118211](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=1866-118211), [W 2017-520703](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2017-520703), [W 2017-521909](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2017-521909)
**Inventory:** event-flows.md 1.14; mobile-core.md D9 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route.
Per event-flows 1.14 and mobile-core D9. Positive → banner "Parto estimado entre…"; negative → "Próximo celo entre…". Optional diet/group checkboxes make their field required: Potrero is a dropdown; Dieta is a text field until a diet catalog exists (revised 2026-11-28 by the orchestrator, see Grooming notes; the frame's "Tipo de dieta" dropdown has no options anywhere, and PR #46's diet type is free text too).

## Grooming notes (2026-11-28)

- **Premise holds.** The API already takes `PREGNANCY_CHECK` (method, result, description required
  when NEGATIVE), and the repro engine and `alert_sync` move her state, banner window and alerts.
  This card is web only: the flow in `features/events/pregnancy/` plus its `EVENT_FLOWS` line.
- **Steps** (M 2160-215331, W 2017-521423 / 522395): ¿confirmar preñez? (`No está preñada` /
  `Confirmar`) → ¿qué método? (`Ultrasonido` / `Tacto`) → the diagnosis form. The description is
  prefilled from the answers ("Se diagnosticó por tacto que…") until the user edits it.
- **Diet and potrero changes** (positive only, as the failure frames draw none) are recorded as
  separate `DIET_CHANGE` (reason `ETAPA_REPRODUCTIVA`) and `GROUP_CHANGE` events after the check,
  through `record([check, ...changes])`. If a change fails after the check is in, the save counts
  as done (no retry, which could record the check twice) and the snackbar says to record the
  change from her profile.
- **Dieta is a text field for now (orchestrator's call, option B).** The frames never show the
  options (event-flows 1.3 "Diet options: not visible"), `DIET_CHANGE.diet` is free text and the
  ranch has no diet catalog, so no endpoint was added for one. Potrero is a dropdown of the cow
  potreros she can be moved to (not AUTO ones, not her current one).
  **Follow-up:** once PR #46 (diet change, `features/events/diet/dietChange.ts`) merges, reuse its
  fields and validation for this Dieta section so the two forms match; the dropdown the design
  implies waits for a diet catalog.
- **Banner copy.** The profile's heat banner now reads "Próximo celo entre…" as in every event-flow
  frame (it was "Celo estimado entre…", a cow-profile assumption). Positive gives "Parto estimado
  entre…" from the existing calving banner.
- **Playwright** (`app/web/e2e/pregnancy.spec.ts`) needs a freshly seeded fixture herd and runs
  only with `E2E_FIXTURE=1`: the desktop project records the positive, the mobile project the
  negative (one per seed, as the herd has one cow in the window). CI runs no Playwright today.

## Effort

S.

## Acceptance

- [x] Positive and negative results both record and update the banner and alerts.
- [x] Negative without description is blocked.
- [x] Fixture cow 00006 passes a Playwright test.
- [ ] Matches M 2160-215331 and W 2017-520703 (human).
- [ ] Tests for the new code pass in CI.
