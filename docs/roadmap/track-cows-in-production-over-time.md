---
id: track-cows-in-production-over-time
title: Track cows in production over time
summary: Record a daily snapshot of how many cows are lactating (and dry, sick, in withdrawal) per ranch from the daily job, so litres per cow uses the count on each day instead of today's, and show the in-production count over time next to the milk chart.
verifiedAt: 2026-12-02
---

# Track cows in production over time

## Problem

`services/milk.py` `lactating_cows` counts today's LACTANDO cows, and
`milk-api.md` notes there is no history of that count. So every past bucket of
`/milk/summary` divides by today's count, and litres per cow for last month is
wrong whenever the herd changed. The founder wants to track how the number of
cows in production changes over time.

## Why

Milk screens, the dashboard and the KPI engine all show litres per cow, and the
herd diet and feed-cost overview (`herd-diet-and-feed-cost-overview`) needs cow
counts per day too. This card is **server only**. The founder doesn't need to
test anything on screen; the chart lands in `milk-screens`.

## What it touches

- New table `herd_daily_counts` (ranch_id, day, lactating, dry, sick,
  in_withdrawal, active_cows, heifers, bulls_on_ranch; unique (ranch_id, day))
  and a migration. Take the next free revision number when you merge main,
  because other cards are adding migrations in parallel.
- `smartbell/jobs/daily.py`: write today's row for each ranch (an upsert, so a
  re-run is idempotent).
- `services/milk.py`: per-cow values for a past bucket use that bucket's
  average daily `lactating` from the snapshots. Fall back to today's count only
  for days with no snapshot, and report which buckets used the fallback.
- `GET /api/herd/counts?granularity&start&end` (REPORTS_VIEW), with buckets that
  match `/milk/summary`'s granularities.
- Backfill: a one-off command that rebuilds past days from events where it can
  (calvings start lactation, dry-off ends it). Where it can't, it leaves days
  empty instead of guessing. Document its limits.
- Tests and regenerated `schema.d.ts`.

## Approach

- **Counting rules:**
  - *Active cow* is `kind = VACA`, status ACTIVE.
  - *Lactating* is `lactation_state = LACTANDO`.
  - *Sick* is `is_sick`.
  - *In withdrawal* is `milk_withdrawal_until >= day`.
  - *Bulls on the ranch* excludes `SEMEN` bulls.
- **Shared with the diet overview:** the diet overview reads this table for
  cows per day, so keep its shape stable. Tell the Planner before you change it.
- Out of scope: any screen.

## Decisions made while building

- **Cow-only counts:** `lactating`, `dry`, `sick` and `in_withdrawal` count active cows
  (`kind = VACA`) only; `heifers` is `kind = VAQUILLA`, `bulls_on_ranch` is `kind = TORO` and not
  `SEMEN`. All count ACTIVE animals.
- **Per-cow divisor:** a bucket's average daily litres ÷ the average `lactating` over the same
  logged days. New response fields: `Bucket.avg_lactating_cows`, `Bucket.lactating_fallback_days`,
  `LatestDay.lactating_cows`, `LatestDay.lactating_fallback`. `MilkSummary.lactating_cows` stays
  today's count.
- **`GET /api/herd/counts`** returns per bucket `days_recorded`, `average` (each count averaged
  over recorded days, null when none) and `last_date` / `last` (the last recorded day's counts).
- **End-of-day rows, corrected nightly:** a day's row is its state at the end of that day. The
  daily job writes today's row, then re-folds the last 35 days from the events and overwrites
  them, so back-dated events and anything recorded after 05:00 are picked up. Readers count
  *today* live from the projection, not from the morning's row. Older days are not re-folded.
- **Backfill** (`python -m smartbell.jobs.backfill_herd_counts`) replays each animal's events with
  the repro engine up to each day. It never overwrites an existing row. It leaves a day empty when
  any female (or male old enough to be a bull) born by then was registered after it, uses today's bull availability, skips
  registration errors, and starts at the ranch's first registration. Limits are in the module
  docstring.

## Effort

M: one table, the job step, the summary change, an endpoint and a backfill.

## Acceptance

- [ ] After the daily job runs, each ranch has one `herd_daily_counts` row for today. Running it again doesn't duplicate the row.
- [ ] `/milk/summary` litres per cow for a past bucket uses that period's lactating count (test with a herd whose count changed).
- [ ] `GET /api/herd/counts` returns buckets for every granularity, with permission and ranch scoping tested.
- [ ] The backfill command is idempotent and documented, and its limits are stated.
- [ ] CI is green.
