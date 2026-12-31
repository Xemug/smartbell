---
id: carry-mixpanel-events-and-onesignal-messages-over-to-the-new
title: Carry Mixpanel events and OneSignal messages over to the new app
summary: A written list of which Mixpanel events and OneSignal messages the live app sends, and what the new app must send so funnels and messages keep working
verifiedAt: 2026-12-30
---

# Carry Mixpanel events and OneSignal messages over to the new app

**Finding:** `docs/spikes/mixpanel-onesignal-carry-over.md` (2026-12-30).

## Problem

The live FlutterFlow app sends Mixpanel events and uses OneSignal. The new app sends neither: a search of `app/`
for `mixpanel|onesignal` finds nothing.

As farmers move to the new app, starting with the web app and later the Capacitor store build
(`mobile-store-release`):
- The Mixpanel funnels go quiet. These include onboarding, paywall, task creation and sign-up/login.
- Any OneSignal journey or message stops reaching new farmers. Those who move from the old app have the opposite
  problem: the journeys only see the old app, so they are treated as inactive. No journey uses the `user_welcome` tag.

Nobody has listed what would be lost (`docs/spikes/flutterflow-audit.md` §9, question 9, answered by the finding).

Making the GitHub repository private (`make-the-repository-private-without-losing-the-production-ap`) does **not**
affect Mixpanel or OneSignal. They are configured in their own dashboards and in the FlutterFlow app, not in this
repository's pipeline.

## Why

The founder uses Mixpanel to make decisions. `onboarding-hub.md` sized the onboarding questions from Mixpanel data
(146 of 175 farmers answered them), and the paywall funnel sizes pricing. Losing the history or the event names
mid-migration breaks the before/after comparison.

The identity link is only partly safe (corrected 2026-12-30). The Firebase uid is the Mixpanel `distinct_id` and the
OneSignal `external_id`, and the new app keeps the same uid (`auth.md`). But the live app calls `identify` at sign-up
and never at log-in, and never ties a phone's push subscription to the uid. See the finding, "Identity".

## What it touches

This is a spike. It changes no app code.

- **Read:** the Mixpanel project, through the Mixpanel connector, read-only:
  - event names and volumes for the last 90 days;
  - saved reports and dashboards, and which events they use.
- **Read:** the OneSignal app, through the OneSignal connector, read-only:
  - live journeys, templates, segments and tags;
  - push and email subscriptions, and recent sends.
- **Read:** `docs/spikes/flutterflow-audit.md` §5 (about 165 Mixpanel call sites, the OneSignal `addUser`/`deleteUser`
  callables).
- **Read:** the new app's own channels, which already overlap with OneSignal:
  - web push (`app/api/smartbell/notifications/channels/webpush.py`, VAPID, `web-push-pwa.md`);
  - email through Resend (`app/api/smartbell/notifications/channels/email.py`, `settings.py` `email_provider`).
- **New:** `docs/spikes/mixpanel-onesignal-carry-over.md`, the finding.

## Approach

1. **Mixpanel map.** A table:
   - each live-app event that has had traffic in 90 days;
   - the screen or action in the new app it corresponds to;
   - whether any saved report or funnel uses it;
   - a recommendation: keep the same name, rename with a note, or drop.

   Propose the minimal set of events for the new web app: same names where a report depends on them, same
   `distinct_id` = Firebase uid, `identify` on sign-in, `reset` on sign-out. Recommend the client library and
   whether staging gets its own Mixpanel project, so test traffic stays out of the real numbers.
2. **OneSignal inventory.** A table:
   - each live journey, automated message and scheduled send;
   - its trigger or tag, and its channel (push, email, in-app);
   - recent volume;
   - whether the new app already covers it (daily digest email, 06:00 web push) or would lose it.

   Recommend one of:
   - (a) keep OneSignal for marketing and journeys and have the API create or tag users;
   - (b) retire it in favour of our own push and email;
   - (c) keep it only until the store build ships.

   Name the cost of each.
3. **Follow-up cards.** Write each follow-up as a card proposal: title, one-line summary, type and size. The
   planner creates the cards and the founder chooses.
4. **Secrets:** if the inventory shows the hard-coded OneSignal REST keys from the FlutterFlow export were shared,
   say so. Rotating them is the founder's call (`legacy-firebase-lockdown.md`).

**Rules:**
- Read-only in both dashboards. Change no journey, segment, user or event.
- Never print emails, phones or keys; counts and names only.

## Effort

S. Two read-only inventories and a written finding. The connectors already exist.

## Acceptance

- [x] `docs/spikes/mixpanel-onesignal-carry-over.md` holds the Mixpanel map (event, 90-day volume, used by which report, new-app equivalent, keep/rename/drop).
- [x] It holds the OneSignal inventory (journey/message, trigger, channel, volume, covered by the new app or lost).
- [x] It ends with a recommendation for each system and a list of proposed follow-up cards with size.
- [x] Nothing was changed in Mixpanel or OneSignal, and no personal data appears in the doc.
- [ ] (human) The founder reads the recommendation and picks the OneSignal option.

## Verify

- `grep -rniE "mixpanel|onesignal" app/`: still nothing? If the new app has since added either, start from that code.
- `hc roadmap list --filter mobile-store-release`: if the store build has shipped, the loss is already live.
