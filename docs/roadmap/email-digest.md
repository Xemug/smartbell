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
  FAILED). Migration 0014 adds `dedupe_key`, unique per user and channel: a digest is sent at
  most once per person and day, even if the job runs twice; a FAILED one is retried next run.
- `notifications/digest.py`: after every ranch has run, each member with EMAIL on gets one email
  across their ranches: the open automatic tasks due today or earlier, plus running milk
  withdrawals. Nobody gets an empty email. Links: `/vacas/<id>?rancho=<ranch id>`; the web app
  now opens the ranch a `?rancho=` link names (`ActiveRanchProvider`).
- `GET/PUT /api/ranch/notification-preferences`: the caller's own channels in the active ranch
  (IN_APP, EMAIL for now; at least one). The screen stays with the /config/mensajes card.
- Dev: `docker compose up -d mailpit`, then run with `EMAIL_PROVIDER=smtp SMTP_HOST=localhost
  SMTP_PORT=1025 SMTP_STARTTLS=false`; mail shows at http://localhost:8025.

### Open decisions (defaults in place, founder to confirm)

- **Provider:** Resend vs SMTP. Both are built; neither is configured.
- **Sender address and domain:** `EMAIL_FROM` (placeholder `alertas@smartbell.localhost`); the
  domain needs SPF/DKIM before real sending.
- **Send time:** right after the 05:00 ranch-time daily job.
- **Who receives it:** every member, on by default (a missing preference row means IN_APP +
  EMAIL, `notifications/preferences.DEFAULT_CHANNELS`); anyone can turn it off. Planner's
  recommendation, pending.

## Effort

M.

## Acceptance

- [ ] The daily job sends one digest per opted-in user listing each ranch's pending alerts (Mailpit test).
- [ ] Users without EMAIL get none.
- [ ] Digest matches W 816-1866 email frame (human).
- [ ] Tests for the new code pass in CI.
- [ ] The digest preview (`DIGEST_PREVIEW_DIR=<dir> pytest tests/test_notifications.py -k
      preview`) is compared with W 816-1866 (human).
