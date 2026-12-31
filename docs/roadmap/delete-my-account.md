---
id: delete-my-account
title: Delete my account
summary: A farmer can delete their account from the app: owners get a warning and 20 days to download a full backup, members' records stay with a 'deactivated account' badge
verifiedAt: 2026-12-31
---

# Delete my account

## Problem

There is no way to delete an account in the app. The new legal drafts promise one
(`public-privacy-and-terms-pages-with-a-switch-that-stops-clar`), so until this ships the founder has to do it by
hand on request.

Behaviour decided by the founder on 2026-12-30, relayed by the Clarity builder:
- **The owner deletes:** other members lose access to the ranch and its data. A clear warning comes first. The
  owner has **20 days** to download a full backup of the ranch in **CSV, XLS and PDF**.
- **A member deletes:** their records stay in the ranch, and that user shows a **"cuenta desactivada"** badge.

## Why

It's a legal promise and an app-store requirement. Apple requires in-app account deletion for apps with sign-up,
which matters for `mobile-store-release`.

## What it touches

**Code facts, checked 2026-12-30:**
- `ranches.owner_user_id` is `ON DELETE RESTRICT` (`app/api/smartbell/models/tenancy.py`). Ownership must move, or
  the ranch must go, before the user row can be deleted.
- The author columns are `ON DELETE SET NULL`: `app/api/smartbell/models/events.py`, `milk.py`, `work.py`,
  `transfers.py` and `support.py`. Deleting the user row would lose who made each record and leave nothing to badge.
  So a member's deletion is a **deactivation**: the row stays and its personal fields are cleared.
- Membership rows are `ON DELETE CASCADE` (`tenancy.py`).
- `DELETE /ranch` (`routes/ranches.py`, `delete_ranch`) is immediate and refuses to delete the owner's last ranch.
- Reports (`routes/reports.py`) make only the Básico report as PDF/XLSX, not a full backup.

**Other systems with the same person:**
- Firebase Auth: the sign-in account.
- RevenueCat: the subscription. Store subscriptions can't be cancelled by us, so show where to cancel.
- OneSignal and Mixpanel: their users are keyed by the Firebase uid. Delete or forget them through their APIs once
  `connect-onesignal-to-the-new-app` and `mixpanel-events-in-the-web-app` exist.
- Web push subscriptions (`push_subscriptions`).

**New:** a migration for the deactivation and deletion fields. **Needs the founder's explicit OK.** An account
area screen, API routes, a scheduled job that finishes deletions after 20 days, and a full-backup export.

## Approach

- **Member:**
  - Deactivate at once: sign them out everywhere and remove their Firebase sign-in.
  - Clear email and phone; keep the name (decided, see question 3).
  - Remove their memberships and keep their records.
  - The UI shows "cuenta desactivada" wherever the author is shown.
- **Owner:**
  - Request deletion, see the warning listing each ranch and its members, and confirm.
  - A 20-day window starts. During it the owner can download the full backup: every animal, event, milk log and
    task, as CSV, XLS and PDF.
  - After 20 days a job deletes the ranches and their data, then deactivates the owner as above.
- **Open questions for the founder, to settle before building:**
  1. ~~Do members lose access on the day of the request, or after the 20 days?~~ **Decided (founder, 2026-12-30): the same day.** Only the owner keeps access, to download the backup, during the 20 days.
  2. ~~Can the owner cancel during the 20 days?~~ **Decided (founder, 2026-12-30): yes.** Cancelling gives members their access back, so on day one memberships are **suspended**, not deleted (assumed, planner, 2026-12-30). Deleting them at day 20 is part of the final job.
  3. ~~Can a deactivated member's name stay visible on their records?~~ **Decided (founder, 2026-12-30): yes.** Members consent to it in the privacy notice and terms (see `public-privacy-and-terms-pages-with-a-switch-that-stops-clar`). So clear email and phone, and keep the name with the "cuenta desactivada" badge.
- **Order:** after the privacy and terms pages, which describe this. Effort is likely to grow if the full backup
  needs the PDF of every animal; the worker sizes it first.
- **Out of scope:** deleting from the legacy Firebase app. It stays read-only without the founder's OK.

## Effort

L. A migration, a deletion state machine with a scheduled job, a full-ranch backup in three formats, cleanup in
four outside services, and UI for owners and members.

## Acceptance

- [ ] A member deletes their account: they can't sign in, their records remain with "cuenta desactivada", and their email and phone are gone from the database.
- [ ] An owner sees the warning naming each ranch and its members before confirming.
- [ ] During the 20 days the owner downloads a full backup as CSV, XLS and PDF; members lose access to the ranch the day the owner confirms.
- [ ] The owner can cancel within the 20 days, and members get their access back at once.
- [ ] After 20 days the ranch data is deleted and the owner can't sign in.
- [ ] Firebase Auth, web push subscriptions and, if built by then, OneSignal and Mixpanel records are removed or forgotten for that uid.
- [ ] CI green, with tests for both paths and the 20-day job.
- [ ] (human) The founder deletes a test member and a test owner on staging and checks the result.

## Verify

- `grep -n "ondelete" app/api/smartbell/models/*.py`: are the foreign key rules still as listed?
- `grep -n "def delete_ranch" -A30 app/api/smartbell/routes/ranches.py`: is the last-ranch refusal still there?
- `hc roadmap list --filter onesignal`: is the OneSignal link built yet?
