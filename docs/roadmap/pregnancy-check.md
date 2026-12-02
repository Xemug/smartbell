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
Per event-flows 1.14 and mobile-core D9. Positive → banner "Parto estimado entre…"; negative → "Próximo celo entre…". Optional diet/group checkboxes make their fields required: Potrero is a dropdown of her potreros; Dieta opens the diet change form's fields (PR #46, `features/events/diet/`), whose new diet is required. Its diet type is free text there too, as no diet catalog exists (orchestrator's call, 2026-11-28; see Grooming notes).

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
- **Dieta reuses the diet change form (PR #46).** Ticking it shows that form's fields: Descripción
  nueva dieta (required), Tipo de dieta, Cantidad diaria and Costo diario (optional). It uses that
  form's validation and `dietChangeBody`, with reason `ETAPA_REPRODUCTIVA` and the diagnosis date as
  the start. No dropdown: the frames never show diet options, the inventory calls diet type a "free
  list" (v4-animal-registration-profile §1.14), and the orchestrator chose free text with no new
  endpoint. The user tested and accepted it as built (2026-11-30). If #51's shared
  `DietFields.tsx` lands, swap this section to it.
  Potrero is a dropdown of the cow potreros she can be moved to (not AUTO ones, not her current one).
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
- [x] Matches M 2160-215331 and W 2017-520703 (human). Accepted by the user on 2026-11-30, with some deviation that follows the current design system.
- [x] Tests for the new code pass in CI.
