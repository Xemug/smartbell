---
id: web-push-pwa
title: Web push notifications and installable PWA
summary: Web push for the browser PWA (native push ships in mobile-store-release).
verifiedAt: 2026-12-29
---

# Web push notifications and installable PWA

## Problem

Alerts reach people only in the app and in the 06:00 email digest. In the barn nobody reads email, so a
cow in heat or about to calve is noticed only if someone opens Smartbell. Push is the fastest nudge on
a phone, and the designs already have push templates (alerts-dashboard-reports.md 1.6).

## Why

Timely alerts without a native app. The store release (`mobile-store-release`) is a long way off. The
daily milk-log reminder card is built on this one. The pieces already exist:
- `NotificationChannel.WEB_PUSH` is in `app/api/smartbell/enums.py`.
- The `Channel` protocol (`notifications/channels/__init__.py`) says "push … come later behind the same
  interface".
- `notifications/service.deliver` logs every send as a `Notification` row with a dedupe key.
- The PWA is already built with `vite-plugin-pwa` (`app/web/vite.config.ts`, `registerType: 'autoUpdate'`).

## What it touches

- **API, new:**
  - `app/api/smartbell/notifications/channels/webpush.py` (`pywebpush`, VAPID), `notifications/push.py`
    (the daily push), `notifications/subscriptions.py`, `notifications/vapid.py` (makes a key pair) and
    `notifications/templates/daily_push.py`;
  - a `push_subscriptions` table (user_id, endpoint unique, p256dh, auth, user_agent, created_at,
    last_ok_at), migration `0021_push_subscriptions.py`;
  - `app/api/smartbell/routes/push.py`: `POST`/`DELETE /api/push/subscriptions`, and
    `GET /api/push/key`, which serves the public key.
- **API, changed:**
  - `notifications/preferences.py`: WEB_PUSH becomes a choosable channel;
  - `notifications/digest.py` and `jobs/digest.py`: the same 06:00 run also sends one push per
    person.
- **Web:**
  - `app/web/public/push-sw.js`, the `push` and `notificationclick` handlers, added to the generated
    service worker with `importScripts` in `app/web/vite.config.ts`;
  - `app/web/src/push/` (subscribe, permission, install offer, iOS guidance, the cards on Tareas);
  - a new **Notificaciones** tab in Configuración (`/config/notificaciones`): there was no
    notification-preferences screen before this card;
  - the es-MX and en locale files.
- **Config:** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`, from Secret Manager like the
  existing email secrets (`scripts/deploy.sh`; founder steps in `docs/hosting.md`). The API gets only
  the public key.

## Approach

1. **One push per person per day, beside the digest.** It is sent at 06:00 ranch time, from the same run
   and the same open-task list as the email. It uses the 1.6 templates:
   - singular or plural ("Tienes 1 vaca en celo" / "Tienes 3 tareas pendientes");
   - one ranch or several.

   Tapping it opens Tareas (`/tareas?rancho=<id>`) for that ranch. The dedupe key is per person and day, so no one gets a
   repeat. Nobody gets an empty push.
2. **Opt-in, never assumed.** The browser's permission prompt shows only after the user taps "Activar
   notificaciones", in preferences or in a one-time card on Tareas. The card is dismissed for good after
   one answer. WEB_PUSH is added to the person's ranches when they subscribe.
3. **Subscriptions belong to a user and a device.** One user can have several devices. A 404 or 410
   from the push service deletes that subscription. Signing out deletes this device's subscription, so
   the next person on a shared phone doesn't get the previous person's alerts.
4. **Install.** On Chrome and Android, use `beforeinstallprompt` and offer "Instalar Smartbell" once.
   On iOS, push works only in an installed PWA (16.4+), so show the Add to Home Screen steps instead of
   the activate button until the app runs standalone.
5. **Copy and frames:** M 2361-177314 and W 1068-139, with copy in es-MX.

**Assumed (planner, 2026-12-28):**
- Push goes out daily at 06:00 with the digest, not in real time per alert. Alerts are computed daily
  anyway, and one push a day doesn't nag.
- The VAPID keys are generated once and stored in Secret Manager. Secret Manager is within the free
  tier, and web push itself is free.

**Assumed (planner, 2026-12-29):** activating turns WEB_PUSH on in every ranch the person belongs to,
and each can be switched off.

**Assumed (while building):**
- "Every ranch" applies only if no ranch has it yet, so a second device keeps the choices already made.
  A ranch joined later starts without push.
- With several ranches, the push opens the one with the most pending. If all of its tasks are past due,
  it opens on Vencidas.
- The title names what it counts when everything is of one kind ("Tienes 1 vaca en celo"), and says
  "Tienes N tareas pendientes" otherwise.
- Push doesn't need a verified email. It needs permission to see the ranch's animals, like the list.
- When the same person signs in again on a device, their push comes back without asking.
- Each environment has its own key pair, so staging's copy of production can't push to real customers.
  On staging, push can run while the email is held.
- A push that fails is tried again only if the job runs again that day; otherwise the next one is
  the next morning's.

**Seen while testing:** Google sometimes answers 410 for the first seconds after a device subscribes.
A device deleted for that reason is registered again the next time the app opens.

**Out of scope:**
- the milk-log reminder (its own card, built on this one);
- native push (`mobile-store-release`);
- SMS and WhatsApp.

**Needs the founder:**
- an OK for the migration;
- an OK to create the three VAPID secrets on staging and production. The worker writes the steps.

## Effort

M. A new channel, a table and migration, the service worker change, and a permission and install flow
on web.

## Acceptance

- [x] On Chrome desktop, after "Activar notificaciones", the 06:00 run sends one push with
      the day's count, and tapping it opens Tareas for that ranch. Test with a fake channel; check the
      real push by hand.
- [x] Nobody gets an empty push or a second push the same day (test).
- [x] An expired subscription (410) is deleted (test), and sign-out deletes this device's subscription.
- [x] The install offer shows once. On iOS outside an installed app, the guidance shows instead of the
      activate button.
- [x] Turning WEB_PUSH off in preferences stops the push (test).
- [ ] Tested on a real Android phone and on an iPhone with the app installed. (human)
- [x] CI is green.
- [ ] The migration is approved by the founder before merge. (human)
- [ ] The VAPID secrets exist on staging and production (`docs/hosting.md`). (human)

## Verify

- `grep -n WEB_PUSH app/api/smartbell/enums.py app/api/smartbell/notifications/preferences.py`
- `grep -n "importScripts" app/web/vite.config.ts`: is `push-sw.js` still in the service worker?
- `ls app/api/migrations/versions | tail -2`: what is the current head?
