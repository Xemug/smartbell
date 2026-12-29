---
id: sort-the-first-wave-of-dependabot-updates-and-tame-its-sched
title: Sort the first wave of Dependabot updates and tame its schedule
summary: "#106 turned on weekly dependency alerts and 19 update PRs (#109-#127) opened at once. Group them, merge the safe patch and minor ones together, open one card per breaking major, and set Dependabot to group updates and hold majors so it doesn't flood the queue."
verifiedAt: 2026-12-29
---

# Sort the first wave of Dependabot updates and tame its schedule

## Problem

#106 added `.github/dependabot.yml` (weekly; minor and patch grouped per ecosystem). On its first run it
opened 19 PRs, #109 to #127:
- 2 groups: #119 (api, 9 updates) and #123 (web, 22 updates);
- 2 API type-stub bumps: #120 and #122;
- 15 single majors, including eslint 10, `@vitejs/plugin-react` 6, `@fontsource/open-sans` 6,
  `@testing-library/jest-dom` 8, firebase 13, firebase-tools 16, firebase-admin 14,
  firebase-functions 7, and five GitHub Actions majors.

Each merge starts a deploy run. A pile this size hides the PRs that matter.

## Why

Dependency alerts are only useful if the queue stays small enough to act on. #106 made a CI audit fail
on high findings, so stale updates will eventually block unrelated PRs.

## What it touches

- `.github/dependabot.yml`.
- The open Dependabot PRs #109–#127.
- Lockfiles: `app/web/package-lock.json`, `app/api/uv.lock`, `legacy/firebase/**/package-lock.json`.
- New Backlog cards for the majors that need code changes.

## Approach

1. **Tame the schedule.**
   - Keep weekly for security.
   - Group minor and patch as now.
   - Ignore `version-update:semver-major` for every ecosystem. Dependabot security updates still open
     PRs for majors that fix an advisory.
   - Set `open-pull-requests-limit: 3` per ecosystem.
   - Put the type-stub packages (`types-*`) in the api group.
2. **Sort the wave.**
   - Rebase and merge the groups and stubs (#119, #120, #122, #123) once CI is green, in one combined
     PR if that's simpler, so it costs one deploy.
   - Try each major on a scratch branch:
     - **GitHub Actions majors:** usually drop-in. Merge if CI is green.
     - **Tooling majors that pass CI unchanged** (jest-dom, plugin-react, eslint with its config):
       merge.
     - **The rest:** close the PR and open one Backlog card each, saying what breaks.
   - `legacy/firebase` is read-only tooling for the import. Close its majors unless CI needs them, and
     keep it on what works.
3. Never deploy `legacy/firebase` and never write to the legacy Firebase project. This is dependency
   housekeeping only.

**Assumed (planner, 2026-12-29):**
- Majors are held, and only security fixes reach us automatically.
- `@fontsource/open-sans` 6 counts as visual, so it's merged only if a 375 px screenshot shows no
  change.

## Effort

S. Mostly CI runs and closing PRs. Only majors that break get their own cards.

## Acceptance

- [ ] `dependabot.yml` ignores semver-major, limits open PRs, and groups the type stubs.
- [ ] #109–#127 are each merged or closed, and every one closed has a card or a stated reason in the
      summary PR.
- [ ] Main's CI is green afterwards, including the audit step.
- [ ] No more than one deploy run came from the merged updates. Any others were cancelled as outdated.

## Verify

- `gh pr list --author app/dependabot`: the PRs still open.
- `cat .github/dependabot.yml`
