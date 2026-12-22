---
id: queue-event-writes-offline
title: Queue writes offline for events and milk logs (generic persisted mutations)
summary: "Web half of offline capture (docs/spikes/offline.md §3): persisted TanStack query cache and mutations (IndexedDB), client event ids, resume on reconnect and on app resume (Capacitor network), a pending-events chip, offline-saved snackbar, and a list of server refusals to review instead of retrying. Needed before the store build replaces the Flutter app."
---

# Queue writes offline for events and milk logs (generic persisted mutations)

## Problem

In the barn the signal comes and goes. Today an event saved without signal fails with "Falla de
conexión" and is lost on reload (`useRecordEvent` POSTed directly; TanStack Query was not
persisted). The live Flutter app keeps such writes (Firestore offline persistence), so the store
build (`mobile-store-release`) can't replace it until the web app does too.

## Why

`mobile-store-release` must "not take away anything live users have today" (2026-11-03), and the
founder put milk logs on the same queue (2026-12-02). The server half shipped: event and milk-log
creates take a client id and answer a replay with what is stored
(`idempotent-event-create-with-client-ids`, PR #69; `milk-logs-id-aliases-and-tombstones-for-offline-replays`,
PR #72). This card is the web half.

## What it touches

- New `app/web/src/offline/`: the queue (`queue.ts`, `writes.ts`, `useQueuedWrite.ts`,
  `errors.ts`), persistence (`persist.ts`, `OfflineQueryProvider.tsx`), `connectivity.ts`, the
  refused list (`refused.ts`), the header chip (`PendingWritesChip.tsx`), the milk kinds
  (`milkWrites.ts`) and a README.
- `app/web/src/features/events/recordEventWrite.ts` (new) and `useRecordEvent.ts` (now a thin
  wrapper over `useQueuedWrite('recordEvent')`).
- `app/web/src/features/events/PendingEventsBanner.tsx` on `AnimalProfilePage.tsx`.
- `app/web/src/App.tsx` (persisted client), `app/MobileShell.tsx` / `app/WebShell.tsx` (chip),
  `features/auth/AuthProvider.tsx` (sign-out clears the refused list too), `api/client.ts`
  (`getActiveRanchId`), `ui/useSnackbar.ts` + `ui/SnackbarProvider.tsx` (`notify` from outside
  React).
- i18n: `offline.*` in `es-MX.json` and `en.json`.
- Deps: `@tanstack/react-query-persist-client`, `idb-keyval`; dev `fake-indexeddb`.
- No API change.

## Approach

As the spike's §3 web steps, with these decisions:

1. **Generic queue.** A write kind (`WriteKind`: `prepare`, `send`, `describe`, `onSent`) per
   mutation key: `recordEvent`, `milkHerdLog`, `milkCowLogs`. Their sends are registered as
   mutation defaults before the cache is restored, so a write restored after a reload resumes.
   Variables are plain data with the write's id and the ranch it was made in.
2. **Client ids.** Every event body and milk cow entry gets a UUID when the form is submitted; the
   herd log uses the write's id. Milk logs fix the day when made (the API would otherwise date a
   late send by its arrival).
3. **Retry rule.** No answer, 401, 408, 429 and 5xx are sent again with backoff (1 s doubling,
   at most 60 s), indefinitely, pausing while offline. Any other 4xx is final, including
   409 `event_id_conflict`/`milk_log_id_conflict` `deleted` (orchestrator, 2026-12-20).
4. **Multi-body saves** (an event and its follow-ups) stay one write. A send cut off midway is sent
   again whole; stored bodies answer 200. A refused follow-up still ends as "recorded, but the
   changes did not go through", as before.
5. **What the user sees.**
   - A write that can't go out at once (offline, or no answer) is queued: snackbar "Guardado sin
     conexión; se enviará al recuperar la señal", and the form closes as if saved (a task opener
     hears "recorded").
   - The header shows "N pendientes" while writes wait; tapping it lists them. The animal's
     profile says which of her events are pending.
   - When a queued write goes out, the usual success snackbar shows, naming the animal.
   - Refused while the form waits: "No se pudo registrar: <reason>", the form stays open.
   - Refused after the form let go: snackbar "No se pudo registrar: <qué> — <motivo>", and it goes
     on the refused list (the chip turns red: "N sin registrar") until discarded.
6. **Persistence.** IndexedDB via `idb-keyval`. Cached screens are kept 7 days (query `gcTime` 7
   days, so a cow seen this week still opens offline); queued writes are kept until sent, however
   old the store is. Only pending queued writes are persisted, and they are restored paused so
   `resumePausedMutations` sends them. If the device refuses a save, the user is warned
   (snackbar, a red "N sin guardar" chip and a banner in its list: keep the app open); a store that
   can't be read is left alone for the session, so a later launch can still send what it holds. The buster is a fixed `v1`, not the app
   version: a new deploy must not drop the queue.
7. **Connectivity.** `onlineManager` (browser `online`/`offline`), its real state at start-up, and
   a resume on `visibilitychange`/`focus`. `@capacitor/network` and the `App` `resume` hook are
   left to `mobile-store-release`: Capacitor isn't in the repo yet. `connectivity.ts` and the
   README say what to wire.

Out of scope (online-only as before): event edits and deletes, animal creation, group changes from
the profile and the groups screen. They are not disabled offline either; they fail as they do
today. The milk screens themselves are `milk-screens`, which calls `useQueuedWrite('milkHerdLog' |
'milkCowLogs')`. After #79 merged with a temporary online-only hook, this card wired its four
screens (Registro global, the tank log, Registro individual with its corrections, and the cow
profile's production) through the queue: offline the form clears or closes and the queue's
snackbar speaks; its own confirmation and withdrawal warnings show only when sent while it waited.
To serve them, `submit` takes per-write callbacks, and `isPending` counts only the writes a form
still waits on (a queued write stays pending in TanStack, which would keep a save button busy).
The cow profile still reads her day before saving (a POST replaces it), so that save needs the
signal to start.

### Assumptions and conflicts

- **Sign-out drops the queue.** `AuthProvider` already calls `queryClient.clear()` on sign-out so
  one person's data isn't sent with the next person's account; that now also drops unsent writes
  and the refused list. Each write also carries who made it: a write still retrying, or restored
  after a reload, is held while no one is signed in and dropped if someone else signs in.
  Signing out on purpose (avatar menu, the session-error screen, an invitation's "switch account")
  asks first whenever writes are unsent or refused ones are still listed, as the founder asked
  (2026-12-21): losing records must always be warned about. A sign-out the user didn't choose
  (an expired session, a removed account) can't ask; keeping the writes for the same account
  instead of dropping them is a follow-up.
- **Requests time out after 20 s**, so a send that hangs at the edge of coverage queues instead of
  leaving the form spinning. Only network errors and timeouts are retried; a bug in our code ends
  the write.
- **Follow-ups not saved** (a refused diet or potrero change after the event went in) go on the
  refused list once the write was queued; in the form, the snackbar says so as before.
- **Follow-ups (not in this card):** several browser tabs each store the whole cache under one key,
  so the last tab to save wins (the Capacitor build has one webview); a write retrying for a
  permanent reason (an account with no user row) shows as pending with no discard.
- **Online 5xx changed meaning.** A 500 used to keep the form open with "Falla de conexión"; it is
  now queued and retried, like no answer. Tests that used a 500 for "the save failed" use a 409.
- **Milk invalidation.** A sent milk log refreshes queries under `['milk']` and `['animals']`;
  `milk-screens` should key its queries under `['milk']`.
- **Brief vs spec.** The kickoff brief said to audit a groomed spec; this file was still the empty
  template, so it was written from the spike and the two server cards.

## Effort

M: one new module and a rewired hook. Most of the work is in the lifecycle (queued, refused,
restored) and its tests.

## Acceptance

- [x] An event recorded offline closes the form with the offline snackbar, shows as "1 pendiente"
      in the header and on her profile, and is sent once when the signal returns, to the ranch it was
      made in, with the success snackbar (`src/offline/queue.test.tsx`).
- [x] A queued write survives a reload: restored from IndexedDB and sent from the stored copy.
- [x] Every event body carries a UUID client id; a send whose answer was lost is sent again with
      the same ids and the server stores nothing twice.
- [x] No answer and 5xx are retried; a 4xx refusal is not. Refused while the form waits: the reason
      shows and the form stays open. Refused after it closed: it goes on the refused list with its
      reason and can be discarded.
- [x] A write is never sent with another person's account; queued writes outlive the cache age;
      a refusal after the form closed mid-send is listed.
- [x] Milk herd and cow logs are queued kinds with client ids and a fixed day; a `deleted` replay
      is refused, not retried.
- [x] Typecheck, lint and the web tests for events, the profile, the shell and auth pass.
- [x] CI green.
- [ ] Record a heat with the phone in airplane mode, kill and reopen the app, turn the signal back
      on: the heat appears once in her bitácora (human, on a real phone).

## Verify

`grep -n "setMutationDefaults" app/web/src/offline/writes.ts` should still register every kind,
and `App.tsx` should build its client with `createQueryClient()`. If a new write is queued, it
needs a client id the API treats as idempotent, and an entry in `WRITES`.
