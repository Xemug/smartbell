---
id: retire-dairy-milk-tracker
title: Retire dairy-milk-tracker
summary: The repo holds only the new app. The unshipped dairy-milk-tracker prototype folder (about 40k tracked files, mostly a committed node_modules) is deleted. The FlutterFlow app's milk feature is replaced by other cards, not by this one.
verifiedAt: 2026-12-23
---

# Retire dairy-milk-tracker

## Problem

`dairy-milk-tracker/` is an earlier prototype. It's a Create React App frontend plus a FastAPI/SQLite backend with three tables: `users`, `herds` and `milk_productions` (`docs/decision-memo-stack.md`, "What dairy-milk-tracker actually is"). It never shipped to ranchers. It still sits at the repo root next to `app/`, and it has its own README, `start.sh` and test suites. Agents and people who search the repo for "milk", "auth" or "herd" land in code that doesn't count. The folder also accounts for 40,300 of the repo's tracked files: 40,218 are a committed `frontend/node_modules`, plus a committed SQLite file (`backend/dairy_milk_tracker.db`). That slows every clone and every new worktree.

**Name clash, so nobody mixes them up:** this card is **not** about the live FlutterFlow mobile app or its Leche (milk) tab. That app is the one ranchers use today. Its milk feature is being **replaced and improved** in the new app by other cards (see *Approach → What replaces the FlutterFlow milk feature*). Nothing in `dairy-milk-tracker/` was ever used by a rancher, so nothing in it needs replacing.

## Why

The stack decision (`docs/decision-memo-stack.md`) started fresh in `app/` and froze this folder "as reference". The new app has now passed everything the prototype did:
- auth (`auth`, PR#12)
- milk records (`milk-api`, PR#26)
- hosting (`host-the-new-app-staging-and-production`, PR#28)

The folder has no reference value left, and git history keeps it (last touched in `4fbb78f3`). Deleting it keeps the repo honest: one app, one README and one set of checks.

**Depends on:** nothing still open. `auth` shipped 2026-11-03. The other half of the original plan, "point hyperspace.json at the new app", is already true: `hyperspace.json` runs `app/api` and `app/web` setup and `./scripts/dev.sh`. Nothing outside the folder references it, except prose in `README.md` and historical planning docs.

## What it touches

- `dairy-milk-tracker/`: **removed**. That's 82 source and doc files, plus the tracked `frontend/node_modules` (40,218 files) and `backend/dairy_milk_tracker.db`. Counts were measured on 2026-12-19 with `git ls-files dairy-milk-tracker | wc -l` and the same command filtered on `node_modules`.
- `README.md`: line 10 says "`dairy-milk-tracker/` is the earlier attempt, kept read-only as reference." Reword it to say the folder was removed and point to `docs/decision-memo-stack.md` and git history.
- `docs/backlog.md`: row 45 (`retire-dairy-milk-tracker … auth`). Update it only if the row's status or dependency is tracked there. Otherwise leave it.
- **Not touched:**
  - `hyperspace.json`, which already starts the new app.
  - `.github/workflows/ci.yml` and `deploy.yml`, which don't reference the folder.
  - `scripts/`, `docker-compose.yml`, and the `app/` lint, type and test configs. None of them mention it; checked with `grep -rln dairy` on 2026-12-19.
  - The historical planning docs that mention the folder as history: `docs/decision-memo-stack.md`, `docs/roadmap/app-scaffold.md`, `docs/roadmap/auth.md` and `docs/design-inventory/uikit-product.md`. They record past decisions and stay as written.

**Figma:** n/a (no UI). **Inventory:** n/a.

## Approach

1. **Delete the folder in one commit:** `git rm -r dairy-milk-tracker`. Port nothing. Auth uses Firebase Auth (`docs/roadmap/auth.md`: "dairy-milk-tracker's auth is NOT ported"), and the milk model in `app/api/smartbell/models/milk.py` follows `docs/domain-model.md` §7.3, not the prototype's `MilkProduction`.
2. **Fix the README sentence** so it no longer describes a folder that isn't there.
3. **Check that nothing else depends on it:** `grep -rn "dairy-milk-tracker" --exclude-dir=node_modules .` should only hit the historical docs listed above and this spec.
4. **Main-checkout leftovers are a human step.** Git ignored some files inside the folder, so they stay on disk after the merge in any checkout that had them: `frontend/.env`, `frontend/.env.development`, `__pycache__/` and `.pytest_cache/`. A worker's worktree is cut from origin and doesn't have them. After pulling, the owner deletes the leftover folder in the main checkout (`rm -rf dairy-milk-tracker`), after a quick look at the two `.env` files in case they hold anything worth keeping.

**What replaces the FlutterFlow milk feature** (out of scope here; listed so the question has one answer):
- ✅ `milk-api` (PR#26): herd daily log and per-cow litres by destination.
- ✅ `legacy-firestore-import` (PR#58) and `run-the-legacy-import-into-staging` (PR#71): the FlutterFlow `productionPerDays`, `cowProductionPerDay` and `MilkPrices` data lands in Postgres.
- ✅ `track-cows-in-production-over-time` (PR#55) and `milk-logs-id-aliases-and-tombstones-for-offline-replays` (PR#72).
- ⏳ `milk-screens`: daily log, per-cow log, history with edit/delete, and the production chart.
- ⏳ `queue-event-writes-offline`: milk logs saved without signal.
- ⏳ `mobile-store-release`: a Capacitor build under the existing bundle id, shipped as an update to the live listings. This is the step that takes the FlutterFlow app off ranchers' phones.
- 🆕 `milk-price-log-record-and-edit-the-price-per-litre` (Backlog, added 2026-12-19). `milk_prices` exists and holds imported data, but `app/api/smartbell/routes/milk.py` has no price endpoint and `milk-screens` has no price screen.
- 🆕 `daily-milk-log-reminder-push` (Backlog, added 2026-12-19). This replaces the FlutterFlow 7 pm "Recuerda registrar tu producción" push (`docs/spikes/flutterflow-audit.md` §7, `dailyLogReminderPush`). No other card covered it.

**Decided:** this card stays a cleanup. Tracking full milk parity with the FlutterFlow app belongs to the cards above, not to this one (owner, 2026-12-19).

**Out of scope:** rewriting the historical planning docs, any change to `app/`, and retiring the FlutterFlow app itself (that's `mobile-store-release`).

## Effort

S. It's one `git rm` and a README sentence. The diff is huge in file count but needs no code review: nothing imports the folder, and CI doesn't build it.

## Acceptance

- [ ] `git ls-files dairy-milk-tracker | wc -l` prints `0` on the branch.
- [ ] `README.md` no longer says `dairy-milk-tracker/` is in the repo. The only remaining mentions (`grep -rn "dairy-milk-tracker" --exclude-dir=node_modules .`) are in the historical docs listed in *What it touches* and in this spec.
- [ ] CI is green on the PR.
- [ ] After pulling main, the main checkout has no `dairy-milk-tracker/` folder (leftover ignored files removed by hand), and `./scripts/dev.sh` still starts the api and web. (human)

## Verify

- `git ls-files dairy-milk-tracker | wc -l`: still about 40,300 before this card lands.
- `grep -rln dairy .github scripts hyperspace.json docker-compose.yml app/api/pyproject.toml app/web/package.json`: still empty. If something now references the folder, add it to *What it touches*.
- `cat hyperspace.json`: still runs `app/` and `./scripts/dev.sh`.
- `hc roadmap list --filter milk`: the replacement cards named in *Approach* still exist and their lanes are as described.
