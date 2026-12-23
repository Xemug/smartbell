---
id: offline-queue-survives-an-involuntary-sign-out
title: Offline queue survives an involuntary sign-out
summary: "From #81: an expired session or removed account drops queued writes without asking. Keep queued/refused writes keyed to the account; on re-sign-in as the same user, resume sending; a different user never sees them. Small client change + tests."
verifiedAt: 2026-12-23
---

# Offline queue survives an involuntary sign-out

## Problem

When Firebase signs the user out by itself, every write still waiting on the device is deleted without
a word, and so is the refused list. This happens when the session is revoked: the password was changed
on another device, or the account was disabled and re-enabled. A técnico who recorded ten heats in the
barn loses them. They only find out when the records are missing.

Only the deliberate sign-out asks first (`useGuardedSignOut`). The involuntary one goes through the
same `auth.onChange(false)` branch in `AuthProvider` and wipes everything.

## Why

Offline capture is the reason ranchers trust the app in the barn (docs/spikes/offline.md). #81 shipped
the guarded sign-out, #88 shipped offline reading, and #94 shipped same-record ordering. This closes the
last path where a queued write is lost silently. It was deliberately ordered after #94, because both
touch the queue.

## What it touches

- `app/web/src/features/auth/AuthProvider.tsx`: the `auth.onChange` signed-out branch. Today it always
  runs `setQueueOwner(null)`, `queryClient.clear()` (screens and writes), `refusedWrites.clear()` and
  `keptAccount.clear()`. It also has the `signOut` entry in the `api` memo.
- `app/web/src/offline/queue.ts`: `setQueueOwner` and `checkOwner`. A write whose `userId` is not the
  owner is dropped. With no owner, the write is held (`WriteRetryable`).
- `app/web/src/offline/refused.ts`: `RefusedWrite` has no owner today. Add `userId`.
- `app/web/src/offline/connectivity.ts`: `resumeQueuedWrites`, the resume trigger.
- `app/web/src/offline/useGuardedSignOut.tsx`: its doc comment describes the drop.
- `app/web/src/offline/README.md`: the "Sign-out drops the queue and the cache" bullet.
- `app/web/src/features/auth/LoginPage.tsx`: the notice (see Approach).
- `app/web/src/i18n` locale files: the notice text (es, plus en if the project keeps both).
- Tests: `app/web/src/offline/signOut.test.tsx` (the real provider with the real store).

Client only. No API change and no migration.

## Approach

1. **Tell the two sign-outs apart.** `api.signOut` (the only path behind `useGuardedSignOut`) sets a
   ref such as `deliberate.current = true` before calling `auth.signOut()`. The `onChange(false)`
   branch reads the ref and resets it.
   - **Deliberate:** exactly today's behaviour. Everything is dropped; the user was asked first.
   - **Involuntary:** drop the cached screens only (`queryClient.getQueryCache().clear()`), and keep
     the mutation cache and the refused list. `setQueueOwner(null)` already holds the writes, and
     `keptAccount.clear()` stays. `pendingProfile` is still cleared.
   - A refused account's own `auth.signOut()` (the `accountRefusals` path) counts as involuntary:
     writes held for an earlier user may still be on the device, or the user may have queued some
     offline on the kept account. The refused account never becomes the queue owner, so nothing is
     sent with it or shown to it. (Amended, planner, 2026-12-23. It said "deliberate".)
   - Signing out from the session-error screen also keeps both, and doesn't ask. No account is open
     there, so the records may be someone else's: a second person who couldn't get in must not delete
     them. (Assumed, found in review, 2026-12-23.)
   - A send that can't get a token (revoked session, or no signal to renew it) is retried. It used to
     end the write as refused, which lost it just when the revoked session was found.
2. **Persist while signed out.** The persister already saves at once when the screens are emptied
   (`emptied` in `persist.ts`), so the held writes stay in IndexedDB across a reload. A test must
   prove it.
3. **Same user signs back in.** When `ownerId` is set, resume the paused writes (call
   `resumeQueuedWrites(client)` or the equivalent). They are sent with that user's token and in scope
   order (#94). The refused list shows again.
4. **A different user signs in.** Writes whose `userId` differs are already dropped by `checkOwner`.
   Drop them in the same pass from the mutation cache, so they don't linger in storage. Drop refused
   entries whose `userId` differs, and also entries with no `userId` (stored by an older build).
   The new user never sees either.
   As built: an entry with no `userId` goes at the involuntary sign-out itself. If the app opens
   already signed in, it can only be that user's (the older build cleared the list at every
   sign-out), so it is kept and marked as theirs. Otherwise the update would delete it.
5. **Notice on the sign-in screen.** If the device holds writes or refused entries from a previous
   user after an involuntary sign-out, `LoginPage` shows one line above the form: "Tienes N registros
   sin enviar. Entra con la misma cuenta para enviarlos." No name or email is shown; the device may be
   shared.
   `WelcomePage` (`/bienvenida`) shows it too: that is where an involuntary sign-out lands. Sign-up
   doesn't, because a new account is a different person. (Planner, 2026-12-23.)
6. Update the README bullet and the `useGuardedSignOut` comment.

**Assumed (planner, 2026-12-23), founder may overturn:**
- A different user signing in on the same device silently discards the previous user's unsent writes.
  Alternatives would be to warn or block, but a shared phone in a barn is normal and the second
  person must be able to work.
- A held write waits for someone to sign in instead of retrying on a timer, so it goes out as soon as
  its maker is back, not up to a minute later. The owner is in `app/web/src/offline/owner.ts`.
- A write dropped by a deliberate sign-out stays dropped. Before, one caught between two sends still went
  out if the same user signed back in, though they had been told it was lost.
- Held writes have no time limit. They wait until someone signs in.
- A 401 from the API is not a sign-out. It stays retryable (`errors.ts` RETRYABLE), so nothing changes
  there.

**Out of scope:** multi-tab coordination (offline-queue-hardening card), a screen that lists the held
writes, and changes to the deliberate sign-out dialog.

## Effort

S. One branch in `AuthProvider`, an owner field on the refused list, a resume call, one line on the
login screen, and tests. The queue already has the owner check.

## Acceptance

- [x] An involuntary sign-out (the backend's `onChange(false)` without `api.signOut`) keeps the queued
      writes in the mutation cache and in IndexedDB, and keeps the refused list. The cached screens are
      cleared. Unit test.
- [x] The deliberate sign-out still drops everything, as today. The existing test still passes.
- [x] After an involuntary sign-out and a reload, signing in as the same user sends the held writes in
      order, and the refused list reappears. Test.
- [x] Signing in as a different user sends none of them, removes them from the cache and storage, and
      shows none of the previous user's refused entries. Test.
- [ ] The welcome and sign-in screens show "Tienes N registros sin enviar…" only when held writes or refused
      entries exist, without any name or email. (human)
- [x] The README and the `useGuardedSignOut` comment describe the new behaviour.
- [x] CI green (lint, types, unit, e2e).

## Verify

- `grep -n "queryClient.clear\|refusedWrites.clear\|setQueueOwner" app/web/src/features/auth/AuthProvider.tsx`
  must still show the single signed-out branch described above.
- `grep -n "checkOwner\|WriteDropped" app/web/src/offline/queue.ts`: the owner check still drops
  other users' writes and holds them when there is no owner.
- `grep -n "emptied" app/web/src/offline/persist.ts`: an emptied cache is still saved at once.
