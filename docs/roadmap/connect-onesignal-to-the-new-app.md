---
id: connect-onesignal-to-the-new-app
title: Connect OneSignal to the new app
summary: Farmers in the new app get welcome, first-cow, sales and comeback messages the moment something happens, written by the founder in OneSignal. Email first; phone push with the store build
verifiedAt: 2026-12-31
---

# Connect OneSignal to the new app

## Problem

OneSignal only knows the old app. A farmer who signs up in the new app doesn't exist there, so they get no welcome,
no help getting started and no comeback message. A search of `app/` for `onesignal` finds nothing (2026-12-31).

The live journeys also start from when the *old* app was last opened, not from what the farmer did. The full
inventory is in `docs/spikes/mixpanel-onesignal-carry-over.md`.

## Why

The founder decided to keep OneSignal (2026-12-30) and wants messages to go out the moment something happens
(2026-12-31). The account is on a paid plan, and OneSignal includes custom events, which can start a journey, on
[all paid plans](https://documentation.onesignal.com/docs/en/custom-events). Our server already knows when each of
these things happens. The founder can then write and change messages without a deploy.

## What it touches

**API, new:**
- `app/api/smartbell/services/onesignal.py`: the OneSignal client and the rules below.
- `app/api/smartbell/jobs/onesignal.py`: resends what failed.
- One table, `onesignal_outbox`, and its migration. **Approved by the founder (2026-12-31).**
- `app/api/tests/test_onesignal.py`.

**API, changed:**
- `settings.py` and `app/api/.env.example`: `ONESIGNAL_APP_ID`, `ONESIGNAL_API_KEY`. Both unset means off.
- `services/accounts.py` `open_session`: new account, confirmed email.
- `services/animals.py` `create_animal`: first animal. `services/siniiga_transfers.py` also calls it.
- `routes/milk.py` `put_herd_log` and `put_cow_logs`: milk logged.
- `services/revenuecat.py` `apply_event`: Pro starts or ends.
- `jobs/daily.py`: inactivity.
- `routes/*`: each of those routes sends what it queued, after its commit (`Outbox.send`).

**Deploy:** `scripts/deploy.sh` (optional secrets, plus a Cloud Run job and its schedule) and `docs/hosting.md`.

**Web app:** nothing.

## Approach

### Events

Names are fixed once the founder builds a journey on them, so don't rename them later.

| Event | Sent when | Properties |
|---|---|---|
| `account_created` | The first session with a confirmed email | `from_old_app` |
| `first_cow_registered` | The first animal of any kind in the owner's real ranches | `kind` |
| `milk_logged` | Milk is saved, at most once a day per ranch owner | none |
| `membership_started` | Pro goes from off to on | none |
| `membership_ended` | Pro goes from on to off | none |
| `inactive_7_days`, `inactive_30_days` | The daily job finds the app hasn't been opened for that long | none |

Tags kept on the OneSignal user, for filtering: `uses_new_app`, `has_plan`, `cows_registered`, `language` if known.

- **Who:** ranch events go to the ranch's **owner**, whoever recorded them, because these messages are about getting
  started and paying. `account_created` and inactivity go to the person (assumed).
- **Never from the demo ranch** (`Ranch.is_demo`).
- **`from_old_app`** is true for a user the legacy import created, so they aren't welcomed as strangers. Look the
  user up in `legacy_import_map` (`models/legacy.py`).
- **Pro:** compare before and after `sync_user_pro`. `apply_event` re-reads RevenueCat on every webhook, so most
  calls change nothing. The legacy import (`import_pro_entitlement`) must send no events.
- **Inactivity** reads `users.last_active_at`, and only for people who have opened the new app. Send once per
  absence. The job runs at 05:00, so the journey must wait for daytime before sending.
- **No backfill:** switching this on sends no events for things that already happened. An existing user is added to
  OneSignal at their next event.

### Delivery

1. The event is written to `onesignal_outbox` in the **same transaction** as the thing it describes, with a unique
   key (person, event, and the day or the absence) so it can't be queued twice.
2. Right after the commit, still inside the request, the API sends it with a timeout of about 2 seconds.
   - Not a FastAPI background task: `deploy.sh` runs the API at `--min-instances=0` without always-on CPU, so work
     after the response may stall.
   - A failure is logged without personal data and never fails or changes the farmer's request.
3. A Cloud Run job every 5 minutes resends what is still pending. It gives up after 3 hours, and says so in the log.

**OneSignal's rules that shape this** ([events](https://documentation.onesignal.com/reference/create-custom-events),
[users](https://documentation.onesignal.com/reference/create-user), read 2026-12-31):
- An event for an unknown user is refused, inside a **202** answer. So create the user first, and read the `errors`
  list instead of trusting the status code.
- Repeats with the same `idempotency_key` are ignored on a best-effort basis for 4 hours. Keep one key per outbox row
  and stop retrying before that.
- Creating a user with an `external_id` that exists updates it. The email's `enabled` defaults to **true**, so
  sending the email again could re-subscribe someone who unsubscribed. **Send the email subscription once,** then
  only tags. Prove this against a test app.
- What happens when the email already belongs to another OneSignal user isn't documented. Old-app users already have
  a record with the same uid and email, so test that case first.

### Identity and privacy

- `external_id` is the **Firebase uid** (`users.firebase_uid`), as in the old app. Never our own `users.id`.
- **Only confirmed emails** (`users.email_verified_at`), the same rule as the daily digest: anyone can sign up with
  someone else's address. Google and Apple sign-ups normally arrive confirmed, so their welcome is immediate. An
  email-and-password farmer gets it after confirming (assumed).
- Send only the uid, email and tags above. No name, phone or ranch name.
- `EMAIL_ALLOWLIST` applies: staging holds copies of real customers, so an address that isn't on the list never
  reaches OneSignal.
- **Staging:** off, unless it gets its own OneSignal app. It must never use production's key.
- **Production stays off until the privacy notice is public and names OneSignal** (assumed, same rule as Clarity).
  See `public-privacy-and-terms-pages-with-a-switch-that-stops-clar`.
- A `delete_user` function calls OneSignal's delete by `external_id`, for `delete-my-account` to use.
- Use a **new** API key in Secret Manager (`onesignal-api-key`), not the ones in the FlutterFlow export.

### Who sends what

**Decided by the founder (2026-12-31):** welcome and comeback emails come from OneSignal, not our own system. This
replaces the 2026-12-30 answer ("option B"), and the welcome-and-comeback-emails card stays archived.

OneSignal: welcome, getting started, sales and comeback messages. Our system: daily digest, 06:00 web push and task
alerts. Don't turn on OneSignal web push.

### As built (2026-12-31)

- Migration **0025** (0024 was taken by usage recording).
- **The email is sent once by looking first.** Before each event the API reads the person's
  OneSignal user and adds the email only if they have none. An old-app user who unsubscribed is left alone.
- **`language` is not sent:** we don't store it.
- **Inactivity** counts from 05:00: whoever reached 7 or 30 days in the last 24 hours. If the daily job misses a
  day, that day's people get no message, because catching up would also message people who left before the switch.
- **An unconfirmed owner's events are dropped, not held.** They may register a cow before confirming, so
  `first_cow_registered` never comes. The Welcome reminder must therefore also check that `cows_registered` is 0.
- **`last_active_at`** is now refreshed by any signed-in request, at most once an hour. It was only set on load, so
  someone who never closes the app would have been told they were away.
- **The job** tries people in random order and stops only when OneSignal is down, so one bad event can't block the
  rest. It fails visibly in Cloud Run when messages are lost or the key is refused.
- **Pro** starting, ending and starting again on one day sends the start once.
- The tags are refreshed with each event, so `cows_registered` can lag behind. It counts every animal of any kind.
- With OneSignal off, a deploy removes the 5-minute schedule.
- Cost: Cloud Run bills each run at least a minute, so the 5-minute job is up to about $10 a month per environment.

### Journeys the founder builds in OneSignal

The PR gives the steps. Nothing is changed in OneSignal without the founder.

| Journey | Starts with | Idea |
|---|---|---|
| Welcome | `account_created`, `from_old_app` false | Welcome email, then wait until `first_cow_registered` for 2 days; if it doesn't come, a reminder |
| Moved from the old app | `account_created`, `from_old_app` true | "Your ranch is here" |
| Sales | `first_cow_registered` | Wait two weeks; send only if `has_plan` is false |
| Thanks for joining | `membership_started` | What the plan includes |
| Comeback | `inactive_7_days` or `inactive_30_days` | Wait until daytime, then "come back" |

- OneSignal's yes/no steps test **segments**, not tags. Make the segments "No plan" (`has_plan` is `false`) and
  "No cows" (`cows_registered` is `0`) first.
- Every email needs OneSignal's unsubscribe link.
- Use the prices the app shows. Two of today's pushes say "$49.99 al año".
- A journey that starts from an event can be entered again each time it arrives, so don't start one from
  `milk_logged` without an exit rule.
- The old journeys can't be paused, only stopped and archived. That is
  `pause-onesignal-s-sales-and-comeback-journeys-before-farmers`.

### Out of scope

- Phone push. It comes with `mobile-store-release`, which should include the OneSignal SDK and call `login` with the
  uid. That card plans FCM directly, so it has to settle which one it uses.
- WhatsApp and SMS, BuildShip, and moving the daily digest to OneSignal.
- Mixpanel events (`mixpanel-events-in-the-web-app`). OneSignal already streams its message events into Mixpanel.

## Effort

M. One client, one table, five hook points and a small job. Most of the care goes into retries, consent and tests.

## Acceptance

- [x] With the OneSignal settings unset, the app makes no call to OneSignal and queues nothing.
- [x] Each event in the table is sent once, with the Firebase uid, and never from a demo ranch.
- [x] When OneSignal is slow, down or refuses the event, sign-up, registering a cow, logging milk and the RevenueCat webhook still succeed, and the job delivers the event later.
- [x] A 202 answer that lists the event as failed counts as a failure and is retried.
- [x] Unconfirmed emails, and addresses outside `EMAIL_ALLOWLIST` when it is set, never reach OneSignal.
- [ ] (human) Someone who unsubscribed in OneSignal stays unsubscribed after later events, shown against a test app. Covered by tests against a fake; needs a test app and its key. Also try an email that already belongs to another OneSignal user.
- [x] The legacy import, and switching this on, send no events for the past.
- [x] No email, uid or key appears in the logs.
- [x] CI green, with tests for each event, the retry job and the no-duplicates rule.
- [x] (human) The founder approves the migration before the work starts. Approved 2026-12-31.
- [ ] (human) The founder creates the API key and adds it to production once the privacy notice is public.
- [ ] (human) The founder builds the Welcome journey, signs up with a test account and gets the email within minutes.

## Verify

- `grep -n "min-instances\|cpu-throttling" scripts/deploy.sh`: does the API still scale to zero without always-on CPU?
- `ls app/api/migrations/versions | tail -1`: the next free migration number (0025 is this card's).
- `hc roadmap list --filter privacy`: is the privacy notice live, and does it name OneSignal?
- OneSignal's pages linked above: the 202-with-errors answer, the 4-hour window and `enabled` defaulting to true.
