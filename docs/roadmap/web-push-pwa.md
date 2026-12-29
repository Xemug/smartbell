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
  - `app/api/smartbell/notifications/channels/webpush.py` (`pywebpush`, VAPID);
  - a `push_subscriptions` table (user_id, endpoint unique, p256dh, auth, user_agent, created_at,
    last_ok_at), with its migration after the current head in `app/api/migrations/versions/`;
  - `POST`/`DELETE /api/push/subscriptions`;
  - a `GET /api/push/key` that serves the public key.
- **API, changed:**
  - `notifications/preferences.py`: WEB_PUSH becomes a choosable channel;
  - `notifications/digest.py` and `jobs/digest.py`: the same 06:00 run also sends one push per
    person.
- **Web:**
  - `app/web/vite.config.ts`: switch to `injectManifest`, or add `importScripts`, for the `push` and
    `notificationclick` handlers;
  - a new `app/web/src/push/` (subscribe, permission, install prompt, iOS guidance);
  - the notification-preferences screen;
  - the es-MX and en locale files.
- **Config:** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`, from Secret Manager like the
  existing email secrets.

## Approach

1. **One push per person per day, beside the digest.** It is sent at 06:00 ranch time, from the same run
   and the same open-task list as the email. It uses the 1.6 templates:
   - singular or plural ("Tienes 1 vaca en celo" / "Tienes 3 tareas hoy");
   - one ranch or several.

   Tapping it opens Tareas (`/`) for that ranch. The dedupe key is per person and day, so no one gets a
   repeat. Nobody gets an empty push.
2. **Opt-in, never assumed.** The browser's permission prompt shows only after the user taps "Activar
   notificaciones", in preferences or in a one-time card on Tareas. The card is dismissed for good after
   one answer. WEB_PUSH is added to a ranch's channels when the user subscribes.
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

- [ ] On Chrome desktop and Android, after "Activar notificaciones", the 06:00 run sends one push with
      the day's count, and tapping it opens Tareas for that ranch. Test with a fake channel; check the
      real push by hand.
- [ ] Nobody gets an empty push or a second push the same day (test).
- [ ] An expired subscription (410) is deleted (test), and sign-out deletes this device's subscription.
- [ ] The install offer shows once. On iOS outside an installed app, the guidance shows instead of the
      activate button.
- [ ] Turning WEB_PUSH off in preferences stops the push (test).
- [ ] Tested on a real Android phone and on an iPhone with the app installed. (human)
- [ ] CI is green, and the migration is approved by the founder before merge.

## Verify

- `grep -n WEB_PUSH app/api/smartbell/enums.py app/api/smartbell/notifications/preferences.py`
- `grep -n "registerType\|workbox" app/web/vite.config.ts`: is the service worker still generated?
- `ls app/api/migrations/versions | tail -2`: what is the current head?
