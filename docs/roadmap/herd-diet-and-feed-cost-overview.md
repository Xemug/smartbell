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

## Effort

S–M: one aggregate service and one endpoint, with thorough tests.

## Acceptance

- [ ] The overview returns diets in use with cow counts per bucket, with free-text variants of one diet merged (test).
- [ ] Daily feed cost, daily kg, litres and cost per litre are correct on a hand-built fixture, including cows with no cost and buckets with no milk log.
- [ ] The potrero breakdown and the `group_id` filter work, and permission and ranch scoping are tested.
- [ ] CI is green.
