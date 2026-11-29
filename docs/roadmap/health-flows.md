---
id: health-flows
title: ID01/ID03 Health events: illness, accident, medical treatment, follow-up
summary: Health event entry with illness (9 illnesses with descriptions), accident and medical treatment forms sharing TreatmentFields (type, presentation, duration, time out of production), the sick banner, auto-move to Enfermas, and treatment follow-up (success / change).
---

# ID01/ID03 Health events: illness, accident, medical treatment, follow-up

## Problem

Sick cows' milk must be kept out of the sale tank; farmers need a record and a countdown.

## Why

Drives HEALTH alerts, milk-withdrawal reminders and sick KPIs.

**Depends on:** `event-launcher`.

## What it touches

`app/web/src/features/events/health/*` (IllnessForm, AccidentForm, MedicalTreatmentForm, FollowUp, ChangesFields), `app/web/src/features/events/treatment/*` (TreatmentFields), the event detail's Seguimiento, and the API's cure → potrero rule (`domain/groups.py`, `services/events.py`).

**Figma:** [M 2021-200894](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2021-200894), [M 2005-33139](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2005-33139), [M 2005-33425](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2005-33425), [M 2021-201299](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2021-201299), [M 2021-202307](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2021-202307), [M 2076-196092](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2076-196092), [M 2071-260359](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2071-260359), [W 2018-565817](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2018-565817), [W 2018-566994](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2018-566994), [W 2018-586199](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2018-586199), [W 2017-340242](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2017-340242), [W 2017-342096](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=2017-342096)
**Inventory:** event-flows.md 1.1–1.8; mobile-core.md D2–D4, D6 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route.
Per event-flows 1.1–1.8 and mobile-core D2–D4, D6. Defaults: today, Antibiótico, Inyección, 5 days of treatment; withdrawal suggested from the table (domain-model §3.6), editable. Quirúrgico requires another type. Optional diet/group change. Follow-up: Tratamiento exitoso (closes HEALTH, restores group) or Cambio de tratamiento (new treatment).

## Audit (2026-11-28)

Groomed against the code before building:

- **Already there:** the API stores ILLNESS / ACCIDENT / MEDICAL_TREATMENT / TREATMENT_FOLLOWUP with their withdrawal (§3.6, §3.14), the HEALTH alert and MILK_WITHDRAWAL reminder, and the auto-move of a sick cow to Enfermas. The profile already has the sick banner, the bitácora, the event detail and its Eliminar.
- **HealthEntry is not built:** the event launcher (PR #44) already lists Enfermedad, Accidente, Tratamiento médico and Cambio de dieta on the Salud card, which replaces the 1.1 selection step.
- **Missing, built here:** the web forms; the follow-up's entry (a Seguimiento button on the illness or accident in the bitácora while she is sick); and the API side of "Tratamiento exitoso restores the group" (domain-model §5, marked ⚙).
- **Ownership:** this card owns the shared `features/events/treatment/` (TreatmentFields), agreed with the orchestrator, so the heat flow cherry-picks it.

Assumptions (⚙):

- **Días fuera de producción** starts on the selected type's §3.6 value (Antibiótico 10, Corticoide 21, tópico 0, sincronización 2, no value → 42), not the designs' 5 days. A withdrawal that is too short can leave residue in the milk; the orchestrator decided this, which resolves event-flows open question 14. Changing the drug, presentation or medical kind re-suggests it until the user types a number. A hint under the field shows the suggestion.
- **Quirúrgico** asks for the drug given with it. The API stores it as `Treatment.also_type`, which is optional so older surgeries still parse. The surgery's withdrawal is entered by hand: the field empties and is required. Only when it is left unstated does the API's fallback use that drug.
- **The illness description** fills in from event-flows 3.6 when an illness is picked, until the user edits it. Otro starts empty, so the user has to write one.
- **Cure → potrero:** a SUCCESS follow-up sends her back to the potrero that the latest illness or accident moved her from, but only if she is still where it put her. If that potrero is AUTO or was deleted, she goes to General. A semen-only bull stays put, and so does a bull with no bull group to go back to. The follow-up records the move, so deleting it, or editing it into a change of treatment, undoes the move.
- **The optional diet change** inside an illness or accident is a free-text diet (reason ENFERMEDAD / TRATAMIENTO). The full diet form belongs to `diet-group-change`.
- **Medical treatment** keeps the API's required treatment block, so the form shows kind + description + TreatmentFields (the M 2071:260359 frame shows only date, kind and description).

## Effort

L.

## Acceptance

- [ ] Illness on fixture cow 00001 shows the sick banner, moves her to Enfermas, and creates a withdrawal reminder with days remaining.
- [ ] Selecting Corticoide suggests 21 days withdrawal.
- [ ] Tratamiento exitoso removes the banner and HEALTH alert.
- [ ] Accident and medical treatment record and appear in the log; both are deletable.
- [ ] Matches M 2005-33425, M 2021-202307, M 2071-260359, W 2018-566994 (human).
- [ ] Tests for the new code pass in CI.
