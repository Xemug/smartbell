---
id: security-hardening-prove-ranch-isolation-on-every-route-rate
title: "Security hardening: prove ranch isolation on every route, rate limits, dependency alerts, security headers"
summary: Make it impossible for one ranch to read or change another's data without a test failing, slow down bots on sign-in, invitations and exports, get alerts for vulnerable packages, and send browser security headers.
verifiedAt: 2026-12-23
---

# Security hardening: prove ranch isolation on every route, rate limits, dependency alerts, security headers

## Problem

Farmers trust us with their herd, milk and money data. The API scopes every query to the active ranch (`app/api/smartbell/security/ranch.py`), but only part of that is proven:

- `app/api/tests/test_ranch_isolation.py` covers **list** endpoints, and only the ones someone added to `LIST_ENDPOINTS`. Nothing proves that a member of ranch B can't **read, edit or delete a single record of ranch A by its id**, and nothing fails when a new route skips the guard.
- Only `geocode` has a rate limit (`Limiter` in `app/api/smartbell/routes/geocode.py`, in memory, per user). Invitation preview and accept (`/invitations/{token}`), report export, support taps and the RevenueCat webhook have none.
- No Dependabot and no vulnerability scan run on the Python (`app/api/uv.lock`) or npm (`app/web/package-lock.json`, `legacy/firebase`) packages.
- Browser security headers are set on one route only (`routes/users.py`, the media response). The web app on Firebase Hosting sends none.

## Why

This is the card that protects farmers' data before more ranches come on. Each later feature adds routes, so a guard test that every new route must pass stops gaps from building up.

## What it touches

- `app/api/tests/test_ranch_isolation.py` (extend), and a new test that walks `app.routes`.
- `app/api/smartbell/security/` for a shared rate limiter. Move `Limiter` out of `routes/geocode.py` and reuse it there.
- `app/api/smartbell/routes/invitations.py`, `reports.py` (export), `support.py`, `webhooks.py`, `auth.py`.
- `app/api/smartbell/main.py` for API response headers. Narrow CORS `allow_methods` and `allow_headers` to what the web app uses.
- The Firebase Hosting config of the web app for its headers (find it from `.github/workflows/deploy.yml`).
- New `.github/dependabot.yml`, plus an audit step in `.github/workflows/ci.yml`.

## Approach

1. **Every route is classified, or CI fails.** Add a test that lists every route in `app.routes` and requires it to be in exactly one of three groups:
   - **public:** health, `GET /invitations/{token}`, the webhook with its own auth;
   - **user-only:** `/auth/*` and similar, signed in but no ranch;
   - **ranch-scoped:** depends on the ranch context from `security/ranch.py`.

   A new route that's in none of them fails the test with a message saying where to add it.
2. **Cross-ranch tests by id.** Use the existing `RanchPair` fixture. For every ranch-scoped route that takes an id in the path (animals, events, groups, milk logs, tasks, alerts, deletion requests, invitations, users), create the record in ranch A, then call it as a member of B with `X-Ranch-Id: B`. Expect a 404, never a 200 or 403. A 403 would tell the caller the record exists. Also cover the case of a user who is **not a member** of the ranch named in `X-Ranch-Id`.
3. **Rate limits.** Build one shared limiter keyed by user, or by client IP when the user isn't signed in. Apply it to:
   - the invitation preview and accept: about 10 a minute per IP;
   - opening a session;
   - report export;
   - support and fake-door taps.

   Over the limit, the API answers 429 with a Spanish message from the i18n catalog. In-memory per instance is fine for now. Note in the code that Cloud Run runs several instances, so the limit is per instance.
4. **Dependency alerts.** Add `dependabot.yml` with a weekly schedule for `pip`/uv in `app/api`, npm in `app/web` and `legacy/firebase`, and `github-actions`. Add a CI audit step (`npm audit --audit-level=high` for web; `pip-audit` or `uv`'s audit for the API) that fails only on high or critical findings. Fix or pin whatever it finds now, and list anything you can't fix in the PR.
5. **Security headers.**
   - API: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Strict-Transport-Security` outside dev.
   - Web (Firebase Hosting): the same three, plus `X-Frame-Options: DENY` (or `frame-ancestors 'none'`) and a Content-Security-Policy that allows only our API, Firebase Auth, RevenueCat, Google Fonts and WhatsApp links.

   Ship the CSP as `Content-Security-Policy-Report-Only` on staging first, and switch it to enforcing in this PR only once staging shows no violations.

**Out of scope:** a WAF or Cloud Armor, penetration testing by a third party, and moving rate limits to a shared store (Redis). If launch traffic needs any of these, open a card.

## Effort

M. The route walk and cross-ranch tests are the bulk of it, because there are about 20 route files. Limits, headers and Dependabot are small.

## What was built, and the assumptions behind it (2026-12-28)

The premise held: every file named above exists, and none of steps 1 to 5 had been started.

- **Isolation.** `tests/test_route_guards.py` sorts every route into the three groups and calls every ranch route as a non-member. `tests/test_ranch_isolation.py` calls all 31 ranch routes with something in their path from another ranch, and fails if a new one is left out. No leak was found, so no query changed. Event routes, which take two ids, and group ids sent in a body have their own tests there.
- **Limits, per minute** (`security/rate_limit.py`): invite preview 10 per address, accepting an invite 10 per person; opening a session 30, report export 10, fake-door taps 30 and geocode 30, each per person. The only "support tap" route is the fake-door one. `GET /support/config` and the webhook aren't in step 3's list and have no limit. The 429's `detail` is `{code, message}`; the invite and report screens now say to wait a minute.
- **The caller's address can be forged.** uvicorn trusts the whole `X-Forwarded-For` here, and behind Hosting the one entry a caller can't write is Hosting's own server. So the invite preview also has a limit of 1,000 a minute on that last hop. Past it, everyone on that hop is refused the preview until the flood stops; accepting isn't affected. Which header Hosting really sends (`Fastly-Client-IP` is assumed) can only be checked on staging.
- **Audit.** `pip-audit` doesn't report severities, so `app/api/tools/audit.py` reads them from OSV. `npm audit` runs in the `web` job. `legacy/firebase` has weekly Dependabot updates but no CI audit, as in step 4: its remaining findings are in test tools pinned to the live app's versions.
- **Bundle size.** React Router 7 adds about 31 KB, which took the app's one file just past the 2 MiB the service worker keeps by default. The limit is now 3 MiB (`app/web/vite.config.ts`). Splitting the file is a separate job.
- **CSP.** The app hosts its own fonts and calls neither Google Fonts nor RevenueCat, so neither is allowed. The map (Google tiles) and Google profile photos are, which the list in step 5 left out. Fonts are partly inlined, hence `font-src data:`. Zod's `new Function` is turned off (`app/web/src/zodSetup.ts`) rather than allowed.
- **The CSP ships as report-only.** Staging deploys only from `main`, so staging can't be checked from this PR. To enforce it, rename the header in `app/firebase.json` to `Content-Security-Policy` in a follow-up once staging's console is clean.

## Acceptance

- [x] A test fails if any route in `app.routes` isn't classified as public, user-only or ranch-scoped. A deliberately unguarded test route makes it fail.
- [x] For every ranch-scoped route that takes an id, a member of ranch B gets 404 on ranch A's record for read, edit and delete. A non-member naming a ranch gets 403 on every ranch-scoped route.
- [x] The listed routes answer 429 past their limit, with a Spanish message, and work again after the window. `geocode` uses the shared limiter.
- [x] `.github/dependabot.yml` exists and CI runs a dependency audit that fails on high or critical findings. No high or critical findings remain, or each one left is listed in the PR with a reason.
- [ ] API responses carry the headers above. The web app on staging sends them, and its CSP enforces with no console violations on sign-in, Tareas, an animal profile, Leche and Reportes.
- [ ] On staging, sign in, open an animal, record an event and download a report, and nothing is blocked (human).
- [x] Tests for the new code pass in CI.

## Verify

`grep -n "class Limiter" app/api/smartbell/routes/geocode.py`, `ls .github/dependabot.yml`, and the docstring of `app/api/tests/test_ranch_isolation.py`. If any has changed, re-ground steps 1 to 4.
