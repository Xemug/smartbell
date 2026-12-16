---
id: staging-never-emails-real-customers-email-allowlist
title: Staging never emails real customers: email allowlist
summary: "Add an EMAIL_ALLOWLIST env (domains/addresses) honored by deliver(); set it on staging so the digest and any notification only reach test addresses, then resume the staging smartbell-digest scheduler (paused 2026-12-16 before the legacy import)."
---

# Staging never emails real customers: email allowlist

## Problem

Staging runs on a copy of production data: the legacy Firestore import puts real ranchers and
their confirmed email addresses into the staging database. The staging `smartbell-digest` job
emails every opted-in member through Resend, so a staging run would send real customers a digest
built from test data. The staging digest schedule was paused on 2026-12-16 before the legacy
import for this reason, and it can't be resumed until staging can only email test addresses.

## Why

The digest (docs/roadmap/email-digest.md) is live code, and staging is where it gets checked
before production. Staging has to be able to send real email without risk, so the digest can be
tested there on real-shaped data. One stray email from staging to a rancher costs their trust.

## What it touches

- `app/api/smartbell/settings.py`: new `EMAIL_ALLOWLIST` setting, comma-separated, read like
  `ADMIN_EMAILS`. A bad entry is refused at startup.
- `app/api/smartbell/notifications/allowlist.py` (new): `EmailAllowlist` (parse and match) and
  `Allowlisted`, an email channel wrapper.
- `app/api/smartbell/notifications/channels/email.py`: `email_channel(settings)`, the one
  factory for email channels, wraps the provider channel in `Allowlisted` when the list is set.
- `app/api/smartbell/notifications/service.py`: `deliver()` skips a blocked address before it
  claims a `Notification` row. Nothing is written and nothing is sent, and it returns None.
- `app/api/smartbell/notifications/digest.py`: just a comment. A blocked person counts as
  `skipped` in `DigestRun`.
- `scripts/deploy.sh`: staging's `smartbell-digest` job reads `EMAIL_ALLOWLIST` from the
  `email-allowlist` secret. Without that secret, staging deploys no digest job and pauses the
  `smartbell-digest` schedule if it is enabled. Production is unchanged.
- Docs: `docs/hosting.md`, `docs/roadmap/email-digest.md`, `app/api/.env.example`.

## Approach

- Entries are addresses (`ana@gmail.com`) or domains (`smartbell.farm` or `@smartbell.farm`),
  matched case-insensitively. A domain matches exactly, so its subdomains are not included.
  When the list is empty or unset, anyone can be emailed. That is production's behaviour today.
- The list is attached to the channel, not passed to each caller. Every email channel the app
  builds comes from `email_channel(settings)`, so any notification sent through `deliver()` now
  or later follows the list without its caller having to remember it. `Allowlisted.send` also
  refuses a blocked address, for code that sends without going through `deliver()`.
- A blocked address leaves no `Notification` row, because no email was attempted. If the
  address is added later, it still gets that day's digest.
- Assumption (not confirmed with anyone): the staging list's value lives in a Secret Manager
  secret, `email-allowlist`, as `admin-emails` does, rather than in the repo. It is a list of
  people's addresses, and it changes without a code change.
- Fail closed, three places a review found it failing open:
  - `EMAIL_ALLOWLIST` set but empty (`""`, `" , "`) is refused at startup instead of meaning
    "anyone". On staging, deploy.sh holds the digest when the secret is blank.
  - `allows()` only accepts a single plain address. An unchecked legacy email like
    `"cliente@gmail.com, luis@smartbell.farm"` is blocked, not sent to both.
  - deploy.sh pauses staging's schedule whether or not `resend-api-key` can be read, and stops
    the deploy if it can't read the schedule's state.
- A deploy resumes the schedule only if the deploy paused it. When a held deploy pauses the
  schedule, it sets the schedule's description to a marker. The first deploy after the secret is
  added resumes a schedule carrying that marker. A pause a person made, including the one from
  2026-12-16, is never resumed by a deploy. The deploy prints the `resume` command for it instead.
- Out of scope: production gets no list, and nothing changes for in-app notifications.

## Effort

S. It adds one setting, a small wrapper, one check in `deliver()`, a deploy-script branch and
some tests.

## Acceptance

- [x] With `EMAIL_ALLOWLIST` set, the digest only reaches listed addresses or domains. Other
  people get no email and no `Notification` row (`tests/test_notifications.py`).
- [x] With `EMAIL_ALLOWLIST` unset, email behaves as before (the existing suite passes unchanged).
- [x] A bad entry (`ana@`, `a@b@c.com`) or an empty list stops the app at startup.
- [x] An address string naming several people is never allowed.
- [x] A staging deploy without a usable `email-allowlist` secret (missing or blank) deploys no digest job and pauses its
  schedule. With the secret, the job gets `EMAIL_ALLOWLIST`. Production deploys as before.
- [ ] CI green.
- [ ] Create the staging secret with the test addresses, comma-separated, and let the API service
  account read it. Example: `printf %s "smartbell.farm,you@gmail.com" | gcloud secrets create
  email-allowlist --data-file=- --project=smartbell-2026-staging`, then `gcloud secrets
  add-iam-policy-binding email-allowlist --project=smartbell-2026-staging
  --member=serviceAccount:smartbell-api@smartbell-2026-staging.iam.gserviceaccount.com
  --role=roles/secretmanager.secretAccessor`. (human)
- [ ] After the next staging deploy, `gcloud run jobs describe smartbell-digest
  --project=smartbell-2026-staging --region=us-central1` lists `EMAIL_ALLOWLIST`. The
  2026-12-16 pause was made by hand, so resume it by hand with `gcloud scheduler jobs resume smartbell-digest --project=smartbell-2026-staging
  --location=us-central1`. (human)
- [ ] The next morning, the staging `smartbell-digest` log shows `DigestRun(...)`. Only test
  addresses received a digest; check the Resend dashboard's sent list. (human)

## Verify

- `grep -n "email_allowlist\|Allowlisted" app/api/smartbell/notifications/service.py
  app/api/smartbell/notifications/channels/email.py` still shows the check in `deliver()` and the
  wrapping in `email_channel`.
- `grep -n "email-allowlist" scripts/deploy.sh` still shows staging's digest depending on it.
- Anything new that sends email must build its channel with `email_channel(settings)`. A channel
  built any other way skips the list.
