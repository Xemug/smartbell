---
id: per-destination-cow-milk-log-writes-safe-offline-replay
title: Per-destination cow milk log writes (safe offline replay)
summary: "From #79 review: POST /api/milk/cow-logs replaces a cow's whole day, so a queued offline snapshot can overwrite a destination another device logged meanwhile. Add a per-destination upsert (cow, date, destination -> liters, client id) and switch the cow profile + milkCowLogs queued write to it. Server + small client change; no UI change."
verifiedAt: 2026-12-22
---

# Per-destination cow milk log writes (safe offline replay)


## Problem

Setting one destination on a cow's profile (Producción tab) reads her whole day, then posts every destination back. `POST /api/milk/cow-logs` replaces each named cow's day. A destination left out is deleted (`services/milk.py` `put_cow_logs` / `_replace_cow_logs`). Here is how that loses data. Device A goes offline and sets Tanque. Device B, online, sets Antibióticos for the same cow and day. When A's queued write replays, its stale snapshot doesn't include B's Antibióticos row, so that row is deleted. Offline, `loadDay` may not even be readable, so the profile can't save at all.

## Why

The offline queue (#81) and offline reading (#88) make queued cow-profile writes normal. Replays must only touch what the person actually changed. Raised in the #79 review.

## What it touches

- `app/api/smartbell/schemas/milk.py`: `CowLogsIn` gains `replace_day: bool = True`.
- `app/api/smartbell/services/milk.py`: `put_cow_logs` / `_replace_cow_logs`. With `replace_day=False`, only the named (cow, destination) rows are upserted. Other destinations of that cow and day are left alone. Client ids (`milk_log_ids`) keep their replay rules per entry.
- `app/api/smartbell/routes/milk.py`: `put_cow_logs` passes the flag through.
- `app/api/tests/` milk tests: new cases.
- `app/web/src/features/milk/CowProduction.tsx` (`write`): sends only the one changed destination with `replace_day: false`, with no `loadDay` read first. Clearing a destination keeps using `DELETE /api/milk/cow-logs/{animal_id}/{date}/{destination}` (already exists).
- `app/web/src/features/milk/cowCurve.ts` `dayEntries`: drop it if unused after the change.
- `app/web/src/api/schema.d.ts`: regenerated.
- `app/web/src/features/milk/milk.test.tsx`: profile write assertions.
- `app/web/src/offline/milkWrites.ts`: no change expected. The body passes through opaquely. Verify a queued body keeps `replace_day`.

## Approach

- Use a flag on the existing endpoint, not a new endpoint. The offline queue, labels and replay handling all stay the same. The default `true` keeps today's behaviour for the Vacas tab bulk entry (`CowsTab.tsx`, which shows every destination of each cow and day), and for any bodies already sitting in phones' IndexedDB queues. Assumed (planner, 2026-12-22).
- Merge mode keeps the duplicate-entry check, the active-female check, withdrawal warnings and the 409 for an id stored elsewhere. A replay whose ids are all stored is answered without writing, as today.
- As built: in merge mode replays are judged per entry, not per cow, so a stored entry next to a new one keeps its later correction. The response and its warnings still cover the cow's whole day, as the profile showed before.
- As built: the generated type makes `replace_day` required (it has a default), so `CowsTab.tsx` now sends `replace_day: true` explicitly. Bodies queued before this change lack it and get the server default. No behaviour change.
- As built: `loadDay`, `saveError`, `dayEntries` and three `milk.errors.*` strings only they used are gone; refusals are told by the queue.
- Deploy order is safe: `scripts/deploy.sh` ships the API before the web app.
- Out of scope: changing `CowsTab` bulk/edit to merge mode, and herd logs.
- Follow-up, not in this card: queued writes resume in parallel (no mutation `scope` in `offline/queue.ts`), so two offline entries for the same cow, day and destination may land in either order. The Vacas tab and herd log already have this gap; the profile's Save and Edit stay signal-only, as #88 left them, until the replay-order card fixes this and lifts the block (planner, 2026-12-22). A save whose signal drops midway still queues, now safely.
- No migration. No visible UI change.

## Effort

S. One flag in the service plus one client call site, with tests on both sides.

## Acceptance

- [x] API test: an existing ANTIBIOTICOS row survives a `replace_day:false` post of TANQUE for the same cow and day.
- [x] API test: the default (no flag) still replaces the cow's day, so existing tests stay green unchanged.
- [x] API test: replaying the same merge body (same client ids) writes nothing and returns the stored rows.
- [x] Web test: setting one destination on the profile posts exactly one entry with `replace_day:false` and makes no GET of the day first. Clearing sends the DELETE.
- [x] Tests for the new code pass in CI.

## Verify

- `grep -n "replace\|destination left out" app/api/smartbell/services/milk.py`: is `put_cow_logs` still day-replacing by default?
- `grep -n "dayEntries\|loadDay" app/web/src/features/milk/CowProduction.tsx`: is the profile still snapshotting the day?
