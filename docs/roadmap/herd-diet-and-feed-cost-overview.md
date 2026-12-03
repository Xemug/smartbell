---
id: herd-diet-and-feed-cost-overview
title: Herd diet and feed cost overview
summary: A ranch-level view of diet changes over time: which diets are in use and how many cows are on each, daily feed cost (from Costo diario) by potrero/diet, and feed cost per litre against milk production, with a chart by period.
verifiedAt: 2026-12-02
---

# Herd diet and feed cost overview

## Problem

Diet changes (`DIET_CHANGE` events: reason, diet, diet_type, daily_kg,
daily_cost; PR #46 and #51) are visible only cow by cow, in her diet history.
The founder can't see which diets the herd is on, what feed costs per day, or
feed cost against milk.

## Why

Feed is the main cost on a dairy ranch. Diet logging is shipped, and the milk
API is shipped. **This card is the server part only**, so the founder doesn't
need to test screens. A later card builds the screens on this API.

## What it touches

- New `services/diet_overview.py` and `routes/diet.py`:
  `GET /api/diet/overview?granularity&start&end&group_id?` (REPORTS_VIEW).
- Reads `events` (DIET_CHANGE), `animals`, `groups`, the milk logs
  (`services/milk.py`), and `herd_daily_counts` from
  `track-cows-in-production-over-time`.
- Tests and regenerated `schema.d.ts`. No migration is expected.

## Approach

- **A cow's current diet** is her latest DIET_CHANGE on or before a day. It
  holds until the next one, or until she's removed.
- **Diet names are free text,** so group them by trimmed, case-insensitive
  `diet` (and `diet_type` when present). Return the spelling used most often.
- **What the endpoint returns, per bucket:**
  - the diets in use, with cows on each;
  - daily feed cost (the sum of `daily_cost` of the cows on that diet, per day,
    averaged over the bucket) and daily kg;
  - herd litres from the milk logs;
  - feed cost per litre;
  - a breakdown by potrero, using `group_id` as of that day (or the current one
    if no history exists; say which).
  - Cows with no diet or no cost are counted separately, so the totals are
    honest.
- **Order of work:** `track-cows-in-production-over-time` runs in parallel.
  Build against its documented table shape. If it hasn't merged yet when you're
  done, ask the Planner before you merge main. Don't create the table yourself.
- **Out of scope:** screens, and a diet catalog.

## Decisions made while building (2026-12-02)

- **`herd_daily_counts` is not read.** The per-diet and per-potrero counts need each animal's
  state per day anyway, so the overview rebuilds presence from the bitácora. This removes the merge
  dependency on `track-cows-in-production-over-time` (spec said "reads"; nothing else depended on it).
- **Diet changes also come from ILLNESS and ACCIDENT** (`payload.diet_change`), as the profile's diet
  history already reads them. Potrero moves likewise come from GROUP_CHANGE and `payload.group_change`.
- **Animals, not only cows:** every animal on the ranch that day counts (feed is for every mouth).
  An animal is on the ranch from her first record (ALTA or an earlier back-dated event) until her
  removal day, which no longer counts. Days before registration are unknown and not counted.
- **Potrero as of a day:** last move on or before it, else the first move's `from_group_id`. An
  animal never moved uses her current group and is counted in `avg_animals_group_from_current`.
- **Averages** are per counted day (days of the bucket up to today), so counts can be fractional.
  Animals with no diet, no cost or no kg are counted separately.
- **Cost per litre** = feed cost on days with a milk log ÷ those litres; null without milk.
  Herd-wide litres come from the herd log; with `group_id` they come from the per-cow logs of the
  potrero's animals that day (`liters_source`). Another ranch's `group_id` is a 404.
- Defaults: `granularity=WEEK`, `end=today`, `start=end − 12 weeks`; ranges capped as `/milk/summary`.

## Effort

S–M: one aggregate service and one endpoint, with thorough tests.

## Acceptance

- [x] The overview returns diets in use with cow counts per bucket, with free-text variants of one diet merged (test).
- [x] Daily feed cost, daily kg, litres and cost per litre are correct on a hand-built fixture, including cows with no cost and buckets with no milk log.
- [x] The potrero breakdown and the `group_id` filter work, and permission and ranch scoping are tested.
- [ ] CI is green.
