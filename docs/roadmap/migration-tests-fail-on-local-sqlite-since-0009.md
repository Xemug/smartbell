---
id: migration-tests-fail-on-local-sqlite-since-0009
title: Migration tests fail on local SQLite since 0009
summary: "tests/test_migrations.py downgrade checks fail on local SQLite runs (seen on origin/main by the calving and health workers when Docker is down) since 0009_group_name_unique; CI on Postgres passes. Make them pass or skip cleanly on SQLite so local runs are green."
---

# Migration tests fail on local SQLite since 0009

## Problem

Without `TEST_DATABASE_URL` (Docker down), `app/api/tests/test_migrations.py` fails on SQLite:
`test_downgrade_base_removes_every_table` and `test_0009_downgrade_drops_the_name_index` die with
`no such index: uq_groups_ranch_id_lower_name` on 0009's downgrade. CI runs Postgres, so it stays
green. Workers then can't tell a real failure from this known one.

**Root cause (groomed 2026-12-02):** the breakage comes from 0010, not 0009. On SQLite,
`0010_bull_groups.py`'s `batch_alter_table("groups")` rebuilds the table from reflection
(copy-and-move). Reflection can't see the expression index `(ranch_id, lower(name))` that 0009
created ("Skipped unsupported reflection of expression-based index"), so the rebuild silently drops
it. At head the SQLite schema has no case-insensitive name uniqueness, and 0009's downgrade then
tries to drop an index that's gone. Postgres alters in place, so it's unaffected.

## Why

A red local suite hides real regressions, and the test DB at head was quietly missing a constraint
the app relies on (one potrero name per ranch).

## What it touches

- `app/api/migrations/versions/0010_bull_groups.py`: re-creates the index after each batch rebuild,
  on SQLite only.
- `app/api/tests/test_migrations.py`: regression test.

## Approach

Fix the cause, don't skip the tests: after the batch block in both `upgrade()` and `downgrade()`
of 0010, re-create `uq_groups_ranch_id_lower_name` when the dialect is SQLite. The Postgres path is
unchanged, so production (already at 0010) is unaffected and nothing re-runs there. A future batch
migration on `groups` will need the same treatment; the 0010 docstring says why.

## Effort

S: one migration and one test.

## Acceptance

- [x] `uv run pytest tests/test_migrations.py` passes on SQLite (no `TEST_DATABASE_URL`).
- [x] `test_group_names_stay_unique_through_0010` fails without the fix and passes with it; it
  checks that a case-insensitive duplicate name is refused at head and after downgrading to 0009,
  on both backends.
- [ ] CI (Postgres) is green.

## Verify

`env -u TEST_DATABASE_URL uv run pytest app/api/tests/test_migrations.py` from `app/api` stays
green. Any new `batch_alter_table("groups")` must keep the `lower(name)` index on SQLite.
