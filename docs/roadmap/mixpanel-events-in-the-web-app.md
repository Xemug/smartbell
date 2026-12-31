---
id: mixpanel-events-in-the-web-app
title: Mixpanel events in the web app
summary: The web app sends the onboarding, paywall and daily-use events your funnels need, under the same account ids, with test traffic kept out
verifiedAt: 2026-12-31
---

# Mixpanel events in the web app

## Problem

The new web app sends nothing to Mixpanel (`grep -rni mixpanel app/` is empty). As farmers move to it, the founder's
funnels go quiet: onboarding, paywall, tasks, sign-up and login. The spike
`docs/spikes/mixpanel-onesignal-carry-over.md` mapped the live app's events. The founder now wants a **full tracking
plan for the new app** before any code. It should cover:
- what the old app tracks;
- how that maps to the new app;
- exactly what the new app will track;
- what the new funnels look like in Mixpanel.

## Why

The founder decides with Mixpanel. Onboarding and the demo ranch are new, and payments on the web are new, so this
is when before/after numbers matter. The spike found the old app never calls `identify` on login, so part of the
history is anonymous. The new app can start clean.

## What it touches

**Phase 1, the plan (a document):**
- **New:** `docs/analytics/tracking-plan.md`.
- **Read:**
  - the spike;
  - the Mixpanel project, read-only through the Mixpanel connector: the 17 saved funnels, the flow, event volumes;
  - the new app's routes (`app/web/src/app/routes.tsx`, `appRoutes.tsx`);
  - its flows: onboarding (`features/onboarding/`), billing (`features/billing/useCheckout.ts`), milk, tasks and
    animals;
  - the OneSignal event list in `connect-onesignal-to-the-new-app.md`.

**Phase 2, the build:**
- **New:** `app/web/src/analytics/mixpanel.ts`, next to `clarity.ts`.
- Sign-in and sign-out: `app/web/src/features/auth/AuthProvider.tsx`.
- The call sites the plan lists.
- `app/web/src/vite-env.d.ts`: `VITE_MIXPANEL_TOKEN`.
- `app/firebase.json` CSP: `connect-src https://api-js.mixpanel.com`.
- `docs/hosting.md`: the founder's steps.

## Approach

### Phase 1: the tracking plan. The worker stops here for the founder's review.

The document has five parts, in plain language for a non-technical founder:

1. **What the old app tracks today.** Every event with traffic in the last 90 days or used by a saved report, with:
   - volume;
   - which funnel uses it;
   - what the farmer was doing.

   Start from the spike's tables and confirm against Mixpanel.
2. **Old → new map.** For each old event: the new screen or action, and keep the same name, rename, or drop, with
   the reason.
3. **The new app's tracking plan.** One row per event:
   - the exact name;
   - when it fires, meaning the user action and the screen;
   - its properties;
   - who it is attributed to;
   - why it matters, meaning the decision it informs.

   Include:
   - the spike's "Keep" set, with old names wherever a saved report depends on them (exact spelling, including
     the double space in `Welcome >  Herd size`);
   - the two new events, `Membership purchased` and `Milk log saved`;
   - anything the new app has that the old one didn't: the demo ranch, onboarding's new steps and web checkout.

   **Global properties:**
   - `platform: web`;
   - `is_demo`;
   - the app version if cheap.

   **Identity:**
   - `identify` with the **Firebase uid** on every sign-in;
   - `reset` on sign-out;
   - never email, name or phone.

   **Align names with OneSignal's events** (`account_created`, `first_cow_registered`, `membership_started` …) where
   they describe the same moment, or say why not. One vocabulary is easier for the founder.
4. **The funnels in Mixpanel**, described step by step as the founder would build them:
   - **Web onboarding:** slides start → sign-up start → account created → herd size → captured → insight 1 →
     first-cow form → first cow saved, or skipped into the demo ranch → paywall → purchased.
   - **Paywall → purchase**, by plan and currency.
   - **Activation:** first milk log within 7 days.
   - **Retention:** weekly milk logs.

   For each funnel:
   - its steps;
   - its conversion window;
   - its breakdowns, such as platform and `is_demo`;
   - how to compare it with the old app's funnel. They can't share a first step, because "First App Open" is
     mobile-only.

   Include a sketch or table of what the founder will see.
5. **Setup:**
   - a separate staging Mixpanel project, so test traffic stays out;
   - the identity-merge setting to check in project settings;
   - the cost: the free plan covers 1M events a month across projects, per the spike.

**Rules:**
- Read-only in Mixpanel during phase 1.
- No personal data in the document.

**Done with phase 1:** commit the document, open the PR as a **draft**, and tell the planner. The founder reviews and
approves the plan, or changes it, before phase 2.

### Phase 2: the build, after the founder approves the plan

- Use the spike's library choice: `mixpanel-browser` core loader, about 47 KB gzipped. Load it after first render,
  with autocapture and automatic page views off.
- **Respect the "don't record me" switch from #137.** When it's off, Mixpanel isn't loaded and sends nothing. Use the
  same mechanism as `clarity.ts`.
- **Off until configured:** with no `VITE_MIXPANEL_TOKEN` (local), nothing is sent.
  - Staging gets the staging project's token, and production the production token. Both go in `web-build-env`, and
    the founder adds them.
  - **Production stays off until the privacy pages are public**
    (`publish-the-privacy-and-terms-pages-and-the-sign-up-notice`): the founder's rule for Clarity applies here too.
- Offline or blocked: the app behaves exactly as today. The offline queue isn't touched.

**Out of scope:**
- server-side events, which are OneSignal's card;
- Meta;
- changing the old app.

### Findings from phase 1 (2026-12-31)

The plan is `docs/analytics/tracking-plan.md`. Where it and the spike differ, the plan wins.

**Decided by the founder (2026-12-31):** the plan is approved. Count visitors before they sign in, send the herd size as a
range, and keep the approximate city. All three are in the privacy drafts in Drive (the range as a suggestion).

**This changes "same mechanism as `clarity.ts`" above.** `UsageRecordingSync` passes no answer on a new device until
someone signs in. For Mixpanel, an unknown answer while signed out allows anonymous events; a stored "off", or the
account's, still means nothing loads.

**Traps for phase 2** (`mixpanel-browser` 2.88.0, read in its source):
- **Addresses leak by default.** Every event carries `$current_url` and `$referrer`, and `$initial_referrer` is kept.
  `/invitacion/:token` is a secret and the Vacas search is in the query. Block them, and test it. Also set
  `skip_first_touch_marketing`: it writes the first referrer to the profile through another endpoint.
- `reset()` clears the shared properties: set `platform`, `is_demo` and `app_version` again.
- **`buy()` answers `paid` to someone who already had Pro**, without opening the checkout. `Membership purchased` needs a
  checkout that opened. A payment in doubt can also turn out paid later, in `useCheckout`'s `openShop`, and
  `attempt.ts` doesn't keep its plan.
- `AuthProvider`'s `sync` also runs when the app reopens and on "retry". `Login` and the sign-up events belong to a
  sign-in the person asked for, and only that call knows the method.
- `is_demo` must be `false`, not missing, before there is a ranch: a filter on false drops events without it.
- `Milk log saved` has five call sites of `useQueuedWrite`. Count it when the form lets go (sent or queued), not again
  when the queue sends it.
- `Create cow onboarding > skipped` with the demo is sent before `useOpenDemo` switches ranch, or it carries
  `is_demo: true` and the reports hide it.
- React's StrictMode runs effects twice in development: screen events need a guard.
- `Create cow onboarding > start` is sent as the page opens, on the SINIIGA question, because "Omitir por ahora" is
  already there. The spike had it on the form.

### Phase 2 as built (2026-12-31)

- `analytics/events.ts` types every event. `analytics/mixpanel.ts` keeps events in memory until the person's answer is
  known, then loads the library. With no token the library isn't even in the build.
- Shared details go on each event, not in Mixpanel's memory, so `reset()` can't lose them.
- A sale in doubt is kept on the device (`attempt.ts`) and counted once if it turns out paid.
- `e2e/mixpanel.spec.ts` runs Mixpanel's own library against a stand-in. It needs a token on the stack, so it isn't in CI.

**Assumed:**
- Events made without signal go out later, with the time they happened. Two cases are lost: an app opened and closed
  without signal (the person's answer was never confirmed, so nothing is kept on the device), and a signal so weak that
  requests fail while the browser says it is online (the library drops that batch).
- A new account whose first answer from the server was lost counts as `Login`, not as a sign-up.
- `Demo tour finished`, and a purchase made with the demo ranch open, carry `is_demo: true`.
- A browser that asks not to be tracked (Do Not Track) sends nothing: it is the library's default.

## Effort

M. Phase 1 is a careful document with a founder review. Phase 2 is a small loader plus about 25 call sites and
tests.

## Acceptance

- [x] `docs/analytics/tracking-plan.md` has the five parts above, with no personal data.
- [x] (human) The founder approves the tracking plan before the build starts.
- [x] Each event in the approved plan fires once at the moment it names, with its properties, shown by unit tests and one real-browser run against a stubbed endpoint.
- [x] `identify` uses the Firebase uid on every sign-in, and `reset` runs on sign-out; no email, name or phone is ever sent.
- [x] With the switch off, or no token set, there are zero requests to Mixpanel.
- [x] Offline or with Mixpanel blocked, the app works as before.
- [ ] CI green.
- [ ] (human) On staging, the founder sees their own test events in the staging Mixpanel project, and the web onboarding funnel shows their steps.

## Verify

- `grep -rni mixpanel app/web/src`: has anything been added since?
- `grep -n "consent\|recording" app/web/src/analytics/clarity.ts`: how does the switch from #137 gate loading now?
- `hc roadmap list --filter connect-onesignal`: have OneSignal's event names changed?
