---
id: t-cnico-de-campo-can-register-animals-not-delete
title: Técnico de campo can register animals (not delete)
summary: "Founder 2026-12-21: técnicos receive the calves, so TECNICO_CAMPO gets ANIMALS_CREATE ('Altas vacas'), still no ANIMALS_DELETE. (1) add P.ANIMALS_CREATE to ROLE_PRESETS[TECNICO_CAMPO] in app/api/smartbell/security/permissions.py; (2) data migration (next free number; 0017 is #85's) adding ANIMALS_CREATE to existing técnico memberships, since effective() honours stored codes; (3) docs/domain-model.md §7.8: Altas vacas, Técnico ✓; (4) verify the calving flow's calf registration and web gates (Nuevo animal on Tareas/Vacas, can('ANIMALS_CREATE')) follow it. Tests for preset and migration."
---

# Técnico de campo can register animals (not delete)

## Problem

Técnicos de campo receive the calves, but their role can't register animals. In the calving flow,
"Registrar" creates the calf first, so it is refused with a 403 and the calving isn't recorded
either. Only "Registrar después" works for them.

## Why

The person standing next to the newborn should register it. Waiting for a Médico or the Dueño leaves
"registrar vaquilla" reminders open and the herd count short. Founder decision, 2026-12-21.

## What it touches

- `app/api/smartbell/security/permissions.py`: the role preset.
- `app/api/migrations/versions/0018_tecnico_animals_create.py`: stored codes in `memberships` and
  open `invitations`.
- `docs/domain-model.md` §7.8: the matrix, which `tests/test_permissions.py` reads cell by cell.
- Tests in `app/api/tests` and `app/web/src/features`. No web source changes.

## Approach

Groomed 2026-12-21. The premise holds: the preset lacked the code, and `effective()` honours the
stored list capped by the preset, so existing members need the migration as well as the preset.

- **Preset:** `ANIMALS_CREATE` yes, `ANIMALS_DELETE` still no. Without it a técnico also can't
  retire a dam through "Estatus vaca madre" (the API refuses, the form offers only "Viva").
- **Members:** every técnico membership gets the code, trimmed lists included. The role could not
  hold it before, so nobody can have switched it off on purpose.
- **Invitations (assumed, not in the summary):** accepting one copies its stored codes, so open
  técnico invitations get the code too. Invitations whose sender doesn't hold it are left alone,
  because accepting them would then be refused as `invitation_revoked`.
- **Side effect, accepted:** nobody can edit a member who holds a code they lack. So an Admin whose
  "Altas vacas" was switched off can no longer edit técnicos, as already happens with Médicos.
- **Migration number:** 0018, because 0017 is #85's. It is chained onto 0016 while #85 is unmerged;
  whichever PR merges second must re-chain so there is one Alembic head.
- **Calving flow and web gates (verified, no change needed):** the calf is registered with
  `POST /api/animals`, guarded by `ANIMALS_CREATE`. "Nuevo animal" (Tareas), "Agregar Vaca" (Vacas),
  `/vacas/nueva` and the profile's pending-calf banner all read `can('ANIMALS_CREATE')`. The user
  form's switches come from the API's role presets.
- **Out of scope:** the calving form doesn't check `ANIMALS_CREATE`, so a Nutriólogo still gets a 403
  on "Registrar" there ("Registrar después" works).

## Effort

S. One preset code, a data migration, one doc cell and tests.

## Acceptance

- [x] A new Técnico de campo can register an animal (201) and still can't remove one (403).
- [x] Existing técnico memberships gain `ANIMALS_CREATE` on migration; other roles don't change.
- [x] A técnico can record a calving and register its calf, which clears the reminder.
- [x] "Nuevo animal" and "Agregar Vaca" show with `ANIMALS_CREATE`, without the removal actions.
- [x] §7.8 shows Altas vacas ✓ for Técnico.
- [ ] Tests for the new code pass in CI.

## Verify

- `ls app/api/migrations/versions`: one migration per number, and `uv run alembic heads` prints one
  head.
