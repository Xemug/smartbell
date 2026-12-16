---
id: email-digest
title: Notification service and daily email digest
summary: Notification abstraction (templates, channels, preferences) with in-app and email channels, and the daily multi-ranch alert digest email.
---

# Notification service and daily email digest

## Problem

Farmers don't open the app every morning; the design's main off-app channel is the daily digest.

## Why

Delivers alert value outside the app; base for push/SMS.

**Depends on:** `alert-engine`.

## What it touches

`app/api/smartbell/notifications/{service,channels/email,templates}/*`, provider via SMTP/Resend env config, MJML or plain HTML templates.

**Figma:** [W 816-1866](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=816-1866), [W 1045-32](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=1045-32)
**Inventory:** alerts-dashboard-reports.md 1.6, §3.3 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Per alerts-dashboard-reports.md 1.6 and §3.3. Digest per user across their ranches: sick, in heat, to confirm pregnancy, about to calve, with deep links. Respect NotificationPreference. Template vars per §3.3. Log Notification rows. Dev: mail to a local catcher (Mailpit in docker-compose). V4: the digest lists the day's open automatic tasks (they mirror the alerts).

## As built (groomed 2026-12-09)

Audit: `Notification` and `NotificationPreference` already existed (0002), the daily job is
`smartbell/jobs/daily.py`, and V4 automatic tasks mirror the alerts (`services/alert_sync`). The
code lives in `app/api/smartbell/notifications/` (not `app/api/smartbell/notifications/{...}/*`
under `api/`, which does not exist).

- `notifications/channels`: one `Channel` interface. In-app (the row is the message), console,
  file (`.eml` + `.html`), SMTP and Resend. `EMAIL_PROVIDER` picks one; unset means email is off
  and the job logs that it skipped the digest. No provider account, key or DNS was created.
- `notifications/templates/daily_digest.py`: plain inline-styled HTML + text, Spanish copy from
  1.6. Sections: sick or in withdrawal, in heat, pregnancy to confirm, about to calve, other
  automatic tasks; 15 rows each, then "y N más". Animals are named by kind ("vaquilla 0150").
- `notifications/service.py`: logs every send as a `Notification` row (PENDING, then SENT or
  FAILED). Migration 0015 adds `dedupe_key`, unique per user and channel: a digest is sent at
  most once per person and day, even if the job runs twice; a FAILED one is retried next run.
- `notifications/digest.py`: each member with EMAIL on gets one email
  across their ranches: the open automatic tasks due today or earlier, plus running milk
  withdrawals. Nobody gets an empty email. Links: `/vacas/<id>?rancho=<ranch id>`; the web app
  now opens the ranch a `?rancho=` link names (`ActiveRanchProvider`).
- `GET/PUT /api/ranch/notification-preferences`: the caller's own channels in the active ranch
  (IN_APP, EMAIL for now; at least one). The screen stays with the /config/mensajes card.
- Dev: `docker compose up -d mailpit`, then run with `EMAIL_PROVIDER=smtp SMTP_HOST=localhost
  SMTP_PORT=1025 SMTP_STARTTLS=false`; mail shows at http://localhost:8025.
- Email goes only to addresses Firebase
  has confirmed (`users.email_verified_at`, set at sign-in; an imported user gets it at their
  first confirmed sign-in) and only for ranches where the member may see animals (ANIMALS_VIEW).
- `jobs/digest.py`: the digest runs on its own at **06:00 ranch time**, an hour after the daily
  job (in-process scheduler, and the `smartbell-digest` Cloud Run job + Cloud Scheduler in
  `scripts/deploy.sh`). It always sends for the real today; there is no `--today`.
- Resend calls are paced to 2 a second and retried on 429/5xx/network errors with backoff.
  SMTP verifies the server's certificate.
- **Send-volume guard** (`notifications/quota.py`): emails counted per UTC day and month from our
  `Notification` rows. Limits are `EMAIL_DAILY_LIMIT` / `EMAIL_MONTHLY_LIMIT` (default Resend free:
  100 / 3000). Every run logs `email usage: N/100 today, M/3000 this month (UTC)`, which is the
  line to watch in the `smartbell-digest` job's logs to know when to change tiers. A WARNING at
  80% of either limit; at the cap the rest of that day is skipped (not queued), with an ERROR
  saying how many digests were not sent.

### Decisions (founder, 2026-12-09)

- **Provider:** Resend, free tier to start. SMTP stays available (dev uses Mailpit through it).
- **Sender:** `Smartbell <alertas@smartbell.farm>` (`EMAIL_FROM` default). The web app itself is
  on smartbell.app, so links go there (`APP_BASE_URL`, required in prod when email is on).
- **Send time:** 06:00 ranch local time. Single-timezone assumption: ranches store no zone yet,
  and every one is treated as `America/Mexico_City` (`services.animals.RANCH_TIMEZONE`, as the
  05:00 alert job does). The scheduler fires once at 06:00 Mexico City and the digest covers
  every ranch's "today" in that zone. A ranch in another zone (Baja California, Quintana Roo,
  Sonora) would get it at its own 05:00 or 07:00; per-ranch zones need a `ranches.timezone`
  column and an hourly run, not built.
- **Recipients:** every member, ON by default (a missing preference row means IN_APP + EMAIL,
  `notifications/preferences.DEFAULT_CHANNELS`), with the off switch.

### Going live (founder steps; nothing here was created by the build)

1. Create the Resend account (free tier).
2. In Resend, add the domain `smartbell.farm` and add the DNS records it shows (SPF, DKIM and,
   if asked, the return-path MX) at the domain's registrar; wait until Resend shows it verified.
3. Create a Resend API key with "sending access" only, for smartbell.farm.
4. Store it as a secret in each Google Cloud project that should send (staging first):
   `printf %s "<key>" | gcloud secrets create resend-api-key --data-file=- --project=<project>`
   and let the API service account read it (`gcloud secrets add-iam-policy-binding resend-api-key
   --member=serviceAccount:<api service account> --role=roles/secretmanager.secretAccessor`).
5. Redeploy (`scripts/deploy.sh <env>`, or merge to main). Only then does the deploy create
   the `smartbell-digest` Cloud Run job (with `EMAIL_PROVIDER=resend`) and its 06:00 Cloud
   Scheduler entry. Without the secret a deploy prints `digest: skipped (no resend-api-key)`
   and creates nothing new.
   On staging the digest also needs the `email-allowlist` secret, so it only reaches test
   addresses (docs/roadmap/staging-never-emails-real-customers-email-allowlist.md).
6. Check the next morning's `smartbell-digest` logs for `DigestRun(sent=…)` and the usage line.
   On a paid tier, raise `EMAIL_DAILY_LIMIT` / `EMAIL_MONTHLY_LIMIT` to match.

## Effort

M.

## Acceptance

- [ ] The daily job sends one digest per opted-in user listing each ranch's pending alerts (Mailpit test).
- [ ] Users without EMAIL get none.
- [ ] Digest matches W 816-1866 email frame (human).
- [ ] Tests for the new code pass in CI.
- [ ] The digest preview (`DIGEST_PREVIEW_DIR=<dir> pytest tests/test_notifications.py -k
      preview`) is compared with W 816-1866 (human).
