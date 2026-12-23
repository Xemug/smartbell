---
id: offline-queue-hardening-multi-tab-discard-stuck-writes-chip-
title: "Offline queue hardening: multi-tab, discard stuck writes, chip counts, parallel resume"
summary: "From #81 review: two tabs overwriting the persisted queue (use a lock/BroadcastChannel), a way to discard a stuck/refused write with confirmation, chip shows pending + refused counts, and send in order per animal but parallel across animals on resume."
verifiedAt: 2026-12-23
---

# Offline queue hardening: multi-tab, discard stuck writes, chip counts

## Problem

Three gaps from the #81 review remain in the offline queue:

1. **Two tabs lose writes.** Each tab has its own query client. The persister in
   `app/web/src/offline/persist.ts` writes the whole store under one IndexedDB key
   (`smartbell-query-cache`). Tab B's save replaces tab A's, so a write queued only in tab A is gone
   after a reload. This happens on desktop, where a técnico or owner often has two tabs open.
2. **A pending write can't be removed.** The chip's panel (`PendingWritesChip.tsx`) lists pending
   writes with no action. A write that never goes out, for example because the server keeps answering
   5xx, sits there forever and holds back every write behind it in its scope (#94). Refused writes can
   be discarded, but with one tap and no confirmation.
3. **The chip hides one of the counts.** With both pending and refused writes, it shows only
   "N sin registrar" (the refused count). The pending count disappears until the refusals are cleared.

The fourth item on the card, sending in order per animal but in parallel across animals, shipped in
#94 (mutation `scope` per record). It is not part of this card.

## Why

Offline capture is the barn's lifeline (docs/spikes/offline.md). These are the last known ways the
queue loses or traps a write without the user being able to act. Start this card after
`offline-queue-survives-an-involuntary-sign-out`, because both edit `persist.ts` and the queue.

## What it touches

- `app/web/src/offline/persist.ts`: `indexedDbPersister` and `persistClient`.
- `app/web/src/offline/OfflineQueryProvider.tsx`: where the single-tab guard mounts.
- `app/web/src/offline/PendingWritesChip.tsx`: the chip label and the panel's pending and refused
  lists.
- `app/web/src/offline/usePendingWrites.ts`: it must also expose a way to remove a pending mutation.
- `app/web/src/ui/ConfirmDialog.tsx`: reused for the confirmation.
- `app/web/src/i18n/locales/es-MX.json` and `en.json`: the `offline.*` keys (`chipPending`,
  `chipRefused`, `chipUnstored`, `discard`…).
- `app/web/src/offline/README.md`.
- Tests: `app/web/src/offline/queue.test.tsx` and `reading.test.tsx`, plus a new
  `app/web/src/offline/tabs.test.tsx`.

Client only. No API change and no migration.

## Approach

1. **One tab owns the queue.** Use the Web Locks API (`navigator.locks.request('smartbell-queue', …)`),
   with a `BroadcastChannel('smartbell')` as the fallback signal. The tab holding the lock persists and
   sends. A second tab shows a full-screen notice: "Smartbell está abierta en otra pestaña" with a
   button "Usar aquí". The button takes over: the old tab saves, releases the lock and shows the same
   notice, and the new tab restores from IndexedDB and resumes. Where Web Locks is missing, keep
   today's behaviour.
   - **Assumed (planner, 2026-12-23):** take-over, like WhatsApp Web, rather than merging two tabs'
     queues. It is simpler, and it can't send a write twice or lose one.
2. **Discard a pending write, with confirmation.** In the panel, each pending write gets "Descartar".
   It opens a `ConfirmDialog`: "Este registro no se enviará. ¿Descartarlo?" Confirming removes that
   mutation from the cache, which also frees its scope, and saves at once. Refused writes get the same
   confirmation before `refusedWrites.discard`.
   - **Assumed:** any pending write can be discarded, not only one marked stuck. There is no "stuck"
     state to detect reliably, and the user knows best.
   - **Built (2026-12-23):** a tab that doesn't answer in 8 s (frozen by the system) has the lock taken
     by force, and a tab whose writes the device could not store refuses to hand over and says why.
     A tab that is both keeps those writes in memory, warns, and sends them when the app is back there.
     If the other tab was closed, the notice stays until "Usar aquí" is pressed.
   - **Built:** the confirmation's title names the record. A discarded write whose send is already on
     its way may still reach the server; it is not sent again.
   - `queue.test.tsx` had one test that discarded a refused write in one tap; it now confirms too.
3. **The chip shows both counts.** Show "N pendientes · M sin registrar" when both exist, keep the
   red tone when any is refused, and keep `chipUnstored` taking priority as today.
   - **Assumed (planner, 2026-12-23):** below 480 px, when both counts show, the chip is compact so
     the ranch's name stays readable: the clock with N and the alert with M, no words. The full
     words stay in its aria-label and the panel, and it stays red. A single count keeps its words.

**Out of scope:** automatic retry limits or expiry, and a server-side outbox.

## Effort

S–M. The lock or take-over is the only new mechanism. The rest is small panel and chip changes with
tests.

## Acceptance

- [x] With two tabs open, only one sends and persists. The other shows "Smartbell está abierta en otra
      pestaña". Pressing "Usar aquí" moves the queue over, and no write is lost or sent twice. Tested
      with a mocked `navigator.locks`.
- [x] A pending write can be discarded from the panel after confirming. It is gone from the cache and
      IndexedDB, and the next write in its scope goes out. Test.
- [x] Discarding a refused write asks for confirmation first.
- [x] With pending and refused writes both present, the chip shows both counts.
- [x] The two-tab notice, the discard confirmation and the chip with both counts look right on a phone
      and on desktop. (human)
- [x] The README is updated, and CI is green.

## Verify

- `grep -n "KEY = \|persistClient" app/web/src/offline/persist.ts`: still one key for the whole store.
- `grep -n "chipRefused\|pending.map" app/web/src/offline/PendingWritesChip.tsx`: the chip still shows
  one count, and pending items still have no action.
- Check that `offline-queue-survives-an-involuntary-sign-out` has merged before starting.
