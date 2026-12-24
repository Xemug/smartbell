---
id: warn-before-another-person-s-sign-in-deletes-unsent-records
title: Warn before another person's sign-in deletes unsent records
summary: "On a shared phone, signing in with a different account now asks first when the previous person still has records waiting to be sent: go back and keep them, or continue and delete them. Today they are deleted without a word."
verifiedAt: 2026-12-23
---

# Warn before another person's sign-in deletes unsent records

## Problem

Ana records ten heats in the barn and her session is revoked before they go out. Since #98 the phone
keeps them for her. If Beto signs in on that phone first, `claimQueue` deletes all ten: Beto is never
asked, and Ana finds out when the records are missing. The same happens if Ana herself signs in, or
signs up, with another account by mistake.

## Why

Founder decision, 2026-12-23: **the app always warns first.** It replaces the assumption in
`offline-queue-survives-an-involuntary-sign-out` that a different user's sign-in may discard them
silently. The deliberate sign-out already asks before it loses records (#81), and #98 stopped the
unexpected sign-out from losing them. This is the remaining case where a sign-in deletes them unasked.

## What it touches

- `app/web/src/features/auth/AuthProvider.tsx`: `sync` sets `signedIn` as soon as the API answers. The
  effect on `ownerId` then calls `setQueueOwner` and `claimQueue`.
- `app/web/src/features/auth/useAuth.ts`: `AuthState` gets a new status, and `AuthApi` the way to
  confirm it.
- `app/web/src/features/auth/guards.tsx`: `RequireAuth` and `GuestOnly` show the question.
- `app/web/src/features/config/users/InvitationPage.tsx`: it is outside the guards and reads
  `state.status` itself, so it must handle the new status too.
- `app/web/src/offline/connectivity.ts`: `claimQueue` drops other people's writes and refused records.
- `app/web/src/offline/OfflineQueryProvider.tsx`: the stored queue may be read after the sign-in. It
  calls `claimQueue` then.
- `app/web/src/offline/writes.ts` (`dropOthersWrites`) and `refused.ts` (`claim`): counting what would
  be deleted needs the same rule for whose a record is.
- `app/web/src/offline/README.md`: the "Someone else signs in" rule.
- `app/web/src/i18n/locales/es-MX.json` and `en.json`.
- Tests: `app/web/src/offline/signOut.test.tsx`.

It reuses `app/web/src/ui/ConfirmDialog.tsx`. Client only: no API change and no migration.

## Approach

1. **Ask before the account opens.** When the session answers for user B and the device holds writes or
   refused records made by anyone else, go to a new state (such as `othersRecords`, carrying B's
   account, `created` and the count) instead of `signedIn`. The queue owner stays `null`, so the records
   stay held: nothing is sent, shown or deleted while the question is up.
2. **Wait for the stored queue.** If IndexedDB hasn't been read yet, the count isn't known. Don't open
   the account until it has been read (or has failed), or B would get in unasked and the restore would
   delete the records. If the store can't be read, go on without asking: nothing in it is deleted that
   session (`persist.ts`).
3. **The question**, in a `ConfirmDialog` with `danger`:
   - Title: "Hay registros sin enviar de otra cuenta"
   - Text: "Este teléfono guarda N registros sin enviar de otra cuenta. Si continúas, se borran y no se
     pueden recuperar. Para conservarlos, regresa y entra con la cuenta que los hizo."
   - Buttons: "Regresar" (the safe choice, focused) and "Continuar y borrarlos" ("borrarlo" for one).
   - It never shows a name, an email or what the records are. The phone is shared.
4. **Regresar** (Escape does the same) signs B out and keeps the records. `signOut` already keeps them
   when there is no queue owner. B lands on `/bienvenida`, with the notice from #98.
5. **Continuar y borrarlos** opens B's account. `setQueueOwner` and `claimQueue` then delete the others'
   records as they do today. B goes to a pending invitation, the first-cow step for a new account, or
   home, never to the page that was open: it may be Ana's.
6. **A reload while the question is up** asks again. Nothing is remembered as answered until B confirms.

**Assumed (may be overturned):**
- Refused records count too: they are deleted the same way.
- There is no third choice to keep Ana's records while Beto works. The founder asked for a warning.
  Keeping both people's queues on one device is a larger change to scopes and sending.
- Someone who signs up is asked after the account is made, because only then does the app know who
  they are. "Regresar" leaves the new account in place, unused.
- An account that is already open is never interrupted.
- "Regresar" ends on `/bienvenida` from every page, the log-in form and an invitation link included. The
  invitation is remembered, so B's next sign-in goes back to it.
- The records are counted live: if the last one goes while the question is up (a send that was already
  on its way), there is nothing left to ask and the account opens.
- Assumed (planner, 2026-12-23): reading the stored queue has 3 s. Past that the account opens as if the
  store couldn't be read: nothing in it is deleted, sent or overwritten that session, and the next
  launch reads it again.
- Assumed (planner, 2026-12-23): the button agrees with the count, "Continuar y borrarlo" for one record.
- Assumed (planner, 2026-12-23): after "Continuar y borrarlos" B never lands on the page that was open,
  which changes step 5 as first written. The app can't tell whose page it was, so it is forgotten as
  soon as the question shows: a link B opened himself is lost too, and after "Regresar" Ana also starts
  at home.
- The new state carries only the count. The account it holds back stays inside `AuthProvider`.

**Out of scope:** the deliberate sign-out's own dialog, telling Ana that her records were deleted, and
coordination between tabs.

**Start after** `offline-queue-hardening-multi-tab-discard-stuck-writes-chip-`. It is being built now and
also edits `OfflineQueryProvider.tsx`, the locale files and the README.

## Effort

S. One sign-in state, one dialog and a count. The care is in the timing of the stored queue and in the
screens that read the sign-in state.

## Acceptance

- [x] With a write or a refused record of Ana's on the device, Beto's sign-in shows the question with the
      right count. Until he answers, nothing is sent or deleted, and his app doesn't open. Test.
- [x] "Regresar" signs him out and keeps every record. Ana then signs in and they are sent. Test.
- [x] "Continuar y borrarlos" opens his account and deletes them from memory, IndexedDB and
      `localStorage`. None are sent or shown. Test.
- [x] The question also appears when the stored queue is read only after the session answers. Test.
- [x] A reload while the question is up asks again and has deleted nothing. Test.
- [x] The same person signing back in is never asked, nor is anyone when nothing is held. Test.
- [x] It also covers a sign-up and an invitation link, and each still ends where it does today. Test.
- [x] The question shows no name, email or record details.
- [ ] The question is easy to read and understand on a phone and on desktop. (human)
- [x] The README describes the new rule, and CI is green.

## Verify

- `grep -rn "claimQueue\|dropOthersWrites" app/web/src --include='*.ts' --include='*.tsx'`: still called
  only from the sign-in effect in `AuthProvider.tsx` and the restore in `OfflineQueryProvider.tsx`.
- `grep -n "deliberate.current = getQueueOwner" app/web/src/features/auth/AuthProvider.tsx`: signing out
  with no queue owner still keeps the records. "Regresar" depends on it.
- `grep -rn "status === 'signedIn'" app/web/src`: the screens to check against the new state.
- Check that the hardening card has merged, and re-read `OfflineQueryProvider.tsx` as it left it.
