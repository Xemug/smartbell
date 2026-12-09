---
id: idempotent-event-create-with-client-ids
title: Idempotent create with client ids for events and milk logs
summary: "Server half of offline capture (docs/spikes/offline.md §3): event and milk-log creates take an optional client UUID. A replay answers what is stored (events 200 instead of 201) and writes nothing; an id stored elsewhere, or of a deleted event, is a 409; racing replays both get the stored event; a later CALVING's timing is re-derived when an earlier event arrives late. One additive migration (0014, deleted_events)."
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
  insert, late-event re-derive of CALVING timing) and `delete_event` (writes a tombstone).
- `app/api/smartbell/routes/events.py`: 200 on a replay, 409 `event_id_conflict`.
- `app/api/smartbell/models/events.py` + `migrations/versions/0014_deleted_events.py`: a new
  `deleted_events` table (id, ranch_id, animal_id, deleted_at). Additive only.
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
5. **Late events re-derive CALVING timing.** After an insert, every stored CALVING on that animal
   dated later than the new event gets its `timing` re-derived as an edit of its date would. The
   result no longer depends on arrival order. (Edits and deletes already re-project; they don't
   re-derive other events' timing, as before. Out of scope.)
6. **Multi-body saves** (an event and its follow-ups, posted one by one by `useRecordEvent`) are
   one queued mutation. Each body has its own id, so a replay of a partly saved set answers the
   saved ones (200) and creates the rest (201). There is no batch endpoint; none is needed.

### Milk logs (`POST /milk/herd-logs`, `POST /milk/cow-logs`)
Both are already upserts on a natural key, so a plain replay never duplicated anything. The client
id stops a **late** replay from undoing a correction made since:
- `HerdLogIn.id`: the herd log's row id. If it is the stored log's id, the stored log comes back
  (200, as always) and nothing is overwritten. The same id for another ranch or day: 409
  `milk_log_id_conflict`.
- `CowLogEntry.id`: each row's id. A body whose entries **all** carry ids that are already the
  rows for that cow, day and destination is a replay: nothing is written, and the stored rows and
  warnings come back. An id stored for another ranch, day, cow or destination is a 409. An id
  twice in one body is a 422 `duplicate_id`. A body with some new ids is written as usual.
- **A different id for a day already logged** (a second device logging the same herd day or the
  same cow's day offline) keeps today's behaviour: the herd log is overwritten and the cow's day
  is replaced: **the last write wins**. A row keeps its **first** id when its litres are replaced,
  so the first device's replay is still recognised and can't undo the second one.
- Known limit: if a correction drops one of a cow's destinations, that row is gone, so a later
  replay of the original body is not recognised and writes the day again. The queue drains on
  reconnect, before anyone corrects, so this is accepted.
- Like events, a replay is answered before the cow checks, so it still answers after a cow was
  removed. A client id inserted for another row at the same moment hits the primary key, rolls
  back a savepoint and answers the same 409 (not a 500).
- Follow-ups, not in this card: a **deleted** herd log (or a cow row dropped by a later body)
  has no tombstone, so a late replay recreates it, as any re-post did before this card. A second
  device's id is not kept when the row keeps its first, so *its* late retry can still overwrite
  a later correction. Both need an id alias/tombstone table for milk; raise it if the queue
  shows them in practice.

### Decisions and conflicts
- The spike said "No migration". Rule (3) `deleted` (orchestrator, 2026-12-09) can't be met
  without a trace of deleted ids, so this card adds the one additive migration 0014.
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
  what in-order arrival gives.
- [x] Non-UUID ids are 422.
- [x] Milk: a herd-log or cow-log replay writes nothing and doesn't undo a correction; a second
  device's different id overwrites (last write wins); ids of another ranch, day, cow or
  destination are 409 `milk_log_id_conflict`.
- [x] Migration 0014 upgrades and downgrades; `schema.d.ts` regenerated.
- [ ] CI green.

## Verify

`grep -n "uuid.uuid4()" app/api/smartbell/services/events.py` should show the create using
`body.id or uuid.uuid4()`. `delete_event` should still write a `DeletedEvent`. If a batch event
endpoint is ever added, it needs the same per-body replay rule.
