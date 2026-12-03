# Spike: offline event capture

Date: 2026-12-02. Card: `offline-event-queue` (#55). Status: research only. The facts below come from reading the code at `d2e67c89` and the exported FlutterFlow app. No code was shipped.

**Bottom line.** v1.1 **does** need offline event writes. The store app replaces the live Flutter app, which keeps writes offline today. Build it as an **in-app queue**: TanStack Query persisted mutations plus a client-generated event id that the API treats as an idempotency key. **Do not use Workbox Background Sync**, which does not run in the Capacitor iOS build or in Safari. **Do not adopt a local-first store**: the server's re-projection already gives the conflict rule. The work is two cards, one small on the server and one medium on the web.

---

## 1. What the code does today

### Web (`app/web`)
- **PWA shell only.** `vite.config.ts` uses `vite-plugin-pwa` with Workbox **precache** (JS, CSS, HTML, Latin fonts) and `navigateFallbackDenylist` for `/api`. It has no runtime caching of API responses and no background sync.
  - Offline, the app shell opens, but every screen that needs data fails.
- **TanStack Query v5**, created as a plain `new QueryClient()` in `src/App.tsx`.
  - Nothing is persisted: no `persistQueryClient`, no `onlineManager` wiring, no `networkMode`.
  - Mutations use the default `networkMode: 'online'`, so offline they **pause** in memory and are lost on reload.
- **The one event write path** is `src/features/events/useRecordEvent.ts`. It takes one body, or `[event, ...follow-ups]` such as a pregnancy check plus the diet change it brings, and POSTs them in sequence to `POST /api/animals/{id}/events`.
  - If the first POST fails, the user sees "connection error" and retries by hand.
  - Its own comment says retrying a partial save "would risk recording the event twice".
- **Auth.** `src/api/client.ts` adds a fresh Firebase ID token to every request through middleware. ID tokens last 1 h.
- **The launcher depends on data.** `EventLauncher` enables or disables entries from the animal's projection windows (`next_heat`, `pregnancy_check`, `calving`), which come from the profile query.
  - An offline user can only open the launcher for an animal whose profile is already cached.

### API (`app/api`)
- **No idempotency.** `services/events.py: record_event` builds `Event(id=uuid.uuid4(), ...)` on the server. `models/events.py` has no unique key a client could send. A replayed POST is a **second event**.
- **Order-independent projection.** After every write, `_after_write` calls `reproject_animal`, which re-folds **all** of the animal's events ordered by `occurred_on`.
  - An event that arrives late but dated earlier lands in the right place in the fold, and alerts re-sync from the result (`alert_sync.sync_animal`, idempotent by (animal, kind, window)).
- **Derived fields are computed once, at insert time.**
  - `_derive` sets CALVING `timing` (and ABORTION loss classification, in the response only) from the projection *as of* `occurred_on`, using the events already on the server.
  - If an earlier event arrives after a later one has been stored, the later one's stored `timing` is not recomputed. That is the only real ordering hazard.
- **Validation is server-side and date-based.** The checks are `_check_date` (not future, not before birth), `_check_female`, `_check_refs`, `animal_removed` (409) and `bull_semen_only` (409).
  - The reproduction-window gating lives in the launcher only, not in the API.
  - So a queued event is judged by the server when it arrives. A refusal is final and must be shown to the user, not retried.
- **`occurred_on` is a date the client sends.** The server never uses arrival time, so an event queued yesterday keeps yesterday's date.

### The live app (FlutterFlow, `smartbell` 1.3.0+205)
- Uses `cloud_firestore` 6.10 with no `persistenceEnabled` override. On iOS and Android, Firestore's **offline persistence is on by default**: writes go to the local cache and sync when the signal returns.
- The forms `await ...set(...)`, which does not resolve until the server acknowledges, so offline the form **spins**. The data is still kept and synced later.
- Users in barns therefore lose nothing today, even if the UI hangs. `mobile-store-release` replaces this app in place under the rule "must not take away anything live users have today" (2026-11-03). An online-only Capacitor build would be a regression for milk logs, weights and diet logs.

## 2. Options compared

| | A. TanStack persisted mutations (in-app queue) | B. Workbox Background Sync (service worker) | C. Local-first store (RxDB, Replicache, PowerSync, ...) |
|---|---|---|---|
| Runs in the Capacitor iOS build | **Yes**: plain JS plus IndexedDB | **No**: WKWebView under `capacitor://` has no service worker unless App-Bound Domains are set up, and Safari has no Background Sync API at all | Yes |
| Runs in Android and desktop Chrome | Yes | Yes | Yes |
| Auth on replay | The token is fetched **at send time** by the existing middleware | Replays the **stored** request, with the token from when it was queued. That token has expired after 1 h, so the request gets a 401 and needs custom replay code | Its own sync auth |
| Fits `useRecordEvent` (ordered multi-POST, snackbars, invalidation) | Yes: same `mutationFn`, add `mutationKey` + `setMutationDefaults` | No: the UI never hears the result | No: rewrite every read and write |
| Conflict rule | The server's: re-project on arrival | Same | Its own merge, duplicating `domain/repro.py` on the client |
| Cost | M (web) + S (API) | M, and still not enough for iOS | L to XL, plus a second source of truth |

**Recommendation: A.** B is ruled out by the platform: the paying users are on iOS through the store build. C would move the reproductive engine to the client, and it solves conflicts we don't have, because events are append-mostly, belong to a single animal, and are re-projected server-side.

## 3. Recommended design

### Server (S): idempotent create
1. `EventCreate` gains an optional `id: UUID`, the client-generated event id.
2. In `record_event`, if an event with that `id` already exists **for the same ranch and animal**, return it with `200` and the current projection, instead of inserting it again.
   - The same id on another animal or ranch is a `409 event_id_conflict`.
   - Otherwise, insert using that id.
   - The primary key already makes a double insert impossible. Catch the `IntegrityError` so that two replays racing each other both get the stored event back.
3. **Fix the one ordering hazard.** After the insert, if any stored CALVING event on that animal has `occurred_on` later than the new event's date, re-derive its `timing` the way `edit_event` does when a date moves.
   - That makes the result the same whatever order events arrive in. It is a few lines plus a test: record a later calving, then an earlier service or calving, and assert the later calving's timing.
4. No migration: `events.id` is already a UUID primary key.

### Web (M): queued event writes
1. **Persist the query cache and the mutations.** Add `@tanstack/react-query-persist-client` with an IndexedDB persister (`idb-keyval`), wrap with `PersistQueryClientProvider`, and set a `buster` (the app version) and a `maxAge`, e.g. 7 days.
   - Persisting queries is what lets the launcher work offline for animals already seen. Persisting mutations is the queue.
2. Give `useRecordEvent` a `mutationKey: ['recordEvent']` and register `queryClient.setMutationDefaults(['recordEvent'], { mutationFn })` **at module load**. Paused mutations restored after a reload can only resume through defaults, because closures are not persisted.
   - The variables must be plain data: `{ animalId, bodies: EventCreate[] }`, with each body carrying its `id: crypto.randomUUID()` generated **when the form is submitted**.
3. After restore, call `queryClient.resumePausedMutations()` from `onSuccess` of the persist provider. `onlineManager` resumes them again on `online`.
   - In Capacitor, also feed `onlineManager` from `@capacitor/network` and resume on `App` `resume`: WKWebView's `online` event is unreliable.
4. **What the user sees.**
   - Offline submit: the form closes with a neutral snackbar, "Guardado sin conexión; se enviará al recuperar la señal" (copy to confirm), and the profile shows the event as pending, read from `useMutationState({ filters: { mutationKey: ['recordEvent'], status: 'pending' } })`.
   - The app shell shows a "N pendientes" chip while the queue is not empty.
   - When the queue drains, the existing success snackbar and invalidation run.
5. **Server refusals while the queue drains** (`4xx` other than 401/408/429) are **not retried**.
   - They become a persistent "No se pudo registrar: <animal> — <reason>" item the user can open and discard. `animal_removed`, `before_birth` and `bull_semen_only` all land here.
   - Retry only network errors and `5xx`.
6. **Multi-body saves** (an event plus its follow-ups) stay in **one** queued mutation. The client ids make each POST safe to replay, so a partial save resumes where it stopped and nothing is recorded twice. That also removes the "would risk recording the event twice" caveat online.
7. **Keep it narrow.** Queue `recordEvent` only. Edits and deletes of events, animal creation and group changes from the groups screen stay online-only in v1.1 and are disabled with a reason while offline. Milk logging (`milk-screens`) should reuse the same mechanism; see open questions.

### Conflict rule for re-projection
- **Arrival order does not matter.** The server re-folds all of an animal's events by `occurred_on` on each write, and with step 3 of the server work, derived fields too.
- **Two devices, same animal, offline.** Both events are kept. The bitácora is append-only and repro events are non-deletable, so a duplicate heat or check from two people is real data that an admin can see and correct. No last-write-wins.
- **Validity is judged at arrival, against server state.** If the animal was removed, sold, or became semen-only meanwhile, the queued event is refused and shown to the user (point 5 above).
- **The launcher's window gating uses the cached projection** and may be stale offline. That is acceptable: the API does not enforce windows, and the projection after sync is authoritative.

## 4. Risks and open questions
- **Firebase auth offline.** `onAuthStateChanged` restores the user from IndexedDB without network, and `getIdToken()` refreshes once online, before the first replayed request. This needs a device test in the Capacitor build. *Assumed fine; verify in the web card.*
- **iOS storage eviction.** Safari can evict IndexedDB for sites unused for 7 days. That does not apply to the Capacitor app, whose storage is app-owned. A queue lost in the browser PWA would hit only PWA users: accept that for v1.1.
- **Ranch switch with a non-empty queue.** The `X-Ranch-Id` header comes from the active ranch at send time. Store `ranchId` in the mutation variables and send it explicitly, or a queued event would go to the wrong ranch.
- **Scope beyond events: decided 2026-12-02.** Milk logs are the live app's most-used offline write, and the founder confirmed they **take the same queue**. Build the queue as a generic persisted-mutation mechanism (mutation key per write kind, a client id on every create), not as something specific to events. `milk-screens` and `mobile-store-release` use it, so the in-place replacement keeps offline parity. The milk API needs the same idempotent create as events.

## 5. Proposed follow-up cards
1. `events-api-idempotent-create` (S, API): server steps 1–4 with tests.
2. `offline-event-queue-web` (M, web): web steps 1–7. Depends on 1 and `event-launcher`. Acceptance: record a heat offline, reload, come back online, and see one event and the success snackbar; a refused event shows in the failed list; a Playwright test with `context.setOffline(true)`.
3. `milk-screens` / milk API: milk-log writes go through the same queue, and their create takes a client id (founder decision, 2026-12-02).
4. Note on `mobile-store-release`: add `@capacitor/network` and the resume hook, and include offline parity in its parity check.
