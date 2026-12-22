---
id: bit-cora-late-calf-registration-row
title: Bitácora: late calf registration row
summary: "Founder decision (option B): when a calf from an earlier calving is registered later (Registrar vaquilla from the cow's banner), the cow's bitácora shows a derived row 'Registro tardío de vaquilla del parto del DD/MM/AAAA', dated the registration day. Derived from the calf's own ALTA (dam_id = cow, linked CALVING naming her, calving date != registration date). No new EventType, no migration, nothing stored. Option A (stored event type) rejected. Depends on calving-flow (#49)."
---

# Bitácora: late calf registration row

## Problem

When a cow calves and the farmer taps "Registrar después", the calf is registered days later
from the cow's "La vaquilla del parto del … no está registrada" banner. Today the cow's bitácora
only shows the calving (its text switches from "…sin registro de vaquilla parida" to "Parto
exitoso …" once the calf is linked): nothing says *when* the calf was finally registered, so a
farmer or vet reading her history can't tell a calf registered on time from one registered weeks
late.

## Why

The bitácora is the cow's history of record (mobile-core B4, event-flows 1.0). Calving flow
(#49, `calving-flow`) shipped the "Registrar después" path and its reminder; this closes the loop
on the cow's side. Founder decision: option B, a derived row (option A, a stored event type, was
rejected).

## What it touches

- API: `app/api/smartbell/services/events.py` (`late_calf_registrations`),
  `app/api/smartbell/routes/events.py` (`GET /api/animals/{id}/events` merges the derived rows),
  `app/api/smartbell/schemas/event_api.py` (`EventOut.late_calf`, `LateCalfOut`). Read-only: no
  new endpoint, no write path, no migration, no new `EventType`.
- Web: `app/web/src/api/schema.d.ts` (regenerated), `features/animals/profile/profileFacts.ts`
  (`eventLabel`, `categoryOf`), `EventDetailDialog.tsx` (links the calf), i18n
  `profile.events.lateCalf` in `es-MX.json` / `en.json`.
- Data read: the cow's CALVING events (`payload.calf_animal_id`, set by `_link_pending_calf` in
  `services/animals.py` when the calf is registered with `dam_id`), and the calf's own ALTA event.

## Approach

When the cow's bitácora is listed, for each of her CALVING events that names a calf
(`calf_animal_id`), look up that calf's ALTA (calf `dam_id` = the cow, same ranch). If the ALTA's
date differs from the calving's date, add a row to the list: the calf's ALTA itself (its `id`,
`animal_id` = the calf, `occurred_on` = registration day, `recorded_by`), marked with
`late_calf: {calved_on}`. Rows stay newest first. The web labels it
"Registro tardío de vaquilla del parto del DD/MM/AAAA". Nothing is stored.

Assumptions (logged, decided by the builder under standing authority):
- A male calf reads "Registro tardío de **becerro** del parto del …" (copy names animals by kind);
  the founder's "vaquilla" copy is used for females. The calf's sex comes from its ALTA payload.
- The row files under **Reproducción** in the Tipo column and filter (it is about her calving),
  not Alta (which is her own registration).
- Clicking the row opens the event detail, read-only (ALTA is non-deletable, so no Editar or
  Eliminar), with "Cría" linking to the calf.
- The rule is the founder's literally: calving date ≠ registration date. A calving recorded late
  (backdated) with its calf registered in the same calving flow therefore also shows the row: the
  calf was registered on a later day than the parto. Same-day registration never does.
- A calf deleted since has no ALTA, so its row goes away; a calf removed (baja) keeps it.

Out of scope: the calf's own bitácora (unchanged), genealogy fed by calvings
(`genealogy-fed-by-calving-events`), the legacy import.

## Effort

S. One read-only query on an existing list endpoint, one optional response field, a label and
two tests per side.

## Acceptance

- [x] A cow whose calf from an earlier calving was registered on a later day shows a row
  "Registro tardío de vaquilla del parto del DD/MM/AAAA" dated the registration day
  (`test_a_calf_registered_later_adds_a_late_registration_row`, `animalProfile.test.tsx`).
- [x] A calf registered the same day as the calving (from the banner, or inline in the calving
  flow) adds no row (`test_a_calf_registered_the_day_she_calved_adds_no_late_row`).
- [x] The row is read-only (no Editar/Eliminar) and links to the calf; the calving keeps its own
  row; the calf's own bitácora is unchanged.
- [x] No new EventType, no migration, nothing stored.
- [ ] CI green on the PR.
- [ ] On a real cow, register a calf from her "no está registrada" banner a day or more after
  the calving and see the new row at the top of her Registros (human)

## Verify

`grep -n "late_calf_registrations" app/api/smartbell/services/events.py` and
`grep -n "calf_animal_id" app/api/smartbell/services/animals.py` (the link it reads must still be
written by `_link_pending_calf`).
