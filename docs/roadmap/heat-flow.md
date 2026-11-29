---
id: heat-flow
title: ID04 Heat flow (Registro de celo)
summary: The heat decision tree: observed?, clean or dirty, medicated?, VWP?, inseminated (bull picker + inline Agregar Toro, IA or monta), with the missed-heat warning and the 6 outcomes.
---

# ID04 Heat flow (Registro de celo)

## Problem

Heat detection and insemination drive the whole reproductive cycle and are the most frequent repro event.

## Why

Produces SERVIDA cows and the pregnancy-check alerts.

**Depends on:** `event-launcher`.

## What it touches

`app/web/src/features/events/heat/*`.

**Figma:** [M 2087-548](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2087-548), [M 2114-166787](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2114-166787), [M 1866-117975](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=1866-117975), [M 1866-120399](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=1866-120399), [W 2017-403675](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2017-403675), [W 2017-402994](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2017-402994)
**Inventory:** event-flows.md 1.13; mobile-core.md D8 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route.
Per event-flows 1.13 and mobile-core D8; outcomes ①②③④⑤⑦ map to HEAT payload. ④ includes the treatment sub-form from health-flows (reuse its TreatmentFields if landed; otherwise build TreatmentFields here and health-flows reuses it). Clean heat not inseminated outside VWP shows "cada celo perdido representa pérdidas importantes". Bull picker searches bulls; Agregar Toro opens the bull form inline.

## Grooming notes (2026-11-28)

- **Premise holds.** The API already validates all six outcomes (`HeatPayload` in
  `app/api/smartbell/schemas/events.py`): clean, bull + method and treatment are each required for
  their outcome and refused for the others. This card is web-only. It replaces the event launcher's
  `heat/HeatPrompt.tsx` ("Sí, confirmar" was disabled) with `heat/HeatFlow.tsx`.
- **TreatmentFields** is owned by health-flows (decided by the orchestrator), and heat ④ uses it
  as is, cherry-picked from `feature/health-flows` (`features/events/treatment/`). Its Quirúrgico
  `also_type` needs the optional API field from the same branch, which was cherry-picked too.
- **Window rules made visible.** The prompt states her estimated heat days and that recording a
  heat works out the next ones, because the founder found the window behaviour confusing.
- **"No entró en celo"** now leads to its form (step G: date + description), as the designs draw
  it, instead of saving in one tap.
- **Method.** The designs show no IA / Monta control, but the payload needs one: "Tipo de
  servicio" (Inseminación artificial / Monta natural, IA by default). A semen-only bull can only be
  IA (the API refuses MONTA with him).
- **Agregar Toro** registers the bull inline (Nombre, Raza, ID control interno, Fecha de
  nacimiento, ID SINIIGA, Disponibilidad) and comes back with him picked. The design's photo is
  left to the profile.
- **③'s description** starts empty with a placeholder asking why (design note: "dejarlo como
  placeholder").
- **Playwright** (`app/web/e2e/heat.spec.ts`): repro events can't be deleted, so 00004 can't be
  reset. The spec walks her once per freshly seeded database, in the desktop project only, and
  skips (with the reason) after that. e2e does not run in CI.

## Effort

M.

## Acceptance

- [x] Each of the 6 outcomes can be recorded and the profile banner updates (⑦ → "Confirma preñez entre…").
- [x] Inseminated heat stores the bull and method.
- [x] Fixture cow 00004 can go through a full cycle in a Playwright test.
- [ ] Matches M 2087-548 and W 2017-403675 (human).
- [ ] Tests for the new code pass in CI.
