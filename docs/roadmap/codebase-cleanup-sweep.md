---
id: codebase-cleanup-sweep
title: Codebase cleanup sweep
summary: "One pass across api and web for dead code, duplicated logic and stale leftovers, after retire-dairy-milk-tracker removes the old prototype. Behaviour does not change."
verifiedAt: 2026-12-23
---

# Codebase cleanup sweep

## Problem

About 90 cards have shipped, each reviewed on its own. Nothing has looked across the whole codebase since. The likely buildup:
- helpers written twice in different features (date formatting, padding counts to `002`, animal-kind labels, filter params in the address);
- API services that recount what `services/herd_counts.py` or `services/projection.py` already give;
- unused exports, components and i18n keys;
- `wip` leftovers.

There's also a folder problem: `dairy-milk-tracker/` still sits in the repo with about 40,000 committed `node_modules` files. `retire-dairy-milk-tracker` removes it.

## Why

Later features (onboarding, vaccination plan, the mobile build) will copy whatever pattern they find. One sweep now keeps them copying the right one, and makes PRs smaller and reviews faster.

**Depends on:** `retire-dairy-milk-tracker`. Also wait for the cards being built now (`dashboard`, `reports-kpi-detail`, `offline-queue-survives-an-involuntary-sign-out`, `mark-a-removal-as-a-reproductive-cull`) to merge, so the sweep doesn't clean code that's still moving.

## What it touches

`app/api/smartbell/**`, `app/web/src/**`, the es-MX and English i18n catalogs, and `scripts/`. It doesn't touch `legacy/firebase` (still the live FlutterFlow app's rules) or `docs/` beyond this spec.

## Approach

1. **Find it with tools first, then read.**
   - Web: `npx knip` (unused files, exports, dependencies) and a check for i18n keys used nowhere.
   - API: `vulture` (dead code, at a high confidence threshold) and `ruff check --select ERA,F401,F841`.
   - Both: duplicate-code detection (`jscpd` across `app/web/src` and `app/api/smartbell`).
2. **Triage in the PR description.** Make one table: finding, file, verdict (remove / merge into X / keep because …). Keep anything whose use is dynamic (route registries, i18n keys built at runtime, Alembic migrations, the fixture herd).
3. **Change in small commits by kind:** remove dead code, merge duplicates into the existing shared place (`app/web/src/ui`, `features/*/api.ts` helpers, `smartbell/services`), remove unused dependencies. **No behaviour changes, no renames of public API operation ids, no migrations.**
4. **Keep it from coming back.** Add `knip` and `vulture` to CI as **warnings, not failures**, so the next sweep starts from a list.

**Out of scope:** restyling, refactors that change architecture, test rewrites, and the `legacy/` folder. If a finding needs one of those, open a card instead of doing it here.

## Effort

M. The tools give the list quickly. Deciding what's really unused, and proving nothing broke, is the work.

## Acceptance

- [ ] The PR lists every finding with its verdict.
- [ ] Unused files, exports, dependencies and i18n keys found by the tools are removed or listed as kept with a reason.
- [ ] Each duplicate kept in two places is either merged into one shared helper or listed with why it stays.
- [ ] `knip` and `vulture` run in CI as non-blocking steps.
- [ ] API and web tests, typecheck, lint and the e2e test pass unchanged in CI, with no test deleted except tests of removed dead code.
- [ ] A quick run-through of sign-in, Tareas, Vacas, an animal profile, Leche and Reportes on staging behaves as before (human).
