---
id: accept-the-terms-before-entering-a-real-ranch
title: Accept the terms before entering a real ranch
summary: After the account is created, one screen asks for the terms and saves who accepted, when and which version; until then only the demo ranch opens
verifiedAt: 2026-12-31
---

# Accept the terms before entering a real ranch

## Problem

The sign-up checkbox (PR #140) saved nothing, and someone new who used Google or Apple on `/entrar` never saw it.

## Decided by the founder, 2026-12-31

- Sign-up shows only the simplified notice, closed. No checkbox: Google and Apple go straight through.
- Once the account exists, a screen shows the notice, a checkbox, and links to both pages.
- A new account that doesn't accept goes to the demo ranch, without the questions about their ranch. Entering a real ranch
  asks again, until accepted. The same for a worker who was invited.
- People who already had an account can say "Ahora no": asked again after 7 days, and required 30 days after the first "Ahora no".

## How it works

- `users.terms_accepted_at`, `terms_version`, `terms_due_at` (migration 0026, approved by the founder on
  2026-12-31). `services/terms.py` holds the rule.
- The API answers 403 `terms_required` for a real ranch (`security/ranch.py`) and for adding one.
- `features/legal/TermsGate.tsx` shows the screen in place of the app. In the demo ranch it also covers the plans and
  the list of ranches, which are about the real one.
- A record waiting for signal is kept and sent after they accept (`offline/errors.ts`), never dropped.
- If the 30 days end while a screen is open, they are asked on leaving it, so a half-filled form isn't lost. Without
  signal, someone who could still wait goes in, and is asked once there is signal.
- The day's email and push leave out whoever still has to accept (`notifications/digest.py`).
- The version saved is the date at the top of the Spanish terms.

## Findings

- The 7 days are kept on the device: on another phone they are asked again. The 30 days are kept on the server.
- Those 30 days start when "Ahora no" reaches the server. Someone who only opens the app without signal isn't asked.
- **A new version of the terms doesn't ask again.** The version is saved, so it can be added.
- Imported people count as having had an account.
- **Ask the lawyer:** the words of the box ("incluido el uso de los datos de precio y producción de mi rancho"), meant as
  the express consent the LFPDPPP wants for financial data, and terms section 1, which now says how they are accepted.

## Acceptance

- [x] A new account can't open its ranch, on the screen or through the API, until it accepts
- [x] "Ahora no" opens the demo ranch, and "Ir a mi rancho" asks again
- [x] Someone who had an account can wait 7 days at a time, 30 in all
- [x] Who accepted, when and which version is saved
- [x] CI is green
- [ ] (human) The founder tries it and agrees with the words
