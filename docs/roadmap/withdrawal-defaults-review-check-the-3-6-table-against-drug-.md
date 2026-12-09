---
id: withdrawal-defaults-review-check-the-3-6-table-against-drug-
title: Withdrawal defaults review: check the §3.6 table against drug labels
summary: "The §3.6 defaults (corticoid 21, antibiotic 10…) don't match product labels, which run from 0 to several days by product. Decide: recalibrated class defaults, a product catalog, or both."
---

# Withdrawal defaults review: check the §3.6 table against drug labels

## Problem

§3.6 gives one withdrawal per drug class: corticoide 21, antibiótico 10, antiséptico/antibacteriano/antimicótico 3, antimicrobiano/antiparasitario 42, sincronización 2, tópico 0, unknown 42. Real label withdrawals are per product, not per class, and differ widely within a class. Some defaults are much longer than any label (dumping sellable milk); for some extra-label or intramammary uses the right number is longer than the class default (residue risk).

Examples found while grooming `medical-treatment-by-kind-figma-form-and-per-kind-milk-withd` (2026-12-03):

- **Antibiotics (default 10):** procaine penicillin G (Crysticillin) 48 h on label, 6–8 days at extra-label doses ([FARAD](https://farad.org/pdf/010122UpdateWIProcainePenicillinG.pdf)); oxytetracycline 96 h after a single labeled IM/SC injection, 168 h recommended for intrauterine use ([FARAD Digest 2003](https://www.farad.org/pdf/112003WithholdingRecommendations.pdf)); ceftiofur products as low as 0 (needs checking per product).
- **Corticoids (default 21):** dexamethasone 1 day (single IM, FARAD via [USU](https://extension.usu.edu/dairy/files/UtahStateDairyVetNewsletterSept2012.pdf)) to 96 h (CgFARAD, most injectable label uses), 48 h for the common extra-label regimen ([Chicoine et al. 2024](https://onlinelibrary.wiley.com/doi/10.1111/jvp.13409)). 21 days is far above all of them.
- **Anti-inflammatory (default 42, no class value):** flunixin is 36 h on the US IV label ([Merck](https://www.merckvetmanual.com/reproductive-system/mastitis-in-large-animals/mastitis-in-cattle)), 72 h FARAD extra-label.
- **Dry-cow intramammary:** withdrawal counts from calving and depends on dry-period length (e.g. Cepravin: 96 h after calving if treated ≥54 days before) ([EU label](https://medicines.health.europa.eu/veterinary/en/node/524294/printable/pdf)). §3.6 has no rule for this.
- **Heat sync (default 2):** labels say 0 (handled in the medical-treatment card).
- Mexico: product labels registered with SENASICA govern; catalogs show 0–45 days by product ([Agrovet catalog](https://agrovetmarket.com.mx/resources/catalogo-digital/productos/resources/book1/catalogo-de-productos-bovinos.pdf)). No national class table was found.

## Why

Every illness, accident and medical treatment uses this table to set `milk_withdrawal_until`, the HEALTH alert and the separation reminder. Too long costs the farmer milk on every treatment, and trains them to ignore the number; too short risks antibiotic residue in the tank (a rejected load or a fine). The founder asked for these values to rest on the best literature available.

## What it touches

A spike: research and a recommendation, no product code. Output: `docs/spikes/withdrawal-defaults.md`, and proposed edits to `docs/domain-model.md` §3.6 (and line 56). Follow-up cards for whatever is chosen (API `app/api/smartbell/domain/withdrawal.py`, web `app/web/src/features/events/treatment/treatment.ts`; both hold the §3.6 constants, confirmed 2026-12-04).

## Approach

1. List the products Mexican dairy farms most use per class (ask the founder for their vets' top 10–20; check Mexican catalogs), with each label's milk withdrawal from the registered label, FARAD/VetGram ([lactating cattle](https://vetgram.farad.org/cattle_lactating.asp)) and the NMPF residue manual.
2. Compare with §3.6 and recommend one of:
   - **A. Recalibrated class defaults** (e.g. the longest common label in the class), keeping "check the label" helper text.
   - **B. A product catalog**: pick the product, pre-fill its label withdrawal; class defaults only as the fallback.
   - **C. Both**, catalog later.
3. Cover the cases §3.6 lacks: intramammary vs systemic, dry-cow therapy counted from calving, extra-label use (the vet's number always wins).
4. Write the recommendation with sources; the founder decides; open the build card.

## Finding (2026-12-04)

See `docs/spikes/withdrawal-defaults.md`. In short: SENASICA publishes no class table and defers to each label. Corticoid (21), antimicrobiano (42) and anti-inflammatory (42) are far above every label found. The recommendation is **C**: recalibrate now (antibiótico/antibacteriano/antimicrobiano 7, corticoide 4, antiinflamatorio 3, sincronización 0, antiparasitario stays 42), add a dry-cow rule (45 d from the tube and ≥ 4 d after calving), and build a product catalog once the founder's vets name their top products. Three open questions for the founder are listed at the end of the spike.

Assumption: the FARM/NMPF manual blocked automated download, so US values come from labels, FDA/CFR and FARAD instead.

## Effort

S: research and a written recommendation, about a day. The build it leads to is sized separately.

## Acceptance

- [x] `docs/spikes/withdrawal-defaults.md` lists, per §3.6 class, common products with their label milk withdrawal and a source link.
- [x] It recommends A, B or C with the reasoning and the proposed new §3.6 values.
- [x] It covers dry-cow intramammary therapy and extra-label use.
- [ ] The founder has chosen an option and the follow-up card exists in the backlog (human).
