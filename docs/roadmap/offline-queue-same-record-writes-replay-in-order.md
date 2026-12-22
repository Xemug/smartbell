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
- `app/web/src/offline/milkWrites.ts`: `milkCowLogs` scope = `milk-cow:<animal_id>:<date>` (one entry per profile write since #89). Herd logs: `milk-herd:<date>`.
- `app/web/src/offline/writes.ts`: event writes scoped per animal where two writes to one animal could conflict. Builder's call, logged as assumed.
- `app/web/src/features/milk/CowProduction.tsx`: lift the offline block. Swap `SignalButton` for `Button` on the add form and the edit dialog, drop `NeedsSignal` there and the edit action's `disabledReason` (about lines 193–277). **Delete stays signal-only**, because DELETE isn't queued.
- `app/web/src/offline/queue.test.tsx`, `app/web/src/features/milk/milk.test.tsx`: ordering and offline-save tests.

## Approach

- Use TanStack's built-in mutation `scope`, not a custom lock. Check that scope survives persist/restore (`@tanstack/query-persist-client`). If it doesn't, re-apply it from the kind's defaults on restore.
- Ordering is per scope. Writes in different scopes still send in parallel.
- Out of scope: queuing DELETEs, multi-tab coordination (that's the hardening card).

## Effort

S. One option per write kind, one screen's offline gate, and tests.

## Acceptance

- [ ] A test with two queued writes to the same scope, the first one slow, shows the server receiving them in creation order, also after a simulated reload.
- [ ] Offline on a cow's profile, Producción: adding and editing litres queue (the chip counts them) and send when the signal returns. Delete is still greyed out with the needs-signal reason. (human)
- [ ] Tests for the new code pass in CI.

## Verify

- `grep -n "scope" app/web/src/offline/queue.ts`
- `grep -n "SignalButton\|NeedsSignal" app/web/src/features/milk/CowProduction.tsx`
