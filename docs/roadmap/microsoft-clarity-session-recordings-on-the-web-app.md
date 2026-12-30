---
id: microsoft-clarity-session-recordings-on-the-web-app
title: Microsoft Clarity session recordings on the web app
summary: See heatmaps and recordings of how farmers use the web app, with their data masked, to find what to improve
verifiedAt: 2026-12-30
---

# Microsoft Clarity session recordings on the web app

## Problem

We can't see where farmers get stuck in the new web app. Our only signals are what they tell us and what our own
tests show.

The founder has created a Microsoft Clarity project ("Smartbell", project ID `fxgsm5pu2w`, B2B Services). Nothing
in the app loads Clarity yet: a search of `app/web` for `clarity` finds nothing.

## Why

Clarity is free. Its recordings, heatmaps and "rage click" / "dead click" signals show which screens confuse
farmers, which is exactly what we need while onboarding and the demo ranch are new. It complements Mixpanel:
Mixpanel counts events, and Clarity shows why
(`carry-mixpanel-events-and-onesignal-messages-over-to-the-new`).

**Native apps** ([Clarity mobile SDK docs](https://learn.microsoft.com/en-us/clarity/mobile-sdk/mobile-sdk-overview)):
- Clarity has SDKs for Android, iOS, React Native and Flutter.
- The Cordova/Ionic package, which is the route Capacitor would use, supports **Android only**
  ([Cordova and Ionic SDK](https://learn.microsoft.com/en-us/clarity/mobile-sdk/cordova-ionic-sdk)).
- The iOS SDK doesn't upload sessions recorded offline.

So:
- The future Capacitor store build (`mobile-store-release`) would get Clarity on Android only. That decision
  belongs to that card.
- The legacy FlutterFlow app is frozen, so we don't add it there.

This card is the web app only.

## What it touches

- **New:** `app/web/src/analytics/clarity.ts` loads the Clarity tag only when `VITE_CLARITY_PROJECT_ID` is set,
  asynchronously, after first render, and never blocks or breaks the app.
  - If the script fails to load (offline, or blocked by an ad blocker), nothing visible happens.
  - It calls Clarity's `identify` with the Firebase uid, the same id Mixpanel and RevenueCat use, never an email.
  - It sets a custom tag for the active ranch's `is_demo` value, so demo-ranch sessions can be filtered.
  - Clarity restarts on every change of address and after a long idle, and forgets the uid and tags. They are
    re-sent through its `metadata` callback, the way Clarity's own tag does it.
  - Clarity always sends the page's address, and `/invitacion/<token>` holds a secret. A tab that opened an invite
    link is not recorded (assumed, worker, 2026-12-30).
- **New:** `app/web/src/analytics/ClaritySync.tsx`, mounted in `app/web/src/app/AppShell.tsx`, passes it the uid and
  the active ranch's `is_demo`.
- `app/web/src/main.tsx`: calls it.
- `app/web/src/vite-env.d.ts`: adds `VITE_CLARITY_PROJECT_ID`.
- **Masking.** Clarity's "Strict" masking mode is set in the Clarity dashboard. The founder sets it, and the PR
  gives the steps.
  - `data-clarity-mask="true"` goes on `<body>` in `app/web/index.html`, not screen by screen (worker, 2026-12-30).
    The live project is set to **Relaxed** (its tag says `"unmask":["body"]`), so every screen left without the
    attribute would be readable until the founder picks Strict. The attribute wins over the dashboard's masking mode
    (not over an element unmasked there by CSS selector: never add one), and only `<body>` covers dialogs and menus, which render outside their screen.
  - Not masked: the page's address, which includes the Vacas search (`/vacas?q=…`; the founder masks `q` in
    the dashboard), and the full address of any link
    clicked. So "Compartir por WhatsApp" for an invite (its address holds the token) and "Administrar o cancelar mi
    membresía" (the customer's billing page) are now buttons.
  - Unmask nothing.
- `app/firebase.json`: adds Clarity's script and collection domains to the report-only CSP, `script-src` and
  `connect-src` (today `connect-src 'self' https://identitytoolkit.googleapis.com …`), plus `img-src` if Clarity
  needs it. The worker reads Clarity's docs for the current list and does not guess.
- `scripts/deploy.sh` reads `VITE_*` from the `web-build-env` secret, so the project ID goes into **production's**
  `web-build-env` only.
  - Staging and local dev stay off, so test sessions don't pollute the data (assumed, planner, 2026-12-30).
  - The founder adds the line, and the PR gives the steps. A Clarity project ID is public by design, but it still
    belongs in config, not code.
- Clarity's project settings: the **Website URL** is `www.smartbell.app`, but production serves the app at
  `smartbell.app` (`scripts/deploy.sh`, `domain=smartbell.app`). The founder corrects it.
- Tests: a unit test showing the loader does nothing without the env var and loads once with it. A test for the
  CSP header if `app/web/src/hostingHeaders.test.ts` covers CSP.

## Approach

- Use the plain script tag loader that Clarity documents, wrapped in our module. No extra npm package unless the
  official `@microsoft/clarity` package is clearly simpler; the worker decides and notes why.
  - Decided: our own loader. The package has no `metadata`, which re-sending the uid and tags needs.
- **Privacy, which is the founder's decision.** The app has no privacy notice page yet: only `VITE_TERMS_URL`
  exists, in `app/web/src/app/config.ts`. Recording sessions should be disclosed in the aviso de privacidad.
  - Founder decision: whether that notice must be updated before this goes live.
  - Clarity requires a consent signal for visitors from the EEA, UK and Switzerland. Our farmers are in Mexico, so
    no banner is planned (assumed, planner, 2026-12-30). The worker confirms Clarity's current consent rules and
    flags it if they changed.
  - Confirmed 2026-12-30: still only EEA, UK and Switzerland, enforced since 2025-10-31. Visitors from there without
    a signal are recorded without cookies.
- **Out of scope:**
  - the native apps;
  - Mixpanel;
  - tracking custom events beyond the `is_demo` tag.

## Effort

S. One small loader, a CSP edit, masking attributes and the dashboard steps.

## Acceptance

- [x] With `VITE_CLARITY_PROJECT_ID` unset (local, staging), no request goes to Clarity.
- [x] With it set, the tag loads once after first render, the session carries the Firebase uid, never an email, and a demo/real ranch tag.
- [x] Offline or with Clarity blocked, the app works exactly as before and shows no error.
- [x] The CSP report-only header lists Clarity's domains and the browser console shows no CSP reports for them.
- [x] Screens with personal data carry `data-clarity-mask="true"` (all of them, through `<body>`).
- [ ] CI green.
- [ ] (human) Founder sets Clarity masking to Strict, masks the URL parameter `q`, fixes the Website URL to `smartbell.app`, and adds the ID to production's `web-build-env`.
- [ ] (human) After the production deploy, a session from the founder's phone appears in Clarity within about 2 hours, with names, emails and ranch data masked.

## Verify

- `grep -rni clarity app/web/src app/firebase.json`: has anything been added since?
- Clarity's docs for the current CSP domains and consent rules.
- `grep -n "web-build-env" scripts/deploy.sh`: still the way `VITE_*` values reach the build?
