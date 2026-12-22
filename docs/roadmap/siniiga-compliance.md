---
id: siniiga-compliance
title: Flag animals with no SINIIGA and ask at onboarding if the ranch has them all
summary: "SINIIGA stays optional, but ranches see which animals are missing it: onboarding keeps the legacy yes-or-no question, lists mark and filter animals without one, and ranches that said yes get a task to finish."
verifiedAt: 2026-12-22
---

# Flag animals with no SINIIGA and ask at onboarding if the ranch has them all

## Problem

SINIIGA is Mexico's national cattle ID. A farmer may not have every number, which is allowed, but today nothing tells them which records are incomplete.

## Why

Requested by the user on 2026-10-31. Ranches need to know what is missing from their records.

**Depends on:** `animal-lists`, `onboarding-hub`, `tasks-engine`.

## What it touches

`Ranch.has_siniiga_numbers` (boolean), a checkbox in onboarding, an animal-list badge and filter, a count on `GET /animals`, an automatic task.

**Inventory:** `docs/domain-model.md` §7.7. No Figma frame exists. The live app already has this: `onboarding_step03_insight1` (`/Users/juan/Development/smartbell-flutterflow/smartbell`, read-only) has a checkbox, "I have my cows SINIIGA numbers", saved to `Ranches.siniigaNumbers`. Reuse its wording with the existing form, chip and task components.

## Approach

Carries forward the live app's yes-or-no question, with its copy "Tengo los números SINIIGA de mis vacas", shown before the first cow as in the live app. It can be changed in ranch configuration.

One change from the live app: there, answering no hides the SINIIGA field and skips validation. Here the field always shows and stays optional, because the V4 unified form shows it for everyone and a ranch can get numbers later.

Every active animal without a number shows a "Sin SINIIGA" chip, and the list gets a "Sin SINIIGA" filter and count, whatever the answer. A ranch that answered yes also gets one automatic task, listing the count, that closes when none are missing.

## Audit (2026-12-22)

- `Ranch.has_siniiga_numbers` shipped with `core-data-model` (migration 0002), and the legacy import already fills it from `siniigaNumbers` (missing means no). The only migration is 0019: `tasks.kind` takes `MISSING_SINIIGA`.
- `onboarding-hub` is not built; `/primera-vaca` was a placeholder. This card puts the question there and goes on to the existing registration form. `onboarding-hub` builds its flow around `features/onboarding/FirstCowPage.tsx`.
- No screen could add a SINIIGA to an animal already registered, so a task could never have been finished. The profile now has a SINIIGA line with Cambiar.

## Decisions and assumptions

All assumed (builder, 2026-12-22):

- **Task:** kind `MISSING_SINIIGA`, source SYSTEM, "Agregar el SINIIGA de {n} animales". It follows the other rule tasks: re-checked on `GET /tasks` and by the daily job, not completable by a click, carried to today. It sorts with one-off user tasks, after health and reproduction. It comes back if an animal is later registered without a number, and changing the answer to no drops it.
- **Task detail lists the animals** of every kind (first 100), each opening its profile. Calves and steers count but have no list of their own.
- **Semen-only bulls are not flagged or counted.** They aren't on the ranch (they leave its head count, and their tasks close), and a catalogue bull may have no SINIIGA, so a ranch that said yes could never finish.
- **`GET /animals`** takes `missing_siniiga=true` and returns `missing_siniiga_count`, of the animals matching the filters. The list's chip shows the count for the open tab and toggles the filter.
- **Ranch configuration:** the answer saves on its own, outside the name and address form, which requires an address. Only Dueño and Administrador may change it.
- **Never asked** (null: ranches created before this card) behaves as no: chip and filter, no task.
- **Without signal** the chip, count, filter and the task's animals come from the herd saved on the device. Changing a SINIIGA or the ranch's answer needs signal.
- **Fixture herd:** every third animal of each list has no number.

## Effort

S.

## Acceptance

- [x] Onboarding stores the yes-or-no answer before the first cow, and it can be changed in ranch configuration.
- [x] The SINIIGA field shows and validates whatever the answer.
- [x] An animal with no SINIIGA shows the chip, and the filter and count match the fixture herd.
- [x] A ranch that answered yes gets one task, which closes when the last number is added.
- [x] A ranch that answered no gets the chip and filter but no task.
- [ ] Chip wording approved (human).
- [x] Tests for the new code pass in CI.
