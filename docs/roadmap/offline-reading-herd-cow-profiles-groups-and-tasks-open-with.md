---
id: offline-reading-herd-cow-profiles-groups-and-tasks-open-with
title: Offline reading: herd, cow profiles, groups and tasks open without signal
summary: "Founder test of #81 (2026-12-21): offline, cow profiles, group details and task details never load (spinner), so events, moves and task completion can't be done without signal; only screens opened before work. Persist the TanStack Query cache to IndexedDB and prefetch the active ranch's working set while online (animals list + each animal's profile/events summary, groups with members, open tasks with details, catalogs needed by event forms), refreshed on reconnect/app resume. Offline screens show cached data with a 'datos de HH:MM' note; actions that need the server stay disabled with a reason. Size guard for big herds (page/limit; profile details fetched lazily for the first N most-recent). Depends on #81."
---

# Offline reading: herd, cow profiles, groups and tasks open without signal

## Problem

In the barn there is often no signal. Since #81 an event recorded there waits in a queue and is sent
later, but the screens you need to get to it don't open: a cow's profile, a potrero or a task that
wasn't opened before leaving coverage spins forever. The founder hit this testing #81 on 2026-12-21.
If the app was closed meanwhile it doesn't open at all: signing in asks the server who you are.

## Why

Recording in the barn is the point of the app, and #81 only delivered half of it: you can save an
event without signal, but only for a cow whose profile you happened to open that morning. This makes
the queue usable, and is the base for the next card, "Offline edits, deletes, new animals and group
moves".

## What it touches

All in `app/web/src`; no API change.

- `offline/`: `persist.ts` (what is stored and how often), new `refresh.ts` + `OfflineRefresh.tsx`
  (reads the ranch's data while online), `cacheRanch.ts`, `useOnline.ts`, `useUnreachable.ts`, and the
  UI pieces `DataAsOf`, `NotOnDevice`, `SignalButton`, `NeedsSignal`.
- `features/auth/`: `AuthProvider.tsx`, `keptAccount.ts` (the account kept on the device), `backend.ts`.
- `features/animals/list/`: `herd.ts` (the saved herd and a local answer to a list query), `api.ts`,
  `AnimalListPage.tsx`. `features/animals/profile/`: `api.ts` and every panel with a server action.
- `features/groups/`, `features/tasks/`: `api.ts` and the pages. `features/events/heat/BullPicker.tsx`,
  `EventWizard.tsx`, `features/milk/CowProduction.tsx`.
- `app/ActiveRanchProvider.tsx`, `app/RanchSwitcher.tsx`, `ui/DataTable.tsx`.

## Approach

**Audit (2026-12-21).** The premise holds: queries are already persisted (#81), but only those a screen
has asked for. Three gaps the summary didn't name: the app can't be opened offline at all
(`AuthProvider` needs `POST /api/auth/session`); search, filters, order and pages are the server's, so
caching pages isn't enough; and the store was rewritten whole on every cache event, which a prefetch
would multiply by hundreds.

- **Read ahead.** While online, `refresh.ts` reads the herd's rows, the potreros, heifer groups,
  members and open tasks, then profile + bitácora (services for a bull) for the first 200 animals: just
  written to, in an open task, then most recent activity. It runs shortly after opening, on a ranch
  change, on reconnect, on return to the foreground (5 min apart) and after a write. A profile is read
  again only if missing, from another day, or behind its list row.
- **Answer locally.** With no signal, or when a request gets no answer, lists are worked out from the
  saved herd with the API's own filters and order (`localPage`), tasks from the saved open tasks, a
  potrero from the saved list. A refusal (403/404) is an answer and is never hidden by saved data.
- **Open offline.** The account (name, ranches, permissions) is kept in `localStorage`, tied to the
  Firebase user, and used when the session can't be opened; read again on reconnect; forgotten on
  sign-out.
- **Be honest.** Saved data says "Datos de las 14:05"; what isn't on the device says so; what needs the
  server is disabled and says why.

Limits: 2,000 animals, 400 past-due and 400 upcoming tasks, 200 full profiles, 7 days.

Assumptions made here (no need to ask):

- Moves, edits, new animals and completing a manual task stay online-only, disabled with a reason: the
  card "Offline edits, deletes, new animals and group moves" owns them. A task that opens an event form
  does work offline, through the queue.
- A calving can be recorded offline; the calf's registration needs signal ("Registrar después").
- Only the active ranch is kept, so switching ranch needs signal.
- An email link to another ranch opened without signal stays on the ranch the phone has.
- With weak signal, saved data shows after 5 s and a read is given up after 20 s.
- Out of scope: bajas (removed animals), milk screens, KPIs and configuration offline.

## Effort

L. No API work, but it crosses sign-in, the store and every animal, group and task screen.

## Acceptance

- [x] With no signal, a cow's profile nobody had opened shows her data and bitácora, and an event can be recorded from it.
- [x] With no signal, the herd lists search, filter, sort and page.
- [x] With no signal, a potrero opens with its members, and an open task opens with its details.
- [x] The app closed and reopened with no signal opens on the same account and ranch.
- [x] Screens with saved data say from when it is; a screen not on the device says so instead of spinning.
- [x] Actions that need the server are disabled without signal, with the reason, and work again when it returns.
- [x] Another person's account, or another ranch, never sees this data; signing out deletes it.
- [x] At most 2,000 rows and 200 profiles are kept, and a store that is full still keeps the queued writes.
- [x] `gh pr checks` is green.
- [ ] On a real phone with the installed app: open it with signal, wait a minute, turn on airplane mode, close and reopen it, open a cow you hadn't opened and record an event; it is sent when signal returns. (human)

## Verify

- `localPage` in `features/animals/list/herd.ts` mirrors `list_animals` in
  `app/api/smartbell/services/animals.py`: compare both if a filter or a sort is added.
- `grep -rn "useMutation(" app/web/src/features`: a new server-only action needs `SignalButton`.
