---
id: offline-queue-same-record-writes-replay-in-order
title: Offline queue: same-record writes replay in order
summary: "Two offline entries for the same cow/day/destination (or same record) can currently replay in either order, so the older one may win. Give queued writes a per-record scope so they send in the order they were made."
verifiedAt: 2026-12-22
---


# Offline queue: same-record writes replay in order

## Problem

Queued writes are TanStack mutations registered with `mutationKey: [kind.key]` and no `scope` (`app/web/src/offline/queue.ts`, about line 109–115). Paused mutations resume in parallel, so two offline writes to the same record (for example, the same cow, day and destination, entered twice while offline) can reach the server in either order. The older one can win. Raised in the #89 review.

Because of this, the cow profile's milk Save/Edit stays signal-only. #88 blocked it, and #89 kept the block (planner decision B, 2026-12-22), even though #89 made the write itself safe to queue.

## Why

Offline logging on the cow profile is what the founder asked for when testing #81. This card removes the last reason to block it.

## What it touches

- `app/web/src/offline/queue.ts`: each write kind can name a record scope (`scope: { id }`, a TanStack v5 mutation option). Writes in one scope run one after another, in the order they were made, including after a reload restores them from IndexedDB.
- `app/web/src/offline/milkWrites.ts`: both milk kinds are scoped by ranch and day (see Decisions).
- `app/web/src/offline/writes.ts`: the registry; unchanged. The event kind itself is `app/web/src/features/events/recordEventWrite.ts`, scoped per animal.
- `app/web/src/offline/useQueuedWrite.ts`: builds each write with its own scope. `app/web/src/offline/persist.ts`: works the scope out again on restore.
- `app/web/src/features/milk/CowProduction.tsx`: lift the offline block. Swap `SignalButton` for `Button` on the add form and the edit dialog, drop `NeedsSignal` there and the edit action's `disabledReason` (about lines 193–277). **Delete stays signal-only**, because DELETE isn't queued.
- `app/web/src/offline/order.test.tsx` (new), `app/web/src/features/milk/milk.test.tsx`: ordering and offline-save tests.

## Approach

- Use TanStack's built-in mutation `scope`, not a custom lock. Check that scope survives persist/restore (`@tanstack/query-persist-client`). If it doesn't, re-apply it from the kind's defaults on restore.
- Ordering is per scope. Writes in different scopes still send in parallel.
- Out of scope: queuing DELETEs, multi-tab coordination (that's the hardening card).

## Decisions (assumed by the builder, 2026-12-22)

- **Cow logs are scoped by day, not by cow.** Registro individual (`CowsTab.tsx`) logs many cows in one
  write, and a TanStack mutation has one scope. By cow, that write could
  still pass one from a cow's profile. The cost: one day's cow logs send one after another, and one
  being retried holds back the rest of that day. A refused one doesn't.
- **Registro individual sends `replace_day: false`** (`CowsTab.tsx`), and a correction sends only its own
  destination. It used to replace the cow's day from the logs on screen, which don't include queued
  writes: with the profile now queueing, that erased her queued litres even in the right order. This
  changes #89's choice for that tab (found in review). The API's default is unchanged.
- **Events are scoped per animal**: the API checks each event against what she already has.
- **Scope survives the reload** (TanStack stores it), but writes already on phones have none, so it is
  worked out again from the variables on every restore.
- **`useMutation` is not used to send**: its options are the hook's, and it replaces a pending write's
  options when the form renders again, which would drop a per-write scope.
- **A write ends when the server answers**, not after the screens refresh, so a refresh doesn't hold
  the next one back.
- **Online, a write behind one still being sent just waits**: its form is not told "Guardado sin
  conexión" unless the one ahead is itself held up.

## Effort

S. One option per write kind, one screen's offline gate, and tests.

## Acceptance

- [x] A test with two queued writes to the same scope, the first one slow, shows the server receiving them in creation order, also after a simulated reload.
- [ ] Offline on a cow's profile, Producción: adding and editing litres queue (the chip counts them) and send when the signal returns. Delete is still greyed out with the needs-signal reason. (human)
- [x] Tests for the new code pass in CI.

## Verify

- `grep -n "scope" app/web/src/offline/queue.ts`
- `grep -n "SignalButton\|NeedsSignal" app/web/src/features/milk/CowProduction.tsx`
