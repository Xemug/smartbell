---
id: offline-event-queue
title: Offline event capture (spike)
summary: Investigate queuing event writes offline in the PWA and syncing when back online, given barns with poor signal.
---

# Offline event capture (spike)

## Problem

Event entry happens in the barn where connectivity is unreliable.

## Why

Decides whether v1.1 needs offline writes.

**Depends on:** `event-launcher`.

## What it touches

Spike notes in `docs/spikes/offline.md`.

**Figma:** n/a (no UI)
**Inventory:** n/a (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Evaluate TanStack Query persisted mutations + Workbox background sync vs. a local-first store; conflict rules for re-projection.

## Audit (2026-12-02, spike)

- `event-launcher` has landed. The one event write path is `app/web/src/features/events/useRecordEvent.ts` (sequential POSTs to `/api/animals/{id}/events`).
- The PWA is a Workbox **precache** shell only (`app/web/vite.config.ts`): no runtime API cache, no background sync. TanStack Query v5 is not persisted.
- The API (`app/api/smartbell/services/events.py`) generates event ids server-side, so a replayed POST duplicates the event. It re-projects all of an animal's events by `occurred_on` on each write, so arrival order is safe, except for CALVING `timing`, which is derived once at insert.
- The live FlutterFlow app keeps writes offline through Firestore's default persistence. `mobile-store-release` replaces it in place, so offline is a parity concern, not only a nice-to-have.
- Conflict with the brief: the brief says research only; acceptance asked for a prototype branch and CI tests. The code answered the question without a prototype, so acceptance is adjusted below and the build moves to two follow-up cards.

## Finding

`docs/spikes/offline.md`. **v1.1 needs offline event writes.** Use TanStack persisted mutations plus a client-generated event id used as the API's idempotency key. Workbox Background Sync is out, because it has no service worker in the Capacitor iOS build and Safari has no Background Sync API. A local-first store is out, because server re-projection is the conflict rule. Follow-ups: `events-api-idempotent-create` (S) and `offline-event-queue-web` (M).

## Effort

M.

## Acceptance

- [x] A written recommendation (`docs/spikes/offline.md`) on branch `spike/offline-event-queue`.
- [x] No prototype code was needed to answer it, so no new tests. The build is specified as two follow-up cards.
- [x] Founder decided (2026-12-02): milk logs take the same queue, so the store release keeps offline parity.
