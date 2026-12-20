---
id: medical-treatment-by-kind-figma-form-and-per-kind-milk-withd
title: Medical treatment by kind: Figma form and per-kind milk withdrawal
summary: "The medical treatment form asks for an illness drug (antibiotic, antiseptic…), which doesn't fit a heat sync, vaccine or bST. Match Figma (kind, date, description) and pre-fill the withdrawal from the kind, using label values."
---

# Medical treatment by kind: Figma form and per-kind milk withdrawal

## Problem

The founder found this while testing #50. "Registro de tratamiento médico" (ID03) asks for the kind (Sincronización hormonal para celo, Hormonas de crecimiento, Reducción de producción de leche, Vacunas, Otros), then a second "Tipo de tratamiento" that lists illness drugs (Antibiótico, Antiséptico, Quirúrgico…). A heat sync, a vaccine or bST is none of those, so the farmer has to pick a drug that doesn't apply. The two fields share a name, which confuses things further. The Figma frame ([M 2071:260359](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2071-260359)) has no drug block: kind, date and description only.

The drug block is there because the API's `MedicalTreatmentPayload.treatment` is a required `Treatment`, whose `type` is the illness-drug enum. Milk withdrawal (§3.6) is computed from it.

## Why

Milk withdrawal is the safety rule the app exists to protect: a wrong default either dumps good milk or ships residue. Here the kind already decides the right answer for most cases. Asking for a drug class instead gives the wrong default (e.g. Antibiótico's 10 days for a vaccine that has none), and invites guessing.

## What it touches

- API: `app/api/smartbell/schemas/events.py` (`MedicalTreatmentPayload`: `treatment` optional, a payload-level `withdrawal_days` and `start_date`), `app/api/smartbell/domain/withdrawal.py` (default by kind), the projection that sets `milk_withdrawal_until`, `services/alert_sync.py` (§3.14 separation alert only when withdrawal > 0). A migration only if stored payloads need backfilling (existing MEDICAL_TREATMENT events keep their `treatment`).
- Web: `app/web/src/features/events/health/MedicalTreatmentForm.tsx`, `health.ts` (`medicalBody`), the profile's TreatmentBlock / `profileFacts.ts` (show the kind and its withdrawal when there is no drug), es-MX/en catalogs, `src/api/schema.d.ts` (regenerated).
- Docs: `docs/domain-model.md` §3.6 and §3.14, `docs/design-inventory/event-flows.md` 1.8.

## Approach

Form = Figma: kind (required, no default), start date, description, plus one field the frame lacks, **Tiempo fuera de producción (días)**, pre-filled from the kind with a "Sugerido" hint and "Revisa la etiqueta del producto" helper text. The user can always edit it. Same re-suggest rule as TreatmentFields: changing the kind re-suggests until the user types a value.

Proposed defaults by kind, from label evidence (founder to confirm, see Open questions):

| Kind | Proposed default | Evidence |
|---|---|---|
| Sincronización hormonal para celo | **0** (already shipped in the shared `HEAT_SYNC_WITHDRAWAL_DAYS` by `recalibrate-milk-withdrawal-defaults-3-6-to-label-values`) | Lutalyse (dinoprost): "no milk discard … for labeled uses in cattle" ([DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=6d462721-ece7-4fef-aef1-e5bb95dd0243)). CIDR (progesterone) and CIDR + Lutalyse: zero milk discard ([FDA FOI 2015](https://animaldrugsatfda.fda.gov/adafda/app/search/public/document/downloadFoi/933), [FDA FOI 2010](https://animaldrugsatfda.fda.gov/adafda/app/search/public/document/downloadFoi/715)). GnRH (Cystorelin, Factrel) and Estrumate (cloprostenol): no milk withholding ([NMPF residue manual](https://www.nmpf.org/wp-content/uploads/2015/12/2016-Residue-Manual.pdf)). Merck: the GnRH–PGF2α (Ovsynch) regimen has no milk or meat withdrawal ([Merck Vet Manual](https://www.merckvetmanual.com/reproductive-system/hormonal-control-of-the-estrous-cycle/hormonal-control-of-the-estrous-cycle-in-cattle)). |
| Hormonas de crecimiento (bST) | **0** | Posilac: "no milk discard time and no withdrawal period is required when used according to labeling" ([FDA](https://www.fda.gov/animal-veterinary/product-safety-information/bovine-somatotropin-bst), [DailyMed](https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=1d3664b8-d13d-464a-b9dc-d493a24fbdc8&audience=consumer)). Not approved in the EU; it is in Mexico. |
| Vacunas | **0**, with the label reminder | Most killed vaccines carry no milk withholding, but some products do; the label decides ([MSU Extension](https://extension.msstate.edu/publications/essential-guide-dairy-cow-vaccination-programs), [NMPF chart](https://www.nmpf.org/wp-content/uploads/file/Bovine-withdrawl-time-chart.pdf)). |
| Reducción de producción de leche | **empty, must be entered** (assumed, planner, 2026-12-19) | Meaning unclear: a dry-off aid (e.g. cabergoline, given at drying off, so no milk is sold anyway) or a diet change? The product decides. |
| Otros | **empty, must be entered** | Unknown product: same rule as Quirúrgico. |

Labels are US/EU; Mexican rules defer to the product's registered label (SENASICA). Hence the helper text on every kind.

Out of scope: the illness / accident drug table itself (see `withdrawal-defaults-review-check-the-3-6-table-against-drug-`), a product catalog.

Dependencies: #50 (health flows) merged.

## Decisions (assumed, planner, 2026-12-19)

1. Heat sync: 0, as the labels say (already shipped as `HEAT_SYNC_WITHDRAWAL_DAYS`).
2. Reducción de producción de leche: no default, required like Otros, with the existing label/vet helper text.
3. Otros: a plain number, no drug list.
4. Every kind stays editable. Helper text is the existing `events.treatment.withdrawalHelp` (label or vet), not new copy.

## Build notes

- API shape: `MedicalTreatmentPayload` takes either the old `treatment` or `start_date` (+ optional `withdrawal_days`), never both. Drugless: until = start + days, no duration; days left out fall back to the kind's default, else 42. Old events project unchanged, so no migration.
- `services/alert_sync.py` needed no change: the §3.14 alert follows the projection's withdrawal, which is None at 0 days.
- A drugless treatment is never what a follow-up follows: after illness → vaccine → cambio de tratamiento, the change is still judged as the illness and separates the milk (review fix). A typed 0 on any kind is an explicit override: no withdrawal.
- `test_the_web_form_suggests_the_same_kind_defaults` guards the web mirror of the kind table.
- The bitácora row label stays `Tratamiento médico`; the kind and days show in the event detail block.

## Effort

M: one optional field on the API payload and its withdrawal rule, a simpler form, profile display, and docs. No new screens.

## Acceptance

- [ ] The medical treatment form shows kind, start date, description and Tiempo fuera de producción, and no drug-type list.
- [ ] Each kind pre-fills its agreed default with a "Sugerido" hint; editing the days stops re-suggestion; Otros starts empty and blocks Registrar until filled.
- [ ] The API accepts a MEDICAL_TREATMENT with no `treatment`; `milk_withdrawal_until` = start + withdrawal days; 0 days raises no separation alert (§3.14); old events with a `treatment` still project the same.
- [ ] The profile's bitácora shows the kind and its days for a treatment without a drug.
- [ ] domain-model §3.6/§3.14 and event-flows 1.8 updated with the per-kind table and its sources.
- [ ] Web and API suites, typecheck and lint pass in CI.
- [ ] Compare the form with M 2071:260359 and record a heat sync and a vaccine; check the days shown and the banner (human).
