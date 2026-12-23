---
id: mark-a-removal-as-a-reproductive-cull
title: Mark a removal as a reproductive cull
summary: "Ask '¿Fue por problemas reproductivos?' (Sí, No, No sé) in the Baja flow for VENTA_RASTRO/MUERTE that sets RemovalPayload.repro_cull (added by kpi-engine), so the 'Desechadas por problemas reproductivos' KPI has data."
verifiedAt: 2026-12-23
---

# Mark a removal as a reproductive cull

## Problem

The Básico report's "Desechadas por problemas reproductivos" KPI has no data. The Baja never asks why a cow was culled, so the report shows `null` with `reason: "sin_datos"` whenever there were culls in the period.

## Why

`kpi-engine` (PR #57) shipped the KPI and the storage for it, but nothing writes it. Once the Baja asks, the report can show the share of culls that are reproductive failures. That is one of the indicators §3.4 says proves the herd's reproductive management, and the downloaded Básico report includes it ("Vacas desechadas por problemas reproductivos %").

## What it touches

- **Web, single Baja:** `app/web/src/features/animals/profile/RemoveAnimalFlow.tsx` (reason → confirm → done) and `useRemoveAnimal` in `profile/api.ts`.
- **Web, bulk Baja:** `app/web/src/features/animals/list/RemoveAnimalsDialog.tsx` and the mutation in `list/api.ts`.
- **Copy:** `app/web/src/i18n/locales/es-MX.json` and `en.json` (`animals.remove.*`); the question is shared by both dialogs, whose other copy lives in `animals.remove.*` (bulk) and `profile.baja.*` (single).
- **Shared web code (new):** `app/web/src/features/animals/reproCull.ts` (which reasons ask, what is sent) and `ReproCullQuestion.tsx`.
- **API (already done):** `AnimalRemoval.repro_cull` / `RemovalPayload.repro_cull` (`bool | None`), accepted by `POST /api/animals/{id}/removal`; `app/web/src/api/schema.d.ts` already has the field. Read by `smartbell/domain/kpis.py` (`CULLING_REASONS` = VENTA_RASTRO, MUERTE).
- **Optional server guard:** `smartbell/schemas/animals.py`, to refuse `repro_cull` with other reasons.

## Approach

Decided by the founder (2026-12-03): always ask, three answers, required in the screen only.

1. When the chosen reason is VENTA_RASTRO or MUERTE, show "¿Fue por problemas reproductivos?" below the reasons, with three answers: **Sí · No · No sé**. Hide it for VENTA_OTRO_RANCHO and ERROR_REGISTRO, and clear the answer when the reason changes.
2. **Required in the screen:** Confirmar stays disabled until one of the three is picked. "No sé" always counts, so nobody is ever stuck.
3. Body: Sí sends `repro_cull: true`, No sends `false`, No sé sends nothing (the KPI reads it as no answer, same as a cull never asked). In the bulk dialog the one answer applies to every selected animal; "No sé" is the honest pick for a mixed batch.
4. **Never required on the server.** Calf registration (dam marked MUERTA_DESECHO / VENDIDA_RASTRO, retired by `services/animals.py` with no dialog) and the legacy Firestore import write removals with no one to ask; a server rule would make them fail. The server only adds a model validator that refuses `repro_cull` unless the reason is VENTA_RASTRO or MUERTE (422). That was the review nit left open on PR #57.
   Assumed: `false` is refused with the other reasons too, not only `true`; an explicit `null` is accepted, since it says nothing.
5. Out of scope: listing *which* reproductive problem (infertility, repeat breeder, abortion…). That would need an enum; open a card if the founder wants it.

## Effort

S. One conditional field in two existing dialogs, copy, one server validator and tests; the API and the KPI already exist.

## Acceptance

- [x] Choosing Venta a rastro or Muerte in the single and bulk Baja shows the reproductive-problems question; the other reasons don't.
- [x] Confirmar is disabled until Sí, No or No sé is picked (single and bulk).
- [x] Sí stores `repro_cull: true` on the REMOVAL event; No stores `false`; No sé stores nothing.
- [x] A calf registered with dam status MUERTA_DESECHO or VENDIDA_RASTRO still saves, and the legacy import still imports removals (no server requirement).
- [x] `POST /animals/{id}/removal` with `repro_cull` and reason VENTA_OTRO_RANCHO or ERROR_REGISTRO answers 422.
- [x] After a Sí cull, `GET /api/reports/basic` for that period shows `culled_repro` = 1 instead of "sin_datos".
- [x] Web and API tests cover the above, and CI is green.
- [x] Founder checks the question copy and the three answers in the Baja on a phone. (human: tested and approved 2026-12-23)

## Verify

- `grep -n repro_cull app/api/smartbell/schemas/events.py app/api/smartbell/schemas/animals.py app/web/src/api/schema.d.ts` still finds the field in all three.
- `grep -n CULLING_REASONS app/api/smartbell/domain/kpis.py` still lists VENTA_RASTRO and MUERTE.
