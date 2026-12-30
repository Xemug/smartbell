---
id: make-the-repository-private-without-losing-the-production-ap
title: Make the repository private without losing the production approval
summary: The code goes private, deploys keep working, and production still only goes out when you press the button in GitHub
verifiedAt: 2026-12-30
---

# Make the repository private without losing the production approval

## Problem

`Xemug/smartbell` is public. The founder wants it private. Done without preparation, the switch either
breaks every deploy or lets every merge reach production with no pause, depending on the GitHub plan.

## Why

The pipeline depends on GitHub features whose availability changes with visibility and plan:

- **The production pause is a "required reviewers" rule on the `production` environment.** It is set today, with
  reviewer `Xemug`, checked with `gh api repos/Xemug/smartbell/environments/production`.
  - GitHub's current docs say that on the Free, Pro and Team plans, required reviewers only work on public
    repositories ([Deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)).
  - The `production` job in `.github/workflows/deploy.yml` runs right after `staging` (`needs: staging`). Without
    the rule nothing would stop it, so every green merge would go straight to production.
- **Environments themselves need GitHub Pro or above on a private repository** (same docs).
  - Both environments hold their deploy settings as environment variables: `GCP_PROJECT`, `GCP_DEPLOY_SA` and
    `GCP_WIF_PROVIDER` (`gh variable list --env production|staging`).
  - Google Cloud only trusts the token if it comes from the environment. The production provider's condition is
    `assertion.sub == 'repo:Xemug/smartbell:environment:production'`, read with `gcloud iam
    workload-identity-pools providers describe github-oidc`.
  - So on a **Free** private repository, both deploys fail.
- **Actions minutes stop being free.** Private repositories on Free include 2,000 minutes a month and Pro 3,000;
  public repositories are unlimited.
  - December 2026 had 409 CI runs (`gh run list --workflow CI --created ">=2026-12-01"`).
  - One recent CI run billed about 15 job-minutes, because each job's minutes round up (run 52641631111).
  - That is roughly 6,000 minutes a month at the current pace, about 3,000 over Pro. At roughly $0.006–0.008 a
    minute that is about $20–25 a month. These are estimates, not a bill.

Two environments alone don't keep production safe. Staging deploys first, but the only thing that stops the
same commit going on to production is the approval rule.

## What it touches

- `.github/workflows/deploy.yml`: the triggers and the `production` job.
- `.github/workflows/ci.yml`: optional minute savers.
- The GitHub settings for the environments and repository visibility. The founder changes these; the worker does not.
- `docs/` runbook or README section on how to release, to be found or created.
- Not touched: Google Cloud, Firebase, Cloud Run, the Workload Identity conditions and `scripts/deploy.sh`.

## Approach

**Everything stays inside GitHub.** The founder does not want a pipeline step outside GitHub, and none is needed.

1. **Production deploys only from GitHub's own "Run workflow" button** (`workflow_dispatch`).
   - A green merge to main deploys staging only (`workflow_run`), as today.
   - The `production` job runs only when someone presses **Actions → Deploy → Run workflow** on `main`. Only
     people with write access can press it, which today means only the founder.
   - It keeps `environment: production`, so the Google Cloud trust condition and the environment variables are
     unchanged.
   - It deploys the commit main points at, after checking that this commit's CI succeeded. It refuses otherwise.
   - It may also check that the same commit is live on staging, or ask for the commit to deploy (assumed, planner,
     2026-12-30: worker's choice, documented).
   - Keep the required-reviewers rule as long as the repository is public; it is harmless alongside the button.
2. **Plan: GitHub Pro.** Decided by the founder on 2026-12-30.
   - They compared it with Enterprise ($21 a user, 50,000 minutes). Enterprise needs an organization move and a
     Google Cloud trust change, so they rejected it.
   - The founder upgrades the personal account to Pro before switching visibility, as step 1 of the checklist.
   - Without Pro, environments disappear on a private repository and both deploys break.
   - Moving the Google Cloud trust off the environment would weaken it. Out of scope unless the founder rules out Pro.
3. **Minute savers in CI**, which also save money while public: `concurrency` with `cancel-in-progress` for pull
   request runs, and `paths-ignore` for docs-only changes (`docs/**`, `*.md`). A required check must not be left
   waiting by a skipped run, though no branch protection exists today (`branches/main/protection` returns 404).
4. **Checklist for the founder's switch**, written as numbered steps in the PR:
   1. Confirm or buy Pro.
   2. Merge this PR.
   3. Run a production deploy with the button while still public.
   4. Settings → General → Change visibility → Private.
   5. Run the button once more and confirm production updated.
   6. Remove the now-inert required-reviewer rule, or leave it.

**Checked and not affected:**
- Dependabot, the Codex review app, the `hc` CLI, Firebase Hosting, Cloud Run and the Secret Manager reads in
  `scripts/deploy.sh`.
- The legacy FlutterFlow OneSignal keys were never committed here: `git log --all -S"onesignal.com"` is empty.

**Not undone by going private:** code that was already public may have been copied or forked. No secrets are in
the history as far as we know.

**Lost and acceptable:** GitHub secret scanning and push protection are free only on public repositories. Both
are disabled today anyway, according to `security_and_analysis`.

## Audit and decisions (worker, 2026-12-30)

The premise holds: the repository is public, the reviewer rule is live, both environments only accept `main`,
and only `Xemug` has access. GitHub's docs confirm that Pro keeps environments, their variables and the branch
rule on a private repository, but not required reviewers.

- **The button deploys staging first, then production**, as `workflow_dispatch` already did (assumed). That
  covers "the same commit is live on staging" without a new check, and migrations still run on staging first.
- **A `check` job guards the button.** It refuses any ref but `main`, and a commit without a green CI run from a
  push to `main`.
- **The docs filter applies to pull requests only.** Pushes to `main` always run in full. Docs commits often land
  there directly, and without a CI run the button would refuse the newest commit. The cost is that those pushes
  still use minutes.
- **`docs/domain-model.md` still runs CI**, because `app/api/tests/test_permissions.py` reads it. `paths-ignore`
  can't hold an exception, so `ci.yml` uses an ordered `paths` list instead.
- **A docs-only pull request shows no checks at all**, rather than green ones. `gh pr checks` reports none.
- **Deploy runs already waiting for approval must be cancelled first.** They hold the `deploy-production` queue,
  so a button run would wait behind them. What GitHub does with them when the repository goes private isn't
  documented. Don't re-run a Deploy run from before this change either: it uses the old workflow, which goes on
  to production by itself.
- **Pro needs a payment method on file.** Without one, Actions stops when the included minutes run out.
- The release steps are in `docs/hosting.md`, which already held the approval steps.

## Effort

S. One workflow change, two CI tweaks and a written checklist. The visibility switch itself is the founder's.

## Acceptance

- [ ] A green merge to main deploys staging and does **not** start a production deploy. (Live test: the first merge, since GitHub runs `main`'s `deploy.yml`.)
- [ ] Pressing Run workflow on `main` deploys production, and only after that commit's CI is green; pressing it on another branch or a red commit refuses with a clear message. (Refusals tested in PR #133; the full release is tested after merge.)
- [x] Docs-only pull requests skip the heavy CI jobs, and a newer push to the same PR cancels the older run.
- [x] The release steps (button, what it checks) are written where the founder looks for them.
- [x] CI green.
- [ ] (human) The founder confirms the GitHub plan (Pro or above) before switching visibility.
- [ ] (human) After the switch to private: one button-press deploy updates production, and one merge updates staging only.

## Verify

- `gh api repos/Xemug/smartbell/environments/production`: is the reviewer rule still there?
- `gcloud iam workload-identity-pools providers describe github-oidc --workload-identity-pool=github --location=global --project=smartbell-2026-production --format="value(attributeCondition)"`: is it still environment-bound?
- Re-read GitHub's plan pages: plan rules for private repos change.
