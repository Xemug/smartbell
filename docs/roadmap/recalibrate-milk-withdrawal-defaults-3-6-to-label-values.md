---
id: recalibrate-milk-withdrawal-defaults-3-6-to-label-values
title: Recalibrate milk withdrawal defaults (§3.6) to label values
summary: "Founder approved 2026-12-09 (option A of docs/spikes/withdrawal-defaults.md). Server + web constants: Antibiótico 7, Antibacteriano 7, Antimicrobiano 7 (founder: keep the three types SEPARATE in the form), Corticoide 4, Antiinflamatorio 3 (explicit, no longer falls to 42), Antiparasitario 42, Antiséptico 3, Antimicótico 3, Sincronización 0, Tópico 0, Quirúrgico user-entered, unknown 42. Make MAX_WITHDRAWAL_DAYS = 42 an explicit constant. Helper text under the field: 'Usa el retiro que indica la etiqueta o tu veterinario. Si el producto no está aprobado para vacas en lactancia, pide el dato a tu veterinario.' Update domain-model.md §3.6 and line 56. Existing events keep their stored withdrawal_days; check for events saved with an empty value (they would re-project) and report the count. Tests. Coordinate sync=0 with medical-treatment-by-kind."
---

# Recalibrate milk withdrawal defaults (§3.6) to label values

## Problem

The §3.6 class defaults pre-fill "Tiempo fuera de producción" and apply whenever a treatment is saved with no withdrawal. Several are far above every drug label we found (`docs/spikes/withdrawal-defaults.md`): corticoide 21 days against 0–4, antimicrobiano 42 against 0–7, and antiinflamatorio had no value, so it fell to the 42-day maximum after a single flunixin shot. A farmer who accepts the suggestion throws away weeks of good milk.

## Why

Milk withdrawal is the safety rule the app exists to protect. A default that is wildly too long teaches farmers to overwrite it by guesswork, which is how residue ends up in the tank. The founder approved option A of the spike on 2026-12-09: the longest common label value per class, with the label or the vet's number always winning.

## What it touches

- API: `app/api/smartbell/domain/withdrawal.py` (`WITHDRAWAL_DAYS_BY_TYPE`, `HEAT_SYNC_WITHDRAWAL_DAYS`, `MAX_WITHDRAWAL_DAYS`). Used by the projection in `domain/repro.py`, so `milk_withdrawal_until`, the §3.14 separation alert and the MILK_WITHDRAWAL reminder/task all follow.
- Web: `app/web/src/features/events/treatment/treatment.ts` (the mirrored table) and `TreatmentFields.tsx` (helper text under the field), `src/i18n/locales/{es-MX,en}.json` (`events.treatment.withdrawalHelp`).
- Docs: `docs/domain-model.md` §3.6 (line 118) and the Treatment fields (line 56).
- Tests: `tests/domain/test_repro_withdrawal.py`, `tests/test_events.py`, `tests/test_alert_engine.py`, `tests/test_herd_counts.py`; web `treatment.test.tsx`, `health.test.tsx`.

## Approach

Constants, as approved:

| Class | Was | Now |
|---|---|---|
| Antibiótico | 10 | 7 |
| Antibacteriano | 3 | 7 |
| Antimicrobiano | 42 | 7 |
| Corticoide | 21 | 4 |
| Antiinflamatorio | none → 42 | 3 (explicit) |
| Antiparasitario | 42 | 42 |
| Antiséptico | 3 | 3 |
| Antimicótico | 3 | 3 |
| Sincronización | 2 | 0 |
| Tópico | 0 | 0 |
| Quirúrgico | user-entered | user-entered (the drug given with it decides) |
| Unknown | 42 | 42 |

- The three antibacterial classes stay separate in the form (founder).
- `MAX_WITHDRAWAL_DAYS = 42` is now an explicit constant on both sides, not `max()` of the table, so lowering a class can never lower the safety net.
- Helper text under the field, always shown (after "Sugerido: N días." when there is a suggestion): "Usa el retiro que indica la etiqueta o tu veterinario. Si el producto no está aprobado para vacas en lactancia, pide el dato a tu veterinario."
- A parity test in the API suite reads `treatment.ts` and fails if the web table, maximum or heat-sync value drift from the server.
- Sincronización = 0 is set here, in the shared constant, so `medical-treatment-by-kind-…` inherits it and needn't change it again (noted on that card). With 0 days a heat sync no longer separates the milk (§3.14: medical treatments only when withdrawal > 0). A typed value still wins.
- Out of scope: dry-cow tubes, the product catalog, editing withdrawal after saving (spike follow-ups 2–4).

### Existing events

Stored `withdrawal_days` are kept: re-projection uses them, and only a treatment saved with **no** value picks up the new table. Who could have saved one:

- The web forms: no. `toTreatment` has required a withdrawal and sent it as a number since the forms shipped (2026-11-28, `9ecb429f`).
- The legacy Firestore import: no. It writes only CALVING, REMOVAL and WEIGHT events.
- The fixture herd seed: no. Its `treatment()` helper always sets `withdrawal_days`.
- Direct API callers: possible, since the schema accepts `null`.

So the expected count is 0. Not run against staging or production from the build agent (no access). To check:

```sql
SELECT type, count(*) FROM events
WHERE (payload->'treatment' IS NOT NULL AND payload->'treatment'->>'withdrawal_days' IS NULL)
   OR (payload->'new_treatment' IS NOT NULL AND payload->'new_treatment'->>'withdrawal_days' IS NULL)
GROUP BY type;
```

Any rows found would move to the new, mostly shorter, default at their next re-projection.

## Effort

S: two constant maps, one hint, two catalog strings, docs and test updates.

## Acceptance

- [x] API and web defaults match the table above; `MAX_WITHDRAWAL_DAYS` = 42 is explicit on both sides.
- [x] A parity test fails if the web table drifts from the API.
- [x] Heat sync defaults to 0 and no longer separates the milk; a typed value still wins.
- [x] Stored `withdrawal_days` are kept on re-projection; an empty one projects from the new table (domain tests).
- [x] The helper text shows under "Tiempo fuera de producción", with or without a suggestion.
- [x] `docs/domain-model.md` §3.6 and line 56 updated.
- [x] CI is green on the PR.
- [ ] Run the SQL above on production and confirm the count of events with an empty withdrawal (human).
- [ ] Record an illness with Corticoide and with Antiinflamatorio, and a heat sync; see 4, 3 and 0 days suggested and the helper text (human).

## Verify

`grep -n "WITHDRAWAL" app/api/smartbell/domain/withdrawal.py app/web/src/features/events/treatment/treatment.ts` should show the table above. The parity test `test_the_web_form_suggests_the_same_table` guards drift.
