---
id: warn-before-heat-sync-on-a-pregnant-cow
title: Warn before heat sync on a pregnant cow
summary: "Founder request 2026-12-20 (seen testing #77 on fixture cow 00002). When Sincronización hormonal para celo is chosen for a cow whose repro state is pregnant or awaiting calving, show a blocking confirm dialog: prostaglandin-based syncs can abort her. The user can still proceed (vets sometimes induce on purpose); record that the warning was acknowledged. Assumed (planner, 2026-12-20): warn + confirm, not hard block. Server returns a warning code on the event response too, so offline/queued writes surface it."
---

# Warn before heat sync on a pregnant cow

## Problem

The founder hit this on 2026-12-20 while testing #77 on fixture cow 00002. The medical treatment form (ID03) lets anyone record *Sincronización hormonal para celo* on a cow that is GESTANTE or SECA without any warning. Prostaglandin-based syncs can make a pregnant cow abort, so a misclick or a mix-up between two cows costs a pregnancy.

## Why

Protecting pregnancies is the point of a reproductive-management app. The repro state is already projected (`smartbell/domain/repro.py`, `PREGNANT_STATES = {GESTANTE, SECA}`), so the check is cheap and uses data the app already has.

## What it touches

- `app/api/smartbell/enums.py`: new `EventWarning.HEAT_SYNC_PREGNANT` (response only, not stored).
- `app/api/smartbell/schemas/event_api.py`: `EventDerived.warnings: list[EventWarning]`.
- `app/api/smartbell/schemas/events.py`: `MedicalTreatmentPayload.pregnancy_warning_acknowledged: bool | None` (stored in the JSON payload, no migration).
- `app/api/smartbell/services/events.py`: `_derive` (create and edit), `_replay`, `edit_event`.
- `app/web/src/features/events/health/{health.ts,MedicalTreatmentForm.tsx}`, `app/web/src/i18n/locales/{es-MX,en}.json`, `app/web/src/api/schema.d.ts`.

## Approach

- **Server:** on a MEDICAL_TREATMENT of kind SINCRONIZACION_CELO, project the cow *as of the event's date*, without the event itself. If she is GESTANTE or SECA, add `HEAT_SYNC_PREGNANT` to `derived.warnings` and store `pregnancy_warning_acknowledged` as sent (`false` when the client didn't confirm). Otherwise drop the flag. The flag therefore means "warned, and confirmed or not". Never refuse the write.
- An edit that leaves the flag out keeps the stored confirmation. A replay of a client id answers with the same warning (read from the stored flag).
- **Web:** Registrar opens a danger `ConfirmDialog` ("¿Sincronizar a una vaca gestante?"; the animal-kind label, so a heifer is called *vaquilla*). "Registrar de todos modos" sends `pregnancy_warning_acknowledged: true`, and Cancelar returns to the form.
- **Assumed (planner, 2026-12-20):** warn and confirm, not a hard block.
- **Assumed (builder):** the web decides from the cow's *current* `repro_state`, while the server uses her state on the start date. A heat sync backdated across a pregnancy can therefore disagree. The server is authoritative, and the gap is rare.
- **Out of scope:** the offline queue (`queue-event-writes-offline`) is not built yet. When it is, it should surface `derived.warnings` from synced responses. A declared GESTANTE baseline (set at alta) projects as GESTANTE on earlier dates too: that is existing projection behaviour, left as is.

## Effort

S. One derived check on the server plus one dialog on the web, no migration.

## Acceptance

- [x] Heat sync on a GESTANTE or SECA cow: the API records it and returns `derived.warnings == ["HEAT_SYNC_PREGNANT"]` (`tests/test_events.py`).
- [x] The payload keeps `pregnancy_warning_acknowledged` (true when confirmed, false when not). The flag is absent on an open cow, and other kinds never warn.
- [x] The cow's state on the event's date counts: a sync dated before her positive check does not warn.
- [x] Replays warn again, and edits keep the confirmation.
- [x] The web form asks first. Cancelar sends nothing, and confirming sends the flag (`health.test.tsx`).
- [x] CI is green on the PR.
- [ ] On a pregnant cow (e.g. fixture 00002), choosing Sincronización hormonal para celo and pressing Registrar shows the warning, and "Registrar de todos modos" saves it (human).

## Verify

`grep -n "HEAT_SYNC_PREGNANT" app/api/smartbell/services/events.py app/web/src/api/schema.d.ts` and `grep -n PREGNANT_STATES app/api/smartbell/domain/repro.py`.
