---
id: dev-sh-fixture-migrate-seed-the-fixture-herd-and-set-up-the-
title: dev.sh --fixture: migrate, seed the fixture herd and set up the fixture login in one step
summary: "Founder testing kept failing on step 3: the seed ran against the default Postgres port (role smartbell does not exist) because each checkout's Postgres gets its own port (5433, 5434...), and tables weren't migrated yet. Add a --fixture flag to scripts/dev.sh that, after the stack is up, runs alembic upgrade head, the fixture seed and scripts/fixture-login.sh against this checkout's DATABASE_URL and auth port, then prints one line: open <web url>, sign in as dueno@fixture.smartbell.test / secreto123. Tooling only; add a scripts test."
---

# dev.sh --fixture: migrate, seed the fixture herd and set up the fixture login in one step

## Problem

<The pain, in one or two sentences. What is hard, slow, or impossible today?
Concrete and grounded — not "it would be nice if". Who hits this and when?>

## Why

<Why this is worth doing now. Tie it to the product north-star (the repo's
CLAUDE.md / README) and to what is already shipped. What does it unlock?>

## What it touches

<The surfaces, modules, and data this reaches. Name real files / components /
tables where you can — this is the "blast radius" reviewers care about.>

## Approach

<The intended shape of the solution. Enough that an agent could start. Note key
decisions, anything explicitly out of scope, and dependencies on other specs.>

## Effort

<S / M / L / XL and a one-line justification. What makes it that size?>

## Acceptance

<Bulleted, checkable outcomes. "Done" means these are true. Each should be
observable — a behavior to demo or a check that passes, not a vibe. End a
criterion with `(human)` when a person has to verify it by hand; the board's
card shows these as the test checklist once the PR is ready for review.>

- [ ] <criterion>
- [ ] <criterion>

## Verify

<Optional. What to RE-CHECK before this spec is trusted again — the claims most
likely to rot, written as prose or as commands (a `grep`, a file to open,
`hc roadmap list --json`). `hc roadmap audit` surfaces this section and an
AGENT runs what it says, under its own permissions; the CLI and the app never
execute it. Delete this section if the mechanical check is enough.>
