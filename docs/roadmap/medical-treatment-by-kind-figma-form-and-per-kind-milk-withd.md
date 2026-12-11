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
| Reducción de producción de leche | **ask the founder** | Meaning unclear: a dry-off aid (e.g. cabergoline, given at drying off, so no milk is sold anyway) or a diet change? |
| Otros | **empty, must be entered** | Unknown product: same rule as Quirúrgico. |

Labels are US/EU; Mexican rules defer to the product's registered label (SENASICA). Hence the helper text on every kind.

Out of scope: the illness / accident drug table itself (see `withdrawal-defaults-review-check-the-3-6-table-against-drug-`), a product catalog.

Dependencies: #50 (health flows) merged.

## Open questions (founder)

1. Heat sync: follow the labels (0) or keep §3.6's 2 days as a safety buffer?
2. What does "Reducción de producción de leche" mean on the ranch, and what default does it need?
3. Should "Otros" offer the illness drug list as an optional helper, or stay a plain number?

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
