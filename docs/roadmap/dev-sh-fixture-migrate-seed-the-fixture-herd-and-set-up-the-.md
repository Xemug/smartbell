---
id: dev-sh-fixture-migrate-seed-the-fixture-herd-and-set-up-the-
title: dev.sh --fixture: migrate, seed the fixture herd and set up the fixture login in one step
summary: "Founder testing kept failing on step 3: the seed ran against the default Postgres port (role smartbell does not exist) because each checkout's Postgres gets its own port (5433, 5434...), and tables weren't migrated yet. Add a --fixture flag to scripts/dev.sh that, after the stack is up, runs alembic upgrade head, the fixture seed and scripts/fixture-login.sh against this checkout's DATABASE_URL and auth port, then prints one line: open <web url>, sign in as dueno@fixture.smartbell.test / secreto123. Tooling only; add a scripts test."
---

# dev.sh --fixture: migrate, seed the fixture herd and set up the fixture login in one step

## Problem

Testing by hand with the fixture herd took three commands after `dev.sh`, and the founder kept
failing on the seed: it used localhost:5432 ("role smartbell does not exist") because each
checkout's Postgres gets its own port, or it ran before the tables were migrated.

## Why

Every PR hand-off starts with these steps, so a failure there costs a test session before anything
is tested.

## What it touches

- `scripts/dev.sh`: the `--fixture` flag. `scripts/dev-checks.sh`: `wait_for_url`.
- `scripts/fixture-login.sh`: unlinks the owner's old account in `DATABASE_URL` when it's set.
- `scripts/test-dev-fixture.sh` (new), run by the `scripts` job in `.github/workflows/ci.yml`.
- `README.md`: how to use it. No app code.

## Approach

`dev.sh` already exports this checkout's `DATABASE_URL` and migrates before the api starts. With
`--fixture` it then seeds, waits for the auth emulator, runs `fixture-login.sh` on its port and,
once the web app reaches the api, prints one line with the address and the login.

Decisions (assumed, 2026-12-21):

- The seed and login run after the migration but before the api starts, not after the whole stack is
  up: a browser tab left open can't create an empty owner first, and a failure stops `dev.sh`.
- The line prints last because Vite clears the screen when it starts.
- `fixture-login.sh` only knew the compose Postgres and hid its errors. With `DATABASE_URL` set it now
  uses that database and fails if it can't; without it, nothing changed.
- `--fixture` with `SKIP_DOCKER` and no `DATABASE_URL` stops, as localhost:5432 may be another
  checkout's database. An unknown option stops too; `dev.sh` used to ignore its arguments.
- Added by the planner on 2026-12-21, after a live failure: a `DATABASE_URL` left in the Terminal by
  another checkout made the api use that checkout's database ("Ese correo ya pertenece a otra
  cuenta"). When `dev.sh` runs the compose Postgres, it now ignores a `DATABASE_URL` for another port
  of this machine, with a warning, with or without `--fixture`. `fixture-login.sh` does the same.
  `SKIP_DOCKER=1` keeps it, and so does a `DATABASE_URL` on another machine.

## Effort

S: one flag on an existing script, and a test with stubs.

## Acceptance

- [x] `./scripts/dev.sh --fixture` migrates, seeds and sets up the login on this checkout's Postgres
      and auth emulator, also when their ports moved.
- [x] It prints one line: open <web url>, sign in as dueno@fixture.smartbell.test / secreto123.
- [x] Running it again keeps the herd and the login still works.
- [x] `dev.sh` without the flag seeds nothing.
- [x] A `DATABASE_URL` left over from another checkout is ignored with a warning, so the api, the seed
      and the login all use this checkout's Postgres.
- [x] `bash scripts/test-dev-fixture.sh` passes, and CI runs it.
- [ ] In Terminal, `./scripts/dev.sh --fixture` ends with the "Ready: open …" line, and signing in at
      that address with that login shows Rancho Fixture's animals (human)
