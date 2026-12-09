# Spike: milk withdrawal defaults (§3.6) against drug labels

Roadmap card: `docs/roadmap/withdrawal-defaults-review-check-the-3-6-table-against-drug-.md`.
Date: 2026-12-04. Research only; nothing in the product changes until the founder picks an option.

## TL;DR

- **Mexico has no class table.** SENASICA's own dairy good-practice manual says its drug annex "does not replace the product label… withdrawal times can vary from one commercial product to another" ([Manual BPP leche bovina 2019, annex 13.11, p. 151–152](https://www.gob.mx/cms/uploads/attachment/file/859832/MANUAL_DE_BPP_PRODUCCI_N_DE_LECHE_BOVINA_2019.pdf)). The label, and the vet who prescribes, decide. A class default can only be a safety net.
- **Several §3.6 values are far above every label we found** (corticoide 21 vs 0–4 days; antimicrobiano 42 vs 0–7; anti-inflammatory 42 vs ≤ 1.5 days). Others are about right (antibiótico 10 vs a 7-day maximum). Antiparasitic 42 is defensible, because the products farmers reach for most (ivermectin, doramectin) are **not allowed in lactating cows at all**.
- **Two cases §3.6 does not model:** dry-cow intramammary tubes (the withdrawal counts from *calving*), and extra-label use (the vet's number always wins).
- **Recommendation: C.** Recalibrate the class defaults now (a two-file constant change plus docs). Add a small product catalog later, once we have the founder's vets' top 10–20 products. Proposed values are in [Proposed §3.6](#proposed-36).

## How §3.6 works today

`milk_withdrawal_until = start_date + duration_days + withdrawal_days`. Constants live in `app/api/smartbell/domain/withdrawal.py` (`WITHDRAWAL_DAYS_BY_TYPE`) and are mirrored in `app/web/src/features/events/treatment/treatment.ts` (`WITHDRAWAL_BY_TYPE`). A typed value always wins. Topical is 0, heat sync 2, and anything else with no value gets `MAX_WITHDRAWAL_DAYS` = 42 (anti-inflammatory falls here today).

Labels count the withdrawal from the **last dose**. So `start + duration` must be the last dose day. That holds for daily dosing, but not for a single long-acting shot entered with the default 5-day duration: the form then adds 4 days the label doesn't ask for. See [Duration for long-acting shots](#duration-for-long-acting-shots).

## Evidence by §3.6 class

Milk withdrawal from the label unless marked. "MX" = Mexican label (SENASICA registration), "US" = FDA label. "Not in lactation" means the label forbids use in cows whose milk is for human consumption: any use there is extra-label and needs the vet's number.

### Antibiótico (today 10) · Antibacteriano (today 3) · Antimicrobiano (today 42)

Clinically these three are the same thing (an antibacterial *is* an antibiotic *is* an antimicrobial), yet §3.6 gives them 3, 10 and 42 days. That spread comes from the old table, not from pharmacology.

| Product | Active | Route | Milk withdrawal | Source |
|---|---|---|---|---|
| Duramycin 300 L.A. (MX) | oxytetracycline LA | IM | **7 days** after last dose | [Agrovet catalog](https://agrovetmarket.com.mx/resources/catalogo-digital/productos/resources/book1/catalogo-de-productos-bovinos.pdf) |
| Oxytetracycline, single labeled IM/SC (US) | oxytetracycline | IM/SC | 96 h; FARAD suggests 168 h intrauterine | [FARAD Digest 2003](https://www.farad.org/pdf/112003WithholdingRecommendations.pdf) |
| Procaine penicillin G (US) | penicillin G procaine | IM | 48 h label; 6–8 days at extra-label doses | [FARAD](https://farad.org/pdf/010122UpdateWIProcainePenicillinG.pdf) |
| Excenel RTU EZ (US) | ceftiofur HCl | IM/SC | **0** | [label via drugs.com](https://www.drugs.com/vet/excenel-rtu-ez-sterile-suspension.html) |
| Excede (US) | ceftiofur CFA | SC ear | **0** | [FDA FOI](https://animaldrugsatfda.fda.gov/adafda/app/search/public/document/downloadFoi/733) |
| Tylo-Combisone (MX) | tylosin + gentamicin + dexamethasone | IM | **4 days** | Agrovet catalog |
| Enroflox 20 L.A., Enroflox M L.A. (MX) | enrofloxacin (± meloxicam) | SC/IM | not in lactation | Agrovet catalog |
| Proxifen 23 L.A. (MX) | oxytetracycline + ketoprofen | IM | not in lactation | Agrovet catalog |
| Metri-Cef 3 (MX) | cephalexin + neomycin + cloxacillin | intrauterine | **0** | Agrovet catalog |

Lactating-cow intramammary tubes (treat mastitis in a milking cow):

| Product | Active | Milk withdrawal | Source |
|---|---|---|---|
| Cefa-Milk Forte (MX) | cephalexin + gentamicin | 5 milkings after last tube (≈ 2.5 days on 2×) | Agrovet catalog |
| Spectramast LC (US) | ceftiofur HCl | 72 h | [AHI intramammary chart 2025](https://www.animalhealthinternational.com/getmedia/2e30af83-8188-401c-b25c-cb891529b332/26AH2316380u_Cattle_IntramammaryTreatments.pdf), [21 CFR 526.313](https://www.law.cornell.edu/cfr/text/21/526.313) |
| ToDAY (US) | cephapirin sodium | 96 h | AHI chart |
| PolyMast (US) | hetacillin | 72 h | AHI chart |
| Amoxi-Mast (US) | amoxicillin | 60 h | AHI chart |
| Masti-Clear (US) | procaine penicillin G | 60 h | AHI chart |

**Finding:** labeled lactating-cow antibiotics run 0–7 days, and most intramammary tubes 2.5–4 days. 10 days is above every label. 42 for "antimicrobiano" has no support, and 3 for "antibacteriano" is shorter than the longest label (7) we found.

### Corticoide (today 21)

| Product / regimen | Milk withdrawal | Source |
|---|---|---|
| Dexamethasone, single IM (FARAD) | 1 day | [USU dairy vet newsletter 2012](https://extension.usu.edu/dairy/files/UtahStateDairyVetNewsletterSept2012.pdf) |
| Dexamethasone, most injectable label uses (CgFARAD) | 96 h | via [Chicoine et al. 2024](https://onlinelibrary.wiley.com/doi/10.1111/jvp.13409) |
| Dexamethasone, common extra-label regimen | 48 h | [Chicoine et al. 2024](https://onlinelibrary.wiley.com/doi/10.1111/jvp.13409) |
| Tylo-Combisone (MX, with dexamethasone) | 4 days | Agrovet catalog |

**Finding:** 0–4 days. 21 is five times the longest value.

### Antiinflamatorio (today none → 42)

| Product | Active | Milk withdrawal | Source |
|---|---|---|---|
| Banamine IV (US) | flunixin | 36 h label; 72 h FARAD extra-label | [Merck Vet Manual](https://www.merckvetmanual.com/reproductive-system/mastitis-in-large-animals/mastitis-in-cattle) |
| Tolfén L.A. 8% (MX) | tolfenamic acid | at most 1 milking after last dose | Agrovet catalog |
| Ketoprofen / meloxicam combos (MX: Proxifen, Enroflox M) | ketoprofen, meloxicam | not in lactation | Agrovet catalog |

**Finding:** labeled NSAIDs for lactating cows are ≤ 1.5 days (3 days extra-label). Today's 42 days throws away six weeks of milk after a single flunixin shot.

### Antiparasitario (today 42)

| Product | Active | Route | Milk withdrawal | Source |
|---|---|---|---|---|
| Eprimec Zero Pour On (MX) | eprinomectin | pour-on | **0** | Agrovet catalog |
| FBZ 12.5% (MX) | fenbendazole | oral | 3 days | Agrovet catalog |
| Albendazole (general) | albendazole | oral | 3–5 days | [Merck Vet Manual (es)](https://www.merckvetmanual.com/es-us/farmacolog%C3%ADa/antihelm%C3%ADnticos/periodos-de-retenci%C3%B3n-despu%C3%A9s-del-tratamiento-antihelm%C3%ADntico) |
| Triverfén 22.2 (MX) | triclabendazole + fenbendazole + ivermectin | oral | **28 days** | Agrovet catalog |
| Bovimec 3.15% (MX) | ivermectin LA | SC | not in lactation | Agrovet catalog |
| Dectomec L.A. (MX) | doramectin | SC | not in lactation, nor 50 days before calving | Agrovet catalog |

**Finding:** 0 to 28 days on label, and the most common injectable endectocides are banned in lactation. Ivermectin residues have been measured in milk for about 18 days (same Merck page). For an unnamed antiparasitic, 42 is the honest safety net. The real fix is the catalog, so a farmer using eprinomectin isn't charged 42 days.

### Antiséptico (today 3) · Antimicótico (today 3)

No labeled systemic product for lactating cows was found in either class. Teat dips and topical antiseptics are already 0 through the TOPICO presentation rule. Intrauterine antibiotics (Metri-Cef 3) are 0 on the Mexican label. Intrauterine iodine or antifungals have no label we could find.

**Finding:** no evidence for or against 3. Keep it, and ask the vets (open question 2).

### Sincronización (today 2)

Labels are 0 (dinoprost, cloprostenol, GnRH, CIDR; sources in `medical-treatment-by-kind-figma-form-and-per-kind-milk-withd`). The Mexican buserelin (Conceptase) label also says "sin periodo de retiro en leche y carne" (Agrovet catalog). Handled by that card. This spike agrees: **0**.

## Cases §3.6 does not cover

### Dry-cow intramammary therapy

The cow is not milked while dry, so the withdrawal that matters is **after calving**, and it depends on the dry period being at least the label minimum:

| Product | Min. days from tube to calving | Milk withhold after calving | Source |
|---|---|---|---|
| ToMORROW (US) | 30 | 72 h | AHI chart |
| Quartermaster (US) | label | 96 h (BI) vs 72 h (Merck chart): conflict, use 96 | [BI technical bulletin](https://docs.boehringer-ingelheim.com/AH/ToMORROW_Competitive_Technical%20Bulletin.pdf) |
| Orbenin-DC (US) | 28 | 0 | AHI chart, [Merck detailer](https://www.merck-animal-health-usa.com/offload-downloads/dry-cow-management-detailer-3) |
| Dry-Clox (US) | 30 | not stated beyond "not within 30 days of calving" | AHI chart |
| Spectramast DC (US) | 30 | 0 (AHI) vs 72 h (MN fact sheet): conflict | AHI chart, [MDA](https://www.mda.state.mn.us/sites/default/files/inline-files/Cephalosporin.pdf) |
| Cefa-Sec (MX) | — | "Leche: 45 días" from the dry-off infusion | Agrovet catalog |
| Cepravin (EU) | 54 | 96 h | [EU label](https://medicines.health.europa.eu/veterinary/en/node/524294/printable/pdf) |

**Rule to adopt:** for a dry-cow tube, `milk_withdrawal_until = max(treatment_date + label_days, calving_date + post_calving_days)`. Without a product, use **45 days from the tube** (Cefa-Sec, the longest Mexican label) **and at least 4 days after calving** (96 h, the longest US/EU post-calving value). If the cow calves early, inside the product's minimum dry period, the post-calving default no longer covers it: the app should say "calved early after dry-cow therapy: ask your vet / test the milk" rather than guess.

This needs the API to know a treatment is a dry-cow tube. Today there is no such flag: the `Treatment` presentation is TOPICO / ORAL / INYECCION, with no intramammary route. It is a build-card item, not a constant change.

### Extra-label use

Mexican rules put the withdrawal in the prescription: the vet must write "la vía de administración, dosificación… y el periodo de retiro" ([SENASICA, Guía para el buen uso de productos farmacéuticos veterinarios](https://www.gob.mx/cms/uploads/attachment/file/718536/Gu_a_para_buen_uso_de_productos_farmaceuticoss.pdf), "Responsabilidad del Médico Veterinario"). FARAD's extra-label numbers are routinely 2–3× the label (penicillin 48 h → 6–8 days; flunixin 36 → 72 h). A class default can never cover extra-label use. So:

- the typed value always wins (already true: `withdrawal_days` overrides, and `withdrawalEdited` stops re-suggestion);
- the helper text should say so: "Usa el retiro que indica la etiqueta o tu veterinario. Si el producto no está aprobado para vacas en lactancia, pide el dato a tu veterinario.";
- products whose label says "not in lactation" (enrofloxacin, ivermectin LA, doramectin, the ketoprofen/meloxicam combos) should, once the catalog exists, block the pre-fill and ask for the vet's number.

### Duration for long-acting shots

A single LA injection (Duramycin 300 L.A., Excede, Bovimec) is one dose. With the default 5-day duration the app adds 4 days. Fine as a safety margin but it inflates every LA treatment. The catalog would set duration 1 for LA products. Until then, document it in helper text.

## Options

**A. Recalibrated class defaults.** Change the constants to the longest common *label* value per class. Cheap (two constant maps, docs, tests), safe for products used on label, and recovers most of the milk lost to corticoid and anti-inflammatory defaults. It still overcharges eprinomectin and ceftiofur users, and can't model dry-cow tubes.

**B. Product catalog.** Pick the product; pre-fill its label withdrawal, duration and "not in lactation" flag; class default only as the fallback. Right answer per product, and the only way to get ceftiofur 0 and eprinomectin 0. Needs a maintained dataset (no Mexican public API: SENASICA publishes registration lists, not withdrawals, and catalogs are PDFs), a picker, and a data-ownership decision. Weeks of work plus upkeep.

**C. Both: A now, B later.** A removes the worst errors this sprint. B starts small, with the 10–20 products the founder's vets actually use, which is the data we still don't have.

## Recommendation: C

Ship A now and open B as a separate, founder-scoped card. The evidence shows A fixes the costly errors (21 → 4, 42 → 3, 42 → 7) without making anything less safe on-label. B is where the remaining precision is, but it depends on a product list only the founder's vets can give.

### Proposed §3.6

Days after the last dose (`start + duration`). Proposed text for `docs/domain-model.md` line 118:

| Class | Today | Proposed | Why |
|---|---|---|---|
| Antibiótico | 10 | **7** | Longest MX lactating label found (oxytetracycline LA); covers all intramammary lactating tubes (≤ 4 d) |
| Antibacteriano | 3 | **7** | Same drugs as antibiótico; 3 was shorter than the longest label |
| Antimicrobiano | 42 | **7** | Same drugs as antibiótico; 42 had no source |
| Corticoide | 21 | **4** | Longest value found: CgFARAD 96 h, MX combo 4 d |
| Antiinflamatorio | — (42) | **3** | Flunixin 36 h label, 72 h FARAD extra-label; tolfenamic ≤ 1 milking |
| Antiparasitario | 42 | **42** (keep) | Labels 0–28 d, and common injectables are banned in lactation; residue ~18 d for ivermectin |
| Antiséptico | 3 | 3 (keep) | No label found; topical is already 0 |
| Antimicótico | 3 | 3 (keep) | No label found; confirm with vets |
| Sincronización | 2 | **0** | Labels 0 (decided in the medical-treatment card) |
| Tópico | 0 | 0 | Unchanged |
| Quirúrgico | user | user | Unchanged (the drug given with it decides) |
| Unknown / none | 42 | 42 | Unchanged (founder decision 2026-10-31) |
| **Dry-cow intramammary** (new) | — | **45 d from tube, and ≥ 4 d after calving** | Cefa-Sec MX 45 d; ToMORROW / Quartermaster / Cepravin ≤ 96 h post-calving |

Also proposed for line 56 (the Treatment fields): "withdrawal_days (the form pre-fills the type's §3.6 value, a typed or vet-prescribed value always wins, and a surgery's is entered by hand; left empty, §3.6 applies)".

`MAX_WITHDRAWAL_DAYS` stays 42, but it must become an explicit constant: today it is `max(WITHDRAWAL_DAYS_BY_TYPE.values())`, and with these values it would still be 42 only because antiparasitic keeps 42.

### Follow-up cards (after the founder chooses)

1. **Recalibrate §3.6 defaults (A).** `withdrawal.py`, `treatment.ts`, explicit `MAX_WITHDRAWAL_DAYS = 42`, helper text about label/vet, domain-model §3.6 and line 56, tests. Existing events keep their stored `withdrawal_days`. Only events saved with an empty value would re-project, so check whether any exist before shipping. Size S.
2. **Dry-cow therapy withdrawal.** An intramammary route or a "terapia de secado" flag on the treatment, and the projection rule above at calving, with the early-calving warning. Size M.
3. **Edit withdrawal days after saving.** Today the event detail's Editar on an illness, accident or medical treatment changes only the comment (`EventDetailDialog.tsx`), so a farmer whose vet gives a different number after the event is saved can't correct it, except by deleting and re-recording, or by a Cambio de tratamiento for an illness or accident. The API's `editEvent` already accepts a replacement payload and re-projects `milk_withdrawal_until`, so this is web work: make the treatment block (at least duration and withdrawal days) editable. Found 2026-12-09. Size S. Worth shipping with card 1, since the new, shorter defaults make vet corrections more likely.
4. **Product catalog (B).** Starts from the founder's vets' top 10–20 products. Size M–L, scoped after the list arrives.

## Open questions for the founder

1. Which 10–20 products do your vets use most (brand and active)? This decides the catalog's first rows, and it would confirm or move the antibiotic 7 and antiparasitic 42.
2. Antiséptico and antimicótico: what is given non-topically (intrauterine iodine? antifungal tubes?), and with what withdrawal?
3. Should the antibiótico / antibacteriano / antimicrobiano split stay in the form? It confuses farmers and the evidence says they are one class. Merging them is a UI and data change, so it is not proposed here.

## Limits of this research

- The FARM/NMPF 2026 Drug Residue Manual (the US reference table) refused automated download (HTTP 403), so the US values come from labels, FDA/CFR text, FARAD and the AHI 2025 intramammary chart instead.
- The Mexican label values come from one manufacturer's catalog (Agrovet Market). Other brands of the same active can differ. That is the reason for B.
- Two dry-cow tubes have conflicting post-calving values between sources (Quartermaster 72 vs 96 h, Spectramast DC 0 vs 72 h). The proposed defaults use the longer value.
