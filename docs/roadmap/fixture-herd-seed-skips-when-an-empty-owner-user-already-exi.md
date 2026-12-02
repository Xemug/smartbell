---
id: fixture-herd-seed-skips-when-an-empty-owner-user-already-exi
title: Fixture herd seed skips when an empty owner user already exists
summary: "smartbell.seed.fixture_herd says 'Already seeded' as soon as the dueno@fixture user row exists, but a stale browser session re-posts /api/auth/session after a DB reset and creates that empty user first, so no herd is seeded. Check for the fixture ranch/animals instead, or adopt an owner with no ranch. Add a test."
---

# Fixture herd seed skips when an empty owner user already exists

## Problem

`smartbell.seed.fixture_herd` treated "a `users` row for `dueno@fixture.smartbell.test` exists"
as "the herd is seeded". After a database reset, a browser still signed in as the fixture owner
re-posts `/api/auth/session`; `accounts._link_or_create` then creates that user **and an empty
"Mi rancho"**. The seed afterwards printed "Already seeded" and wrote no herd, so the founder and
the e2e specs found an empty ranch.

## Why

The fixture herd is how every flow gets tested by hand and by Playwright; a silently empty seed
wastes a test session and looks like a product bug.

## What it touches

- `app/api/smartbell/seed/fixture_herd.py` — `seed_fixture_herd`'s idempotency check.
- `app/api/tests/test_fixture_herd.py` — regression test driving the real `accounts.open_session`.
- Dev/test data only; `main` already refuses `ENV=prod`.

## Approach

- "Seeded" now means the fixture owner owns a ranch named **Rancho Fixture**.
- If the owner row exists without it, the seed adopts that row (keeping its `firebase_uid`, so the
  open browser session keeps working) instead of skipping.
- Assumption (no orchestrator question needed; dev-only and reversible by reseeding): it deletes
  the adopted owner's ranches that hold no animals. Otherwise the web app, which defaults to the
  oldest ranch (`ActiveRanchProvider`, `ranches[0]`), would still land on the empty "Mi rancho".
  Ranch children cascade in Postgres (`ondelete="CASCADE"`).

## Effort

S — one function and one test.

## Acceptance

- [x] Seeding after a stale session created the owner seeds the herd into Rancho Fixture, owned by
      that same user, and it is the owner's only ranch.
- [x] Seeding twice still changes nothing.
- [ ] After a DB reset with a browser still open as dueno@fixture, running the seed then reloading
      shows the herd (human)
