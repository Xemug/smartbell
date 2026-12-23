---
id: backup-restore-drill-and-access-review
title: Backup restore drill and access review
summary: Restore a production backup into a scratch database to prove it works, write down how, and list every account and key that can reach farmers' data or our infra so the founder can remove the ones nobody needs.
verifiedAt: 2026-12-23
---

# Backup restore drill and access review

## Problem

Production runs on Cloud SQL with daily backups kept 7 days and point-in-time recovery (`docs/roadmap/host-the-new-app-staging-and-production.md`). Nobody has ever restored one, so we don't know that it works, how long it takes, or what steps to follow on a bad day.

We also have no list of who and what can reach farmers' data:
- the Google Cloud project `smartbell-app-hosting`, with its service accounts and the GitHub deploy identity in `.github/workflows/deploy.yml`;
- the secrets in Secret Manager: `SECRET_KEY`, `DATABASE_URL`, `REVENUECAT_*` and the rest;
- the live Firebase project `smartbell-app-2025`;
- RevenueCat;
- GitHub.

The hosting spec also records old projects, `smartbell-frontend-prod` and `smartbell-frontend-stg`, still serving App Engine apps and billed to "Pago de Firebase". Shutting them down was left for the founder to decide.

## Why

A backup only counts once it has been restored. An account nobody remembers is the easiest way in. Both are cheap to fix now and expensive to discover during an incident.

## What it touches

- New `docs/runbooks/restore-production-database.md` and `docs/runbooks/access-inventory.md`.
- Google Cloud: Cloud SQL (restore to a **new** scratch instance, never over production), IAM, Secret Manager. The worker reads these and **changes nothing** in IAM or secrets.
- `git log -p` and the current tree, to scan for committed secrets.

## Approach

1. **Restore drill.**
   - Using the founder's login, with their approval for each `gcloud` command that creates something, clone or restore the latest production backup into a scratch Cloud SQL instance (`smartbell-restore-drill-<date>`, smallest tier).
   - Connect to it read-only and check that the row counts of `ranches`, `animals`, `events` and `milk_logs` match production within the backup's age.
   - Time each step. Then delete the scratch instance, also with approval.
   - Write the runbook: the commands, how long it took, who can run it, and how to point the API at a restored instance.
   - Do the same for point-in-time recovery to a chosen minute, on paper, with the exact command, if a second drill would cost money the founder doesn't approve.
2. **Access inventory.** For each system, list every human and machine identity, its role, and when it was last used where the console shows it:
   - Google Cloud IAM, including service accounts and their keys;
   - Firebase project members;
   - RevenueCat collaborators;
   - GitHub collaborators and deploy keys;
   - Secret Manager secrets and who can read them.

   Mark each one **keep**, **remove** or **ask founder**. Flag any service-account key file (we deploy with workload identity, so key files shouldn't exist) and any owner role given to a person who only needs viewer.
3. **Secret scan.** Run `gitleaks` (or `trufflehog`) over the full git history and the working tree. List every hit and say whether it's real. If a real secret was ever committed, it must be rotated: write the steps, and leave the rotation to the founder.
4. **Old projects.** Record what `smartbell-frontend-prod` and `smartbell-frontend-stg` still serve and cost, so the founder can decide whether to shut them down.

**Out of scope:** removing anyone's access, rotating keys, or shutting projects down. The founder does those from the lists. A schedule for repeat drills is a line in the runbook ("every quarter"), not automation.

## Effort

S. Mostly reading consoles and one restore. Wall time depends on the founder being available to approve commands.

## Acceptance

- [ ] A production backup was restored into a scratch instance, its row counts checked, and the instance deleted. The runbook has the real commands and timings.
- [ ] `docs/runbooks/access-inventory.md` lists every identity across Google Cloud, Firebase, RevenueCat, GitHub and Secret Manager, each marked keep, remove or ask founder.
- [ ] A full-history secret scan ran. Its findings are in the PR, with real secrets flagged for rotation.
- [ ] The old App Engine projects are described with what they serve and their monthly cost.
- [ ] The founder went through the "remove" and "ask founder" rows and removed what nobody needs (human).

## Verify

Check that `deploy.yml` still deploys to `smartbell-app-hosting` and that the hosting spec still says daily backups with point-in-time recovery. If hosting moved, re-ground step 1.
