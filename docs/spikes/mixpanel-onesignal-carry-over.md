# Spike: carrying Mixpanel events and OneSignal messages over to the new app

Roadmap card: `docs/roadmap/carry-mixpanel-events-and-onesignal-messages-over-to-the-new.md`.
Date: 2026-12-30. Research only: nothing was changed in Mixpanel, OneSignal or the app. Counts and names only, no personal data.

## TL;DR

- **Mixpanel: carry it over, small.** Send about 20 events from the web app, with the live names wherever a saved funnel uses them. Size S to M.
- **The saved funnels will not work for the web app even with the same names.** They start at "First App Open", which only the mobile SDK sends, and include two screens the new app doesn't have. The web needs its own copy of the funnel.
- **OneSignal: keep it and connect it to the new app** (founder, 2026-12-30). Today it only knows the old app: in 90 days it sent 201 pushes to 72 recipients, and 3 were opened. Our server should tell it who each farmer is and what they've done.
- **Pause two journeys just before inviting old-app farmers to the web app,** not earlier. The journeys only look at when the *old* app was last opened. A farmer who moves will look inactive and get "¿Cómo van sus vacas?" and "buy the annual plan" messages while using Smartbell every day.
- **Two beliefs were wrong.** The identity link is only partly safe ([Identity](#identity)), and no journey uses the `user_welcome` tag.

## Decided by the founder (2026-12-30)

OneSignal stays and gets connected to the new app: option (a) in [OneSignal recommendation](#onesignal-recommendation). The first version of this finding recommended retiring it once the store build ships.

## How this was measured

- **Mixpanel**, project "Smartbell": event totals for the last 90 days (to 2026-12-30), and for 1 July to 30 September 2026, when ads were running. All 17 saved funnels and the one flow were opened to read their steps.
- **OneSignal**, app "Smartbell App": journeys, segments, templates, in-app messages, webhooks and all-time journey statistics.
- **Live app code:** the local FlutterFlow export, version 1.3.0+205. It has 165 calls that send a Mixpanel event, as the audit said. In 90 days 137 of 249 events came from 1.3.0, so it is the version most people run.

**Limits:**
- Volumes are tiny and may include test accounts. Read them as "used or not", not as rates.
- Three saved reports returned no steps or data ("New cow logged", "Create cow onboarding > end", "Null - onboarding?"), so their events are inferred from their titles. Mixpanel's seven default activity reports were not opened.
- The three journey emails were not read, only their names, triggers and counts.

## Mixpanel map

249 events from 56 users in 90 days, against 4,800 events in July to September. Traffic followed the ads.

"Funnels" is how many of the 17 saved funnels use the event. The three current ones (April 9th, July 25th and "Onboarding & Schedule-Call") share the same 15 steps.

### Onboarding and sign-up

| Live event | 90 days | Jul–Sep | Funnels | In the new app | Do |
|---|---|---|---|---|---|
| `$ae_first_open` (First App Open) | 15 | 406 | 17 + flow | None: only the mobile SDK sends it | Drop on web |
| `Onboarding > Slides start` | 42 | 574 | 12 | `/bienvenida` opens (one screen, no slides) | Keep |
| `Onboarding > Slides finish` | 19 | 327 | 12 | No slides | Drop |
| `Signup start` | 19 | 440 | 17 | `/registro` opens | Keep |
| `User > Sign Up General` | 2 | 44 | 3 | Account created, any method | Keep |
| `User > Sign Up Google` | 1 | 37 | 2 | Account created with Google | Keep |
| `User > Sign Up Apple` | 1 | 0 | 2 | Account created with Apple | Keep |
| `User > Sign Up Regular` | 0 | 7 | 2 | Account created with email | Keep |
| `Login` | 5 | 217 | 0 | Existing account signs in | Keep |
| `Welcome >  Herd size` | 2 | 143 | 5 | `/tu-rancho` questions open | Keep |
| `Welcome >  Herd size captured` | 1 | 74 | 5 | Questions saved | Keep |
| `Insights > Insight 1 loaded` | 1 | 69 | 5 | "Así se ve tu rancho hoy" opens | Keep |
| `Insights > Insight 1 finished` | 1 | 81 | 5 | Continue from that screen | Keep |
| `Create cow onboarding > start` | 1 | 66 | 5 | `/primera-vaca` form opens | Keep |
| `Create cow onboarding > end` | 0 | 14 | 5 | First animal saved | Keep |
| `Create cow onboarding > skipped` | 1 | 14 | 0 | "Omitir por ahora" | Keep |
| `Cow compare > loaded`, `> finished` | 0 | 14 each | 5 | Left out of the new flow on purpose | Drop |
| `Onboarding > Goals` | 1 | 9 | 9, all old | Left out on purpose | Drop |

**The two `Welcome >  Herd size` names have two spaces after the `>`.** Copy them exactly, or they become new events.

### Paywall

| Live event | 90 days | Jul–Sep | Used by | In the new app | Do |
|---|---|---|---|---|---|
| `onboarding_paywall_loaded` | 2 | 44 | 8 funnels, "Paywall loaded" | `/oferta` opens | Keep |
| `Schedule call membership onboarding` | 0 | 5 | 8 funnels, probably, as "Call scheduled" | "Agenda un demo" | Keep |
| `View > Annual Membership` | 1 | 16 | None | Annual plan chosen | Keep |
| `View > Monthly Membership` | 0 | 8 | None | Monthly plan chosen | Keep |

- In the new app only a farmer who registers a first cow sees the offer. In the live app those who skipped saw it too. Compare paywall views with that in mind.
- **No event records a purchase.** The project notes say RevenueCat sends revenue events, but none arrived in either period.

### Daily use

No saved funnel uses these.

| Live event | 90 days | Jul–Sep | In the new app | Do |
|---|---|---|---|---|
| `Viewed > Milk Logs` | 15 | 283 | `/leche` | Keep |
| `Viewed > Animal list` | 6 | 75 | `/vacas` | Keep |
| `Viewed > Task list` | 2 | 39 | `/tareas` | Keep |
| `Action > Milk Price update` | 3 | 9 | Price saved in `/leche/precios` | Keep |
| `Action > Milking cows change log` | 2 | 17 | The new app counts cows itself | Drop |
| `Action > Task creation start` | 1 | 1 | `/tareas/nueva` | Drop |
| `View > Task creation start: form` | 1 | 6 | Same screen as above | Drop |
| `Create animal > Cow form extended` | 1 | 17 | `/vacas/nueva` | Drop |
| `Action > Invite user start` | 1 | 8 | `/config/usuarios/nuevo` | Drop |
| `Viewed > My profile` | 1 | 69 | `/config/perfil` | Drop |
| `View > Cow profile` | 2 | 13 | Animal profile | Drop |
| `View > Cow logs` | 1 | 1 | Animal history | Drop |
| `View > Cow Nutrition logs` | 2 | 2 | Animal history | Drop |
| `View > Cow Genealogy logs` | 1 | 8 | Animal profile | Drop |

`Action > Task creation end` had no traffic in 90 days and 2 events in July to September. Keep it, because task creation is one of the four areas the card names. The other events in the code had no traffic in 90 days and no current funnel: drop them.

### Sent by the SDK or by OneSignal, not by our code

| Event | 90 days | Source | Do |
|---|---|---|---|
| `$ae_session` | 37 | Mobile SDK | Drop: Mixpanel works out web sessions itself |
| `$ae_updated` | 13 | Mobile SDK | Drop |
| `$campaign_delivery` (hidden in Mixpanel) | 201 | OneSignal | Stays: OneSignal keeps sending it |
| `$campaign_received` | 37 | OneSignal | Same |
| `$app_open` | 3 | OneSignal, by its message fields | Same |
| `$campaign_open` | 1 | OneSignal, by its message fields | Same |
| `Push Unsubscribed` | 4 | OneSignal, by its message fields | Same |

**OneSignal feeds its message events into Mixpanel.** Nobody had written this down. The events carry `$source = onesignal`.

## Identity

The spec said history carries over because the uid is the same everywhere. That is only partly true:

- **Mixpanel:** the live app calls `identify` when someone signs *up* (`onboarding_step01_signup2`), never when they log *in* (`login2`), and never calls `reset`.
  - All 5 `Login` events in 90 days have no user id, and neither do 12 of the 15 `Viewed > Milk Logs`.
  - So part of a returning farmer's history sits under an anonymous device id and won't join their account.
  - Compare old and new by **event counts and funnel steps**, not by following the same people.
- **OneSignal:** the email record has the uid, because `addUser` sets it. The live app never calls `OneSignal.login`, so from the code a phone's push subscription is not tied to the farmer. We can't pick out "farmers who moved" to stop their pushes.

The new app fixes the Mixpanel part by calling `identify` on every sign-in.

## Mixpanel recommendation

**Send the "Keep" events above, plus two new ones,** because the live app measures neither:
- `Membership purchased`, when the payment is confirmed, with the plan.
- `Milk log saved`, the main daily habit.

**How:**
- **Library:** `mixpanel-browser`, imported from `mixpanel-browser/src/loaders/loader-module-core` and loaded after first render.
  - I built both versions (2.88.0): the default is 140 KB gzipped because it includes session recording; the core is **47 KB**. Clarity will cover recordings.
  - It runs in the Capacitor web view, so the store build should reuse it (not tested).
- **Sign-in:** `identify` with the **Firebase uid**, `auth.uid()` in `AuthProvider.tsx`. Not `account.user.id`, which is our own database id. Never send email, name or phone.
- **Sign-out:** `reset`. The prototype showed it also clears shared properties, so set `platform` and `is_demo` again afterwards.
- **Properties on every event:** `platform: web`, to separate old and new, and `is_demo`, so the example ranch can be filtered out.
- **Turn off** autocapture and automatic page views.
- **Content policy:** add `https://api-js.mixpanel.com` to `connect-src` in `app/firebase.json`. The library is bundled, so `script-src` doesn't change.
- **Failure:** offline or blocked, the app must behave exactly as it does today.
- **A web funnel in Mixpanel:** `Onboarding > Slides start` → `Signup start` → `User > Sign Up General` → `Welcome >  Herd size` → `… captured` → `Insight 1 loaded` → `… finished` → `Create cow onboarding > start` → `… end` → `onboarding_paywall_loaded` → `Membership purchased`. Leave the old funnels as they are.

**Staging gets its own Mixpanel project.** Its token goes in staging's `web-build-env`, production's in production's, and local development sends nothing. Test traffic would swamp real numbers this small. It should cost nothing: the free plan covers [up to 1M events a month](https://mixpanel.com/pricing/), counted [across all projects](https://docs.mixpanel.com/docs/pricing).

The prototype checked the size and the `identify`/`reset` behaviour. It did not send an event to Mixpanel. I also didn't confirm which identity-merge mode the project uses; check it in the project settings before building.

## OneSignal inventory

Three journeys are live. There are no in-app messages, OneSignal custom events or journey webhooks. The only two sends outside journeys are from 2025 and reached nobody. One email template, "Conversión Día 10", and one push template, "Regreso 30 días", are in no journey.

About 670 push and email subscriptions are over a week inactive, 7 were active in the last week, and 113 of all subscriptions are email.

"Sent" for email isn't in the 90-day data, so those cells show emails received.

| Journey and message | When | Channel | 90 days | All time: sent / clicked | New app |
|---|---|---|---|---|---|
| **01. Onboarding** | First opened under 3 hours ago, **or** not opened for 7 days | | | | |
| Bienvenida | 5 minutes | Email | 2 received | 117 / 2 | **Lost** |
| Bienvenida ("¿Cuántos litros dieron tus vacas hoy?") | +1 day | Push | 13 | 842 / 14 | Lost; `daily-milk-log-reminder-push` is on the board |
| Recordatorio Día 3 (register your cows) | +2 days | Push | 15 | 218 / 4 | Partly: first-event task and daily digest |
| Educación Día 5 | +2 days | Email | 1 received | 24 / 0 | **Lost** |
| Chequeo Semana 1 (how many cows registered) | +2 days | Push | 16 | 208 / 0 | Partly: "Llevas 1 de N vacas" banner |
| Conversión Día 14 (annual plan) | +7 days | Push | 18 | 203 / 0 | **Lost** |
| **02. Conversion** | First opened over 14 days ago | | | | |
| Conversión Día 21 | At once | Email | 4 received | 102 / 1 | **Lost** |
| Day 28 (annual plan) | +7 days | Push | 18 | 588 / 4 | **Lost** |
| **03. Re-engagement** | Not opened for 30 days | | | | |
| Push 1 ("¿Cómo van sus vacas?") | At once | Push | 24 | 641 / 6 | **Lost** |
| Push 2 | +14 days | Push | 35 | 573 / 5 | **Lost** |
| WhatsApp CTA | +7 days | Push | 62 | 566 / 2 | **Lost**; the app has a WhatsApp link |

The new app's daily digest email and 06:00 push list the day's tasks. They don't replace a welcome, a sales message or a "come back" message.

**Problems in the live setup:**
- **No journey reads a tag.** All use the first or last time the old app was opened, so `user_welcome` has no effect.
- **"Free users with no active subscription" doesn't check for a subscription.** Paying farmers can get the sales messages.
- **The welcome journey also takes in inactive users,** so people who left long ago can be sent the welcome.
- **Prices:** two pushes say "$49.99 al año". The new app shows $999 MXN.

## OneSignal recommendation

| Option | What it takes | Cost |
|---|---|---|
| **(a) Keep it and connect it to the new app (chosen)** | A server integration, journeys based on our own activity data, and the OneSignal SDK in the store build | M to build, plus a second messaging system to maintain. OneSignal is [free under 1,000 monthly active users for mobile push, then from $19 a month](https://onesignal.com/pricing) |
| (b) Retire it now | Turn off the journeys | No build, but old-app users stop getting anything |
| (c) Keep it for the old app only | Nothing | No build, but farmers in the new app never get a message from it |

**What connecting means:**
- Our API creates each new farmer in OneSignal with the Firebase uid as `external_id` and their email. It must not slow down or break sign-up if OneSignal is down.
- It keeps a few facts up to date: cows registered, last activity, has a paid plan. Journeys use those instead of when the old app was opened.
- The founder writes and edits messages in OneSignal, with no deploy.
- When a farmer's account is deleted, their OneSignal record goes too.

**Who sends what,** so nobody gets the same thing twice:
- **OneSignal:** welcome, reminders to get started, sales and comeback messages.
- **Our own system:** the daily digest email, the 06:00 web push and task alerts. OneSignal has no web push set up; leave it off.

**In steps:** email first, for web farmers. Phone push comes with `mobile-store-release`, whose build should include the OneSignal SDK and call `login` with the uid, which the old app never did.

**Check before building:**
- **Plan: settled.** The account is on a paid plan (founder, 2026-12-31), which includes [starting a journey from an event](https://onesignal.com/events), such as "first cow registered". The spec is `docs/roadmap/connect-onesignal-to-the-new-app.md`.
- **Push in the store build.** `docs/decision-memo-stack.md` and `mobile-store-release` plan push through FCM directly. Both need to say how that fits with the OneSignal SDK.

**BuildShip was considered and isn't needed.** Our server already knows when things happen and can tell OneSignal directly, and Journeys are the no-code part.

**Fix now, whatever the timing:** "02. Conversion" doesn't check for a paid plan, so paying farmers can get sales messages.

## Secrets

The OneSignal REST keys are written into the exported `firebase/functions/index.js`. I found no sign that the export was shared, and they were never committed to this repository. The decision in `legacy-firebase-lockdown.md` stands: rotate them if the export was ever shared outside. The new API should use its own new key, kept in Secret Manager, not the exported ones.

## Privacy

Mixpanel would receive a farmer's uid and what they do in the app. OneSignal would also receive their email. The new app has no privacy notice page yet. This is the same founder decision as for Clarity, so settle both together.

## Proposed follow-up cards

| # | Title | Summary | Type | Size |
|---|---|---|---|---|
| 1 | Mixpanel events in the web app | Send the "Keep" events and the two new ones, with `identify` and `reset`, a staging project, and a web copy of the onboarding funnel | Feature | S–M |
| 2 | Pause OneSignal's sales and comeback journeys before farmers move | Just before inviting old-app farmers, the founder stops and archives "02. Conversion" and "03. Re-engagement" (OneSignal has no pause), so farmers on the web app aren't told they left | Chore (human) | S |
| 3 | Welcome and comeback emails from the new app | Archived by the founder (2026-12-31): these become OneSignal journeys, under card 4 | Feature | – |
| 4 | Connect OneSignal to the new app | The API creates each farmer in OneSignal and keeps their activity and plan up to date, so journeys work for the new app. Email first; phone push with the store build | Feature | M |

- Do **1** before farmers are invited, so there are numbers from day one.
- **2** has no benefit until old-app farmers start moving, then takes minutes. The cost: farmers who really did leave stop hearing from us. In 90 days those two journeys sent 139 pushes and got 2 opens.
- Card 1 and `microsoft-clarity-session-recordings-on-the-web-app` both add to `app/web/src/analytics/` and the same `app/firebase.json` line. Build one after the other.
- `mobile-store-release` should add an acceptance item: Mixpanel events arrive with `platform` set to iOS or Android.
