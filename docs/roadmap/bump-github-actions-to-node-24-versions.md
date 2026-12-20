---
id: bump-github-actions-to-node-24-versions
title: Bump GitHub Actions to Node 24 versions
summary: "CI shows Node 20 deprecation warnings. Bump actions/checkout, setup-node, setup-java to v5 and astral-sh/setup-uv to v7 across .github/workflows; no behavior change. google-github-actions left for a follow-up."
---

# Bump GitHub Actions to Node 24 versions

## Problem

CI and Deploy runs on `main` carry a "Node.js 20 is deprecated. The following actions target
Node.js 20 but are being forced to run on Node.js 24: …" annotation, and the list differs by job
(checked 2026-12-19). In CI run 50574969060, `legacy-firebase` lists actions/checkout@v4,
actions/setup-java@v4 and actions/setup-node@v4, plus a separate "setup-java v4 is deprecated"
note. `web` lists checkout and setup-node, and `scripts` lists checkout only. Both jobs in Deploy
run 50573294552 list actions/checkout@v4, actions/setup-node@v4, google-github-actions/auth@v2 and
google-github-actions/setup-gcloud@v2. The `api` job shows no annotation, but `astral-sh/setup-uv@v5`
still declares `using: node20` in its `action.yml`. The runner forces all of these
onto Node 24 today. When GitHub removes that fallback, actions still built for Node 20 may break.

## Why

CI is what lets us merge without a person watching every PR (see the standing merge authority).
Warnings that show up on every run train people to ignore annotations, and a forced runtime switch is
a breakage waiting to happen. This is a small, mechanical bump that keeps CI quiet and on supported
versions.

## What it touches

- `.github/workflows/ci.yml`: jobs `api`, `web`, `scripts` and `legacy-firebase`. `actions/checkout`
  v4→v5, `actions/setup-node` v4→v5, `actions/setup-java` v4→v5, `astral-sh/setup-uv` v5→v7.
- `.github/workflows/deploy.yml`: jobs `staging` and `production`. `actions/checkout` v4→v5,
  `actions/setup-node` v4→v5.

No application code, tests or scripts change.

## Approach

Bump each action to the **smallest major that declares `using: node24`**, not to the latest major:

| Action | From | To | Why this version |
|---|---|---|---|
| actions/checkout | v4 | v5 | first node24 major (v6, v7 exist, but jumping to them pulls in more changes for no gain) |
| actions/setup-node | v4 | v5 | first node24 major |
| actions/setup-java | v4 | v5 | first node24 major |
| astral-sh/setup-uv | v5 | v7 | v6 is still node20; v7 is the first node24 major |

Breaking changes checked against our usage:

- checkout/setup-node/setup-java v5 need runner ≥ v2.327.1. `ubuntu-latest` hosted runners meet that.
- setup-node v5 turns on caching automatically when `package.json` has a `packageManager` field.
  Neither `app/web/package.json` nor `legacy/firebase/package.json` has one, and both jobs already set
  `cache: npm` explicitly, so nothing changes.
- setup-uv v6 removed `pyproject-file`/`uv-file`, made venv activation opt-in, and widened the default
  `cache-dependency-glob` to include `pyproject.toml`. We pass none of those inputs and no
  `python-version`. The cache key changes once, and that's all. Python still comes from
  `app/api/.python-version` when `uv sync` runs. setup-uv v7 removed `server-url`, which we don't use.

**Assumed (confirmed with the orchestrator 2026-12-19):** setup-uv is in scope, even though the
original one-line summary named only the three `actions/*` ones, because `ci.yml` runs on the PR and
CI proves it works.

**Out of scope, follow-up:** `google-github-actions/auth@v2` and `google-github-actions/setup-gcloud@v2`
in `deploy.yml` still target Node 20. Deploy runs only after a green push to `main`, so a PR can't
exercise them, and a break there would block deploys. They need their own card, verified on a staging
deploy.

## Effort

S. A version-string change in two YAML files. Most of the work is reading changelogs and watching CI.

## Acceptance

- [x] No `actions/checkout@v4`, `actions/setup-node@v4`, `actions/setup-java@v4` or `astral-sh/setup-uv@v5` left in `.github/workflows`
- [x] All CI jobs (`api`, `web`, `scripts`, `legacy-firebase`) pass on the PR
- [x] CI runs on the PR no longer show the Node 20 deprecation annotation for checkout, setup-node or setup-java. setup-uv never appeared in it, so for setup-uv the check is that `api` passes on v7, which declares `using: node24`
- [ ] After merge, the next staging deploy succeeds and its annotation names only the two google-github-actions (human)

## Verify

```sh
grep -rnE "actions/(checkout|setup-node|setup-java)@v4|setup-uv@v[56]\b" .github/workflows   # expect nothing
grep -rn "uses:" .github/workflows
```

Then check a recent CI run's annotations: `gh api repos/Xemug/smartbell/check-runs/<job-id>/annotations`.
