# Offline

Two halves: what is recorded without signal is queued and sent later, and what the barn needs to read
is kept on the device.

## Reading

While there is signal, `refresh.ts` reads the active ranch's herd, potreros, open tasks and first 200
profiles into the query cache, which `persist.ts` stores in IndexedDB. A screen asks the server as
always, and falls back to what is kept when it gets no answer.

| File                                  | What it does                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------------------- |
| `refresh.ts`, `OfflineRefresh.tsx`    | What is read ahead, and when.                                                           |
| `useOnline.ts`, `useUnreachable.ts`   | Whether there is signal; whether the server can answer this query.                      |
| `DataAsOf.tsx`, `NotOnDevice.tsx`     | "Datos de las 14:05", and what stands in for a spinner that would never end.            |
| `SignalButton.tsx`, `NeedsSignal.tsx` | An action only the server can do: disabled without signal, with the reason.             |
| `cacheRanch.ts`                       | Whose ranch the cache is: another ranch's is dropped before it is shown.                |
| `../features/animals/list/herd.ts`    | The saved herd, and `localPage`: what `GET /api/animals` would answer. Keep it in step. |
| `../features/auth/keptAccount.ts`     | The account the app opens with when the session can't be asked for.                     |

- **A refusal is an answer.** Only "no answer" (network, timeout, 5xx) falls back to saved data.
- **A new screen** handles three states: data (with `DataAsOf`), `isPaused` without data
  (`NotOnDevice`), and an error without data. Data on hand is shown even if its refresh got no
  answer, and gives way to the error if the server refused it (`isRefused`).
- **A new server-only action** uses `SignalButton` (or `disabledReason` in a `DataTable`). Mutations
  outside the queue fail at once without signal; they are never held and sent later.
- **Screens are stored every 2 s at most**, queued writes at once. If the store is full, the writes are
  kept without the screens.

## Writing

Writes made in the barn go out when the signal returns (docs/spikes/offline.md §3). A queued write
is a TanStack mutation that is persisted with the query cache in IndexedDB, so it survives a reload
or the app being killed.

### Pieces

| File                            | What it does                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `queue.ts`                      | `WriteKind` (prepare, scope, send, describe, onSent), the retry rule and the refusal handling.          |
| `writes.ts`                     | The registry of kinds (`recordEvent`, `milkHerdLog`, `milkCowLogs`) and `registerQueuedWrites`.         |
| `useQueuedWrite.ts`             | The hook a form uses: `submit(input)`, and three outcomes: `onSent`, `onQueued`, `onRefused`.           |
| `errors.ts`                     | Reads a failed answer: retryable (no answer, 401, 408, 429, 5xx) or refused (any other 4xx). `newId()`. |
| `persist.ts`                    | The app's `QueryClient` and the IndexedDB persister (`maxAge` 7 days, buster `v1`).                     |
| `owner.ts`                      | Who is signed in, so whose writes may go out.                                                           |
| `connectivity.ts`               | Start-up online state, resume on returning to the foreground, `claimQueue` on sign-in.                  |
| `refused.ts`                    | The refused list, in `localStorage` until discarded, or its maker signs out.                            |
| `PendingWritesChip.tsx`         | The header's "N pendientes · M sin registrar" chip and its list, where a write can be discarded.        |
| `tabs.ts`, `OtherTabNotice.tsx` | Which tab runs the app, and what the others show.                                                       |
| `OfflineQueryProvider.tsx`      | `PersistQueryClientProvider`, resuming restored writes once they are back.                              |

### Rules

- **Variables are plain data.** A restored write has only its key and variables; it is sent
  through the mutation defaults registered at start-up. Never put a callback or a class in them.
- **Every body carries a client id**, made when the form is submitted. The API answers a replay
  with what it stored (events 200, milk logs as they are now), so a send cut off midway is sent
  again whole and nothing is recorded twice.
- **Writes to the same record go out in the order they were made**, also after a reload: each kind
  names a `scope`, and one scope sends one write at a time. Events: the animal. Milk logs: the
  ranch and day (one write can log many cows). A write waiting to be sent again holds back the ones
  behind it; a refused one doesn't. Different scopes send in parallel.
- **The ranch is fixed when the write is made** and sent as `X-Ranch-Id`.
- **A refusal is final.** While the form waits, it hears it (snackbar with the reason, the form
  stays open). After the form let go, it goes on the refused list with its reason.
- **A write that can't go out at once is queued**: the form closes with "Guardado sin conexión",
  and the success snackbar (naming the animal) comes when it is sent.
- **One person's records never go out with another's account.** Each write, and each refused one,
  carries its maker's user id. The cached screens go on every sign-out; the rest depends:
  - **A sign-out the user chose** (`signOut` of `useAuth`) drops the queue and the refused list.
    `useGuardedSignOut` asks first.
  - **Any other** (a revoked session, a refused account, leaving the session-error screen, where no
    account is open) keeps both without asking, reloads included, with no time limit. `HeldRecordsNotice`, on the
    welcome and log-in screens, says how many there are, not whose.
  - **The same user signs back in:** their writes are sent, in order, and the refused list shows again.
  - **Someone else signs in** (or signs up): the app asks before it opens their account
    (`othersRecords` in `AuthProvider`, `OthersRecordsDialog`), saying how many records there are, not
    whose. Until they answer nothing is sent, shown or deleted, and a reload asks again. "Regresar"
    signs them out and keeps the records; "Continuar y borrarlos" opens the account and deletes both,
    unsent and unseen (`claimQueue`). It opens at home (or the first-cow step, or a pending
    invitation), never on the page that was open: that one may be the previous person's. To know what is held, no account opens until the stored queue
    has been read; if it can't be, or takes over 3 s, only what is in memory and the refused list count.
- **One tab runs the app** (`tabs.ts`), because each has its own cache and would overwrite the other's
  queue. It holds the Web Lock `smartbell-queue`; another tab shows "Smartbell está abierta en otra
  pestaña", and "Usar aquí" moves the app to it. The old tab waits up to 3 s for the writes on their
  way, stores the rest and lets go; one cut off is sent again with the same ids. A tab that doesn't
  answer in 8 s has the lock taken from it. One with writes the device could not store keeps the app;
  if it is taken by force, it holds them in memory, says so, and sends them when the app is back there. Without Web Locks (old browsers, plain `http`), every tab runs it.
- **Any write on the chip's list can be discarded**, once confirmed: it leaves the cache and the store,
  and the ones behind it in its scope go out. If a send was already on its way, the server may still
  take it.
- **Requests time out after 20 s**; only network errors and timeouts are retried.
- **If the device can't store the queue**, the user is told to keep the app open (`storage.ts`),
  and a store that can't be read (it fails, or takes over 3 s) is never overwritten or deleted that session.
- **Never rename a kind's `key`**, and bump `BUSTER` only when the stored shapes can no longer be
  read: either loses the writes waiting on devices.

### Adding a kind

1. Write a `defineWrite({...})` beside the feature (see `features/events/recordEventWrite.ts`,
   `milkWrites.ts`).
2. Add it to `WRITES` in `writes.ts`.
3. In the form: `const write = useQueuedWrite('<key>', { onSent, onQueued, onRefused })` and
   `write.submit(input)`.

## Capacitor (mobile-store-release)

Feed `onlineManager` from `@capacitor/network` with `onlineManager.setEventListener`, and call
`resumeQueuedWrites(client)` from the `App` plugin's `resume` event: WKWebView's `online` event is
unreliable.
