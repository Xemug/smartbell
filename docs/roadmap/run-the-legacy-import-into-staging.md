---
id: run-the-legacy-import-into-staging
title: Run the legacy import into staging
summary: "Founder approved 2026-12-09: real import of the legacy Firestore (smartbell-app-2025, read-only via impersonated legacy-import-reader) into STAGING, with --revenuecat. Production NOT approved. See docs/roadmap/legacy-firestore-import.md runbook. Plan the staging DB connection (ADC currently impersonates the reader; don't change IAM/ADC/cloud yourself; give the founder exact commands). RevenueCat secret key set by the founder in env or a local file outside the repo, never in chat, never printed. Dry-run against staging first and stop for the planner; real run only after confirmation; then backfill_herd_counts. Report counts with no PII. Ops task: code changes only if a bug blocks the run."
---

# Run the legacy import into staging

## Problem

The import (`legacy-firestore-import`) has only been dry-run against a local database. Nobody can
yet sign in to staging and see their old herd, so the "migrated test user sees the same animals
and milk history" check in that spec can't be done.

## Why

It is the last rehearsal before production: the same code, the same live data, the real hosted
database and RevenueCat's live Pro state. It lets the founder check real accounts on
https://staging.smartbell.app before approving the production import.

## What it touches

- **Data only, in staging:** Cloud SQL `smartbell-2026-staging:us-central1:smartbell-db`, database
  `smartbell`. Rows the import writes (users, ranches, members, potreros, animals, events, milk,
  prices, tasks, `legacy_import_map`) and then `herd_daily_counts` from the backfill.
- **Read-only:** live Firestore `smartbell-app-2025` through the `legacy-import-reader` identity.
- **RevenueCat:** one subscriber GET per imported ranch owner. RevenueCat's v1 GET creates a
  customer record for an id it doesn't know (noted in the import spec).
- **Code:** none. `app/api/smartbell/legacy_firestore/` and `smartbell/jobs/backfill_herd_counts.py`
  run as they are on `main`.
- **Not touched:** production, IAM, ADC, Secret Manager values, the deploy.

## Approach

Audit (2026-12-09): the runbook in `docs/roadmap/legacy-firestore-import.md` matches the code.
`read`, `import [--dry-run] [--revenuecat] [--remote-host]` and `jobs.backfill_herd_counts` exist
as described, and staging was deployed from `main` on 2026-12-09 (migrations to head, including
`0013_legacy_import`).

1. **Fresh export (done, 2026-12-09).** `read` with ADC (the reader) into
   `~/smartbell-legacy-export-2026-12-09` (mode 700, outside the repo; holds emails and phones).
   This network drops gRPC to Google (IPv6 has no route; IPv4 TLS handshakes fail), so `read` ran
   through a wrapper outside the repo that swaps the Firestore client to its REST transport. The
   calls are the same read-only `stream()` calls. Counts: Users 345, Ranches 267, Groups 914,
   Cows 214, Bulls 22, CowWeightHeight 157, BullWeightHeight 36, CowsDietChanges 67,
   BullDietChanges 1, Group_cow_changes 78, Ranches/productionPerDays 657, cowProductionPerDay 161,
   MilkPrices 64, Tasks 76, Cows_In_Production_change 1511 (counted, not imported); the rest 0.
2. **Connect to staging (the founder runs this).** Through the Cloud SQL Auth Proxy on
   127.0.0.1:6543, signed in with the founder's own gcloud login (`--gcloud-auth`), so ADC keeps
   impersonating the reader. The DB password and RevenueCat key go from Secret Manager straight
   into `~/.smartbell-staging.env` (mode 600) and are never printed. See "Founder's commands".
3. **Dry run** against staging: the whole import in one transaction, rolled back. Report saved
   next to the export, never in the repo. Counts go to the planner, then **stop** for
   confirmation.
4. **Real run** with `--revenuecat`, after the planner says yes.
5. **Backfill:** `python -m smartbell.jobs.backfill_herd_counts`, same connection.
6. **Report** counts and anomaly totals here, with no emails, phones or names.

Assumptions (builder, 2026-12-09):

- `ENV=dev` locally. The staging service runs with `ENV=prod`, which the import refuses without
  `--production-approved`, and staging is not production. `ENV=dev` only fills defaults for values
  left empty, and `DATABASE_URL` is set. The proxy listens on 127.0.0.1, so the import's
  remote-host guard sees a local host; what makes it staging is the proxy's instance name, which
  the commands spell out.
- The import never passes `allow_sandbox`, so only real store purchases count as Pro, the same as
  production will.
- The export is the one taken today, not the 2026-12-03 one; re-runs are idempotent by doc id, so
  production can import a newer export later.

### Founder's commands

Run these in a terminal on this Mac. Nothing here changes IAM, ADC or anything in the cloud.

```
# 1. Install the Cloud SQL Auth Proxy (Apple-silicon build) into ~/bin.
mkdir -p ~/bin
curl -fsSL -o ~/bin/cloud-sql-proxy \
  https://storage.googleapis.com/cloud-sql-connectors/cloud-sql-proxy/v2.14.1/cloud-sql-proxy.darwin.arm64
chmod +x ~/bin/cloud-sql-proxy

# 2. Write the staging settings file. The password and key go into the file, never on screen.
( umask 077
  { echo "ENV=dev"
    gcloud secrets versions access latest --secret=database-url --project=smartbell-2026-staging \
      | sed -E 's#^(postgresql\+asyncpg://[^@]+)@/smartbell\?host=.*#DATABASE_URL=\1@127.0.0.1:6543/smartbell#'
    echo   # the secret has no trailing newline
    printf 'REVENUECAT_SECRET_KEY='
    gcloud secrets versions access latest --secret=revenuecat-secret-key --project=smartbell-2026-staging
    echo
  } > ~/.smartbell-staging.env )
grep -c '^DATABASE_URL=postgresql+asyncpg://smartbell:.*@127.0.0.1:6543/smartbell$' ~/.smartbell-staging.env
#    -> should print 1

# 3. Start the proxy to STAGING with your own gcloud login, and leave this window open.
~/bin/cloud-sql-proxy --gcloud-auth --port 6543 smartbell-2026-staging:us-central1:smartbell-db
#    -> wait for "The proxy has started successfully and is ready for new connections!"
```

Then tell the agent "proxy is up". It runs the dry run and stops. When the run is over, press
Ctrl-C in the proxy window and delete `~/.smartbell-staging.env` and the export folder.

## Effort

S. Two commands and a backfill; the code exists and is tested. The time goes on the hand-offs.

## Acceptance

- [x] A dry run against staging finishes; its counts and anomaly totals are recorded here with no
      PII, and the planner confirms before the real run.
- [x] The real run with `--revenuecat` finishes, and its counts match the dry run's.
- [x] `backfill_herd_counts` finishes against staging.
- [x] Nothing was imported into production, and no IAM, ADC or secret was changed.
- [ ] A migrated test user signs in on https://staging.smartbell.app and sees the same animals
      and milk history as in the old app (human).

## Verify

- `gh run list --workflow deploy.yml --limit 3`: staging deployed from `main` (migrations at head)
  before the run.
- `cat ~/.config/gcloud/application_default_credentials.json | jq .service_account_impersonation_url`
  still names `legacy-import-reader` after the run (ADC unchanged).

## Results

### Dry run against staging, 2026-12-16

The first two attempts (2026-12-11) never finished. The old import made about 8,500 round trips
to the database, at about 200 ms each through the proxy, and staging closed the connection after
about 30 minutes. Nothing was written. #73 made the import batched and resumable (about 1,100
round trips, saved ranch by ranch), and #72 and #73 were deployed to staging (`008937b1`,
migrations at 0015) before this run.

Fresh proxy; `--dry-run`; 1 min 10 s; exit 0; all 256 ranch steps reported "dry run, nothing
saved". Staging afterwards: users 1, ranches 1, animals 8, `legacy_import_map` 0, no open
transactions. The numbers match a local run on a copy.

| Collection | Read | Created | Already imported | Skipped |
|---|---:|---:|---:|---:|
| Users | 345 | 344 | 0 | 1 |
| Ranches | 267 | 239 | 0 | 28 |
| Ranches/workesList | 5 | 3 | 1 | 1 |
| Groups | 914 | 829 | 0 | 85 |
| Cows | 214 | 204 | 0 | 10 |
| Bulls | 22 | 20 | 0 | 2 |
| CowWeightHeight | 157 | 131 | 0 | 26 |
| BullWeightHeight | 36 | 17 | 0 | 19 |
| CowsDietChanges | 67 | 53 | 0 | 14 |
| BullDietChanges | 1 | 0 | 0 | 1 |
| Group_cow_changes | 78 | 25 | 0 | 53 |
| Ranches/productionPerDays | 657 | 615 | 0 | 42 |
| cowProductionPerDay | 161 | 126 | 0 | 35 |
| MilkPrices | 64 | 41 | 0 | 23 |
| Tasks | 76 | 38 | 0 | 38 |

Left behind by design: `Cows_In_Production_change` 1,511. Values that don't map: none.

Founder decisions (counted, not anomalies): 28 ranches of deleted accounts skipped, with what
they hold; 73 ranches imported with no location; 20 potrero moves into a potrero that no longer
exists skipped; 1 user left out as an email duplicate.

Anomalies 81:

| Anomaly | Count |
|---|---:|
| No usable birthday (default used) | 23 |
| No internal ID (`SIN-ID-…`) | 17 |
| SINIIGA doesn't parse (kept aside) | 17 |
| MilkPrices unusable | 7 |
| Ranch wasn't imported | 7 |
| Internal ID used twice in a ranch (suffixed) | 5 |
| Cow milk log with no date | 3 |
| Member wasn't imported | 1 |
| Herd days with several logs, litres added up (40 days) | 1 |

SINIIGA numbers to fix in the app: 23. Potreros renamed or merged: 556. Owners of more than one
ranch: 8.

Before the real run, the planner paused staging's `smartbell-digest` scheduler: it emails every
member at 06:00, and the import adds 344 real customers. (The digest only emails users whose email
is confirmed, and only a sign-in to staging sets that; the importer never does. The pause guards
against a real customer signing in on staging.)

### Real run against staging, 2026-12-16

Founder approved; planner gave the go once the digest was paused. `--revenuecat`; 1 min 45 s;
exit 0; all 257 steps reported "saved"; no errors and no RevenueCat-unavailable anomalies. Every
count matches the dry run, and the 81 anomalies are the same. The Pro check ran: 8 owners of more
than one ranch, none with an active Pro.

`python -m smartbell.jobs.backfill_herd_counts`: exit 0, 2 min 23 s.

Read-only staging totals afterwards:

| Table | Rows |
|---|---:|
| users | 344 |
| ranches | 240 (239 imported + 1 that was there before) |
| memberships | 243 |
| animals | 232 (224 imported + 8 that were there before) |
| herd_daily_counts | 50,286 |
| legacy_import_map | 2,703 |
| ranches on Pro | 1 |
| users with a confirmed email | 1 |

The one user who was on staging before had signed in with a legacy account, so the import linked
that account instead of making a second one. The report counts the link under "created", which is
why users is 344 and not 345.

A dry run straight afterwards created 0 in every collection: a re-run is safe. Nothing was
imported into production, and no IAM, ADC or secret was changed. The digest scheduler stays paused
until the planner resumes it.
