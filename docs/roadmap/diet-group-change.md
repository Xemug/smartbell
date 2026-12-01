---
id: diet-group-change
title: ID01/ID03 Diet change and group (potrero) change events
summary: Standalone diet change (reason + diet) and stall/group change events from the cow profile.
---

# ID01/ID03 Diet change and group (potrero) change events

## Problem

Diet and group changes are logged separately from health events and need their own entries.

## Why

Completes ID01 and ID03.

**Depends on:** `event-launcher`, `groups`.

**Scope after grooming:** the diet change only; the group change already ships (see Grooming).

## What it touches

`app/web/src/features/events/{diet,group}/*`.

**Figma:** [M 2071-259586](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2071-259586), [M 2076-182122](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2076-182122), [M 2005-32422](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2005-32422), [W 2017-341853](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2017-341853), [W 2017-343768](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2017-343768), [V 3441-11153](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3441-11153)
**Inventory:** event-flows.md 1.7, 1.10; mobile-core.md D5, D7 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route.
Per event-flows 1.7, 1.10 and mobile-core D5, D7. Reasons: Etapa reproductiva, Enfermedad, Tratamiento médico, Otra. Group change uses the group picker and writes GROUP_CHANGE. V4 additions: the diet payload adds diet type, kg/day and cost/day, and the profile shows the diet history (v4-animal-registration-profile.md §1.11d, §1.14). The automatic DIET_CHANGE task at 120 DIM is produced by tasks-engine and opens this form.

## Grooming (2026-11-28)

Audited against `main` at ef8280f8 before building:

- **The potrero change already ships.** PR #41 added the profile's Potrero row with Cambiar,
  which writes `GROUP_CHANGE` (`features/animals/profile/api.ts`, `ProfileEdits.tsx`); PR #45
  added bull groups. The event shows in the bitácora, is deletable, and deleting it moves the
  animal back (`services/events.py` `delete_event` → `_revert_group_change`). Nothing is
  missing for ID01, so this card does not rebuild it. Confirmed with the orchestrator.
- **The API already takes the full diet payload:** `DietChangePayload` has `reason`, `diet`,
  `diet_type`, `daily_kg`, `daily_cost`. Reasons are `ETAPA_REPRODUCTIVA`, `ENFERMEDAD`,
  `TRATAMIENTO`, `OTRA`. No API or migration change.
- **The diet history already ships** (Registros → Dieta, V 4027-10314) with delete from the
  bitácora. Its "Registrar cambio de dieta" button was not wired; this card wires it.
- So this card is: the **Cambio de dieta** entry in the Salud launcher, its form, and the
  diet history's button. The form lives in `features/events/diet/` (no `group/` folder).

Decisions (assumptions, no Figma answer):

- The phone frame (M 2071-259586) shows stepper 1/2 and Continuar; the web frame shows one
  step. Both use the same 2 steps: ① Fecha inicio dieta (today, no future), Razón (required),
  Descripción nueva dieta (required, 500 chars) and ② the V4 details, Tipo de dieta, Cantidad
  diaria (kg) and Costo diario ($), all optional since the API makes them optional.
- Going back from step 2 keeps step 1; leaving the form with data entered asks first (the
  shell's guard).
- The 120-DIM automatic task's prompt (v4 §1.14) is `tasks-home`'s: it calls
  `openEvent(animalId, 'DIET_CHANGE', taskId)`, which now opens this form.

## Effort

S.

## Acceptance

- [ ] Both events record, appear in the log as deletable, and the group change updates the cow's group.
- [ ] Matches M 2071-259586 and M 2005-32422 (human).
- [ ] Tests for the new code pass in CI.
