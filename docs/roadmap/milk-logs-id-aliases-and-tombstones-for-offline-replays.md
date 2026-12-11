---
id: milk-logs-id-aliases-and-tombstones-for-offline-replays
title: Milk logs: id aliases and tombstones for offline replays
summary: "Follow-up from PR #69 (idempotent create). Most of it shipped in #69's fix commit d1a4005c (milk_log_ids keeps every accepted id; deleted herd logs and dropped destinations stay gone). Left: a cow-log body with some stored ids and some new rewrote every cow in it, undoing corrections. Judge replays per cow. Server only, no migration. Needed before queue-event-writes-offline ships milk."
---

# Milk logs: id aliases and tombstones for offline replays

## Problem

The offline queue (docs/spikes/offline.md §3) replays milk POSTs late, sometimes after someone
corrected the day. A replay must never bring back a row deleted since, nor overwrite a later
correction.

**Audit (2026-12-11): most of this already shipped.** PR #69's fix commit d1a4005c added
`milk_log_ids` (migration 0014). It keeps every accepted milk client id, a second device's too,
so:

- a herd-log replay answers the day as it is now and writes nothing;
- a replay of a deleted herd log is a 409 `deleted`;
- a replayed cow body doesn't bring back a destination dropped since;
- a second device's late retry (herd or cow) can't undo a correction.

Each case has a test in `app/api/tests/test_milk_client_ids.py`.

**One gap remained.** A cow-log body is a replay only when *every* entry carries a stored id. A
body with some stored ids and some new ones (a queued body that gained a cow before its retry)
was not a replay. It replaced the day of every cow in it, including cows whose entries had all
been accepted before. That could undo a correction or bring back a dropped destination for those
cows. A cow removed since also refused the whole body (409 `animal_removed`), even though she
was only being replayed.

## Why

Milk is the first offline write the field app will queue (`queue-event-writes-offline`). Without
this, a worker's late retry can silently put back litres the owner corrected.

## What it touches

- `app/api/smartbell/services/milk.py` `put_cow_logs`: the replay decision.
- `app/api/tests/test_milk_client_ids.py`.
- No migration, no schema or API shape change, no web change.

## Approach

Judge replays **per cow**, not per body:

- A cow whose entries in the body all carry ids already accepted for her (same day and
  destination) is a replay. She is left as she is now and answered in `logs`, even if she was
  removed since (as a whole-body replay already was).
- Every other cow (any entry with no id, or with a new id) has her day replaced as before: last
  write wins. A cow with one stored entry and one new one counts as fresh input and is replaced
  whole.
- Only the written cows are checked as writable (active female of the ranch) and locked.
- Warnings come from the rows as they are now (the returned `logs`), not from the body, so a
  replayed cow corrected since isn't warned about destinations she no longer has. They skip a
  replayed cow deleted since (ERROR_REGISTRO), which used to raise a KeyError (500).
- A refusal (`not_a_cow`) still names the entry's index in the whole body.

Out of scope: tombstones for single cow rows (an id stays known in `milk_log_ids`, which is
enough), and the web queue itself.

## Effort

S: one branch of one service function, plus tests.

## Acceptance

- [x] A body with one stored cow and one new cow writes only the new cow, and a correction to
  the stored cow survives (`test_a_partly_stored_cow_log_body_writes_only_its_new_cows`).
- [x] A partly stored body doesn't bring back a destination dropped since.
- [x] A cow with any new entry still has her day replaced whole.
- [x] A cow removed since doesn't refuse a partly stored body; a cow deleted as ERROR_REGISTRO
  replays with a 200, not a 500.
- [x] Two devices' interleaved retries keep the latest correction.
- [x] A replayed cow corrected since gets no warning for rows she no longer has.
- [ ] CI is green on the PR.

## Verify

`grep -n "fresh = " app/api/smartbell/services/milk.py` still finds the per-cow split, and
`pytest app/api/tests/test_milk_client_ids.py` passes.
