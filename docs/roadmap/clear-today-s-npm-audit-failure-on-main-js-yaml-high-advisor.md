---
id: clear-today-s-npm-audit-failure-on-main-js-yaml-high-advisor
title: Clear today's npm audit failure on main (js-yaml high advisory)
summary: Main's checks are green again, so the Run workflow button can release to production
verifiedAt: 2026-12-31
---

# Clear today's npm audit failure on main (js-yaml high advisory)

## Problem

CI on main has been red since 2026-12-30, starting with runs for `6e553da1` and `22f92c35`. The `web` job's
`npm audit --audit-level=high` step fails because of a newly published advisory: **js-yaml 4.0.0–4.3.2,
GHSA-2xrw-5p2q-h55j, high**. It arrives as a dev dependency through `@redocly/openapi-core`, which comes from the
OpenAPI type generator. Audit reports "fix available via `npm audit fix`", which is not a breaking change.

The same report lists 6 moderate issues, including `@vitest/mocker` and `glob`. They are below the gate, and the
vitest one needs a major upgrade, which already has a card.

The production button (#133) refuses any commit whose CI on main isn't green, so no release is possible until this
is fixed.

## Why

It blocks every production release. #135 didn't cause it; the advisory is new.

## What it touches

- `app/web/package-lock.json`, and `app/web/package.json` only if an override is needed.
- `.github/workflows/ci.yml`, `npm audit --audit-level=high`: read, don't loosen.

## Approach

- Run `npm audit fix` in `app/web`, without `--force`, and check that only the js-yaml chain moves.
- If it can't be fixed that way, add an npm `overrides` entry pinning js-yaml to a fixed 4.x, with a comment
  linking the advisory.
- **Do not** lower the audit level or ignore the advisory.
- Leave the moderate findings alone; they have their own cards.
- arm64 Node only, never x64 packages.

## Effort

S. A lockfile refresh.

## Acceptance

- [ ] `npm audit --audit-level=high` passes in `app/web`.
- [ ] The web build, typecheck, lint, the unit tests and the OpenAPI type generation still pass.
- [ ] CI green on the PR, then on main after the merge.
