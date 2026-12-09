---
id: idempotent-event-create-with-client-ids
title: Idempotent create with client ids for events and milk logs
summary: "Server half of offline capture (docs/spikes/offline.md §3): event and milk-log creates take an optional client UUID. A replay answers what is stored (events 200 instead of 201) and writes nothing; an id stored elsewhere, or of a deleted event, is a 409; racing replays both get the stored event; a later CALVING's timing is re-derived when an earlier event arrives late. One additive migration (0014: deleted_events, milk_log_ids)."
---

# Idempotent create with client ids for events and milk logs

## Problem

The web app is replacing the live Flutter app, which keeps writes while offline. To do the same,
the web will queue writes and send them again when the signal returns (`offline-event-queue-web`,
the queue-event-writes-offline card). Today a replayed `POST /animals/{id}/events` is a **second
event**: the server mints the id (`services/events.py: record_event`, `uuid.uuid4()`), so a
request that was saved but whose answer was lost gets recorded twice on the retry.

## Why

Offline capture is a parity requirement of `mobile-store-release` ("must not take away anything
live users have today", 2026-11-03), and the founder put milk logs on the same queue
(2026-12-02). The queue is only safe once every create it sends can be replayed. This card is
the server half; the web client starts sending ids in the queue-event-writes-offline card.

## What it touches

- `app/api/smartbell/schemas/event_api.py`: `EventCreate.id: UUID | None`.
- `app/api/smartbell/services/events.py`: `record_event` (replay lookup, savepoint around the
  insert), `delete_event` (writes a tombstone), and re-deriving later CALVING timing after a
  create, an edit or a delete.
- `app/api/smartbell/routes/events.py`: 200 on a replay, 409 `event_id_conflict`.
- `app/api/smartbell/models/events.py`, `models/milk.py` + `migrations/versions/0014_client_ids.py`:
  new `deleted_events` (id, ranch_id, animal_id, deleted_at) and `milk_log_ids` tables. Additive
  only.
- `app/api/smartbell/schemas/milk.py`, `services/milk.py`, `routes/milk.py`: `HerdLogIn.id`,
  `CowLogEntry.id`, 409 `milk_log_id_conflict`.
- `app/web/src/api/schema.d.ts`: regenerated. No UI change.

## Approach

### Events (`POST /animals/{animal_id}/events`)
1. `EventCreate` takes an optional `id` (UUID; anything else is a 422). Omitted, the server makes
   one, as before. Given, the event is stored with that id (`events.id` is the UUID PK).
2. **Replay.** If an event with that id is stored for the same ranch and animal and of the same
   type, the server answers it with **200** (a new create is 201), with the current animal and
   open alerts, and writes nothing: no history entry, no re-projection. This is checked
   *before* the animal's write checks, so a replay still answers after the animal was removed or
   became semen-only meanwhile.
   - Only the type is compared, not the whole body: the date, notes and payload may have been
     edited since, and the server fills payload fields itself (CALVING `timing`, a found calf, a
     move's `from_group_id`). The type can't be edited, so a different type means a reused id.
3. **Conflicts: 409 `{"detail": {"code": "event_id_conflict", "reason": …}}`.**
   - `other_animal`: the id is stored on another animal or in another ranch. Nothing of the
     other event is returned.
   - `other_type`: same animal, different event type.
   - `deleted`: the event was recorded and then deleted. Events are hard-deleted, so
     `delete_event` now writes a tombstone row in `deleted_events`; without it a replay would
     recreate the deleted event. (Deleting the whole animal removes its events without
     tombstones; a replay then gets the usual 404 `animal_not_found`.)
   - A **pending deletion request** leaves the event in place, so a replay answers it (200) and
     never recreates anything.
4. **Races.** Two sends of one id on the same animal serialise on the animal's row lock
   (`_writable_animal`), and the lookup runs again under the lock. On another animal they can
   both get past the lookup; the loser's insert hits the primary key, its savepoint rolls back
   (with any group move), and it answers 409 `other_animal` (or the stored event, if it turns out
   to be the same animal).
5. **Later CALVING timing is re-derived.** After an insert, a delete, or an edit that moves the
   date or replaces the payload, every stored CALVING on that animal dated later than the write
   (for an edit, the earlier of its old and new dates) gets its `timing` re-derived as an edit of
   its own date would. A calving's timing then depends on the events, not on the order they
   arrived or were changed.
6. **Multi-body saves** (an event and its follow-ups, posted one by one by `useRecordEvent`) are
   one queued mutation. Each body has its own id, so a replay of a partly saved set answers the
   saved ones (200) and creates the rest (201). There is no batch endpoint; none is needed.

### Milk logs (`POST /milk/herd-logs`, `POST /milk/cow-logs`)
Both were already upserts on a natural key, so a plain replay never duplicated anything. The client
id stops a **late** replay from undoing anything done since. Every client id a create is accepted
with is kept in `milk_log_ids` (id, ranch, day, and for a cow row its cow and destination), apart
from the rows themselves, which keep server-made ids.
- `HerdLogIn.id`: an id accepted before is a replay. It answers that day's herd log as it is now
  (200, as always) and overwrites nothing. If the log was deleted since: 409
  `{"code": "milk_log_id_conflict", "reason": "deleted"}`, and it is not recreated. The id
  accepted for another ranch or day: 409 `other_log`.
- `CowLogEntry.id`: a body whose entries **all** carry ids accepted before for that cow, day and
  destination is a replay. Nothing is written, and the cows' day comes back as it is now: a row
  corrected or dropped since stays so. It is answered before the cow checks, so it still answers
  after a cow was removed. An id accepted for another ranch, day, cow or destination is a 409
  `other_log`. An id twice in one body is a 422 `duplicate_id`. A body with some new ids is
  written as usual.
- **A different id for a day already logged** (a second device logging the same herd day or the
  same cow's day offline) keeps today's behaviour: the herd log is overwritten and the cow's day
  is replaced, so **the last write wins**. Its id is kept too, so that device's own late retry
  can't undo a correction made after it.
- Two requests that accept one id at the same moment: the loser's insert into `milk_log_ids`
  hits the primary key, its savepoint rolls back, and it answers as a replay or a 409 (never
  a 500).

### Decisions and conflicts
- The spike said "No migration". The `deleted` rule (orchestrator, 2026-12-09) and the milk
  replay rules can't be met without a trace of deleted or superseded ids, so this card adds one
  additive migration, 0014 (`deleted_events`, `milk_log_ids`).
- The orchestrator asked for "same id, different body → 409". Implemented as type only (point 2):
  a body compare would turn a replay into a failure after any edit.

## Effort

S–M: one service path plus a tombstone table, mostly tests. The race and late-event cases are
what make it more than a flag.

## Acceptance

- [x] A replayed event create with the same id answers 200 with the stored event and writes no
  second event or history entry (`test_a_replay_answers_the_stored_event_with_200_and_writes_nothing`).
- [x] The same id on another animal or ranch is 409 `event_id_conflict` / `other_animal`, and on
  another type `other_type`.
- [x] A replay of a deleted event is 409 `deleted` and doesn't recreate it; with a pending
  deletion request it answers 200.
- [x] Racing sends of one id both end with the stored event (or a 409 on another animal).
- [x] A partly saved multi-body save resumes: saved bodies 200, the rest 201.
- [x] Recording an earlier service after a later calving re-derives that calving's timing to
  what in-order arrival gives; editing that service's date re-derives it again.
- [x] Non-UUID ids are 422.
- [x] Milk: a herd-log or cow-log replay writes nothing and undoes no correction, including a
  second device's late retry; a replay of a deleted herd log is 409 `deleted` and doesn't recreate
  it; a dropped cow destination stays dropped; a second device's different id overwrites (last
  write wins); ids of another ranch, day, cow or destination are 409 `other_log`.
- [x] Migration 0014 upgrades and downgrades; `schema.d.ts` regenerated.
- [ ] CI green.

## Verify

`grep -n "uuid.uuid4()" app/api/smartbell/services/events.py` should show the create using
`body.id or uuid.uuid4()`. `delete_event` should still write a `DeletedEvent`, and the milk creates should still record their ids in `milk_log_ids`. If a batch event
endpoint is ever added, it needs the same per-body replay rule.
