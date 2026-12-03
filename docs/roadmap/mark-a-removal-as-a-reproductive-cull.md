---
id: mark-a-removal-as-a-reproductive-cull
title: Mark a removal as a reproductive cull
summary: "Add a 'por problemas reproductivos' checkbox to the Baja flow for VENTA_RASTRO/MUERTE that sets RemovalPayload.repro_cull (added by kpi-engine), so the 'Desechadas por problemas reproductivos' KPI has data."
---

# Mark a removal as a reproductive cull

## Problem

The Básico report's "Desechadas por problemas reproductivos" KPI has no data. The Baja never asks why a cow was culled, so the report shows `null` with `reason: "sin_datos"` whenever there were culls in the period.

## Why

`kpi-engine` (PR #57) shipped the KPI and the storage for it, but nothing writes it. Once the Baja asks, the report can show the share of culls that are reproductive failures. That is one of the indicators §3.4 says proves the herd's reproductive management, and the downloaded Básico report includes it ("Vacas desechadas por problemas reproductivos %").

## What it touches

- **Web, single Baja:** `app/web/src/features/animals/profile/RemoveAnimalFlow.tsx` (reason → confirm → done) and `useRemoveAnimal` in `profile/api.ts`.
- **Web, bulk Baja:** `app/web/src/features/animals/list/RemoveAnimalsDialog.tsx` and the mutation in `list/api.ts`.
- **Copy:** `app/web/src/i18n/locales/es-MX.json` and `en.json` (`animals.remove.*`).
- **API (already done):** `AnimalRemoval.repro_cull` / `RemovalPayload.repro_cull` (`bool | None`), accepted by `POST /api/animals/{id}/removal`; `app/web/src/api/schema.d.ts` already has the field. Read by `smartbell/domain/kpis.py` (`CULLING_REASONS` = VENTA_RASTRO, MUERTE).
- **Optional server guard:** `smartbell/schemas/animals.py`, to refuse `repro_cull` with other reasons.

## Approach

1. When the chosen reason is VENTA_RASTRO or MUERTE, show one more question below the reasons: "¿Fue por problemas reproductivos?" with Sí / No. Hide it for VENTA_OTRO_RANCHO and ERROR_REGISTRO, and clear the answer when the reason changes.
2. ⚙ Proposed: the answer is optional, so a Baja is never blocked; unanswered sends no `repro_cull`. Making it required is the founder's call (see Acceptance).
3. Send `repro_cull: true | false` in the removal body. In the bulk dialog the one answer applies to every selected animal (one question, not one per cow).
4. Server: add a model validator so `repro_cull` is refused (422) unless the reason is VENTA_RASTRO or MUERTE. This was the review nit left open on PR #57.
5. Out of scope: listing *which* reproductive problem (infertility, repeat breeder, abortion…). That would need an enum; open a card if the founder wants it.

## Effort

S. One conditional field in two existing dialogs, copy, one server validator and tests; the API and the KPI already exist.

## Acceptance

- [ ] Choosing Venta a rastro or Muerte in the single and bulk Baja shows the reproductive-problems question; the other reasons don't.
- [ ] Answering Sí stores `repro_cull: true` on the REMOVAL event; No stores `false`; skipping it stores nothing.
- [ ] `POST /animals/{id}/removal` with `repro_cull` and reason VENTA_OTRO_RANCHO or ERROR_REGISTRO answers 422.
- [ ] After a Sí cull, `GET /api/reports/basic` for that period shows `culled_repro` = 1 instead of "sin_datos".
- [ ] Web and API tests cover the above, and CI is green.
- [ ] Founder confirms the question copy and whether the answer should be required. (human)

## Verify

- `grep -n repro_cull app/api/smartbell/schemas/events.py app/api/smartbell/schemas/animals.py app/web/src/api/schema.d.ts` still finds the field in all three.
- `grep -n CULLING_REASONS app/api/smartbell/domain/kpis.py` still lists VENTA_RASTRO and MUERTE.
