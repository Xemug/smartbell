---
id: publish-the-privacy-and-terms-pages-and-the-sign-up-notice
title: Publish the privacy and terms pages and the sign-up notice
summary: The Aviso de Privacidad and Términos open on smartbell.app without signing in, and sign-up shows the short notice: built once the lawyer finishes the text
verifiedAt: 2026-12-31
---

# Publish the privacy and terms pages and the sign-up notice

> **Decided by the founder on 2026-12-31, in the builder's session:** publish the text now without the lawyer notes, and
> update it later. The lawyer's review is still open; it no longer blocks this card.

## Problem

The founder split this out of `public-privacy-and-terms-pages-with-a-switch-that-stops-clar` on 2026-12-31. The
"don't record me" switch ships alone in PR #137, while these parts wait for the legal text:
- the public pages;
- the sign-up notice;
- the links.

All four Drive drafts ("Smartbell - Borradores legales (sin publicar)") still hold lawyer notes and placeholders,
read 2026-12-30:
- the date placeholder, in all four;
- in the privacy notice: lawyer notes in sections 2, 3, 5 and 7;
- in the terms: lawyer notes in sections 6, 12 and 14, and the page-link placeholder in section 1;
- in the short sign-up notice: the page-link placeholder.

## Why

- **Clarity is not switched on in production until these pages are public** (founder decision).
- Meta tracking (`meta-tracking-for-web-sign-ups-and-payments`) and Mixpanel are also blocked by the policy text.

## What it touches

These are the page, sign-up and link parts of the parent spec. Its "What it touches" is the reference:
- **New public routes:** `/privacidad` and `/terminos`, next to `INVITATION_ROUTE` in `app/web/src/app/appRoutes.tsx`.
- `app/web/src/features/auth/SignUpPage.tsx`: the short notice, links to both pages, and `termsUrl` moved to the
  internal route. Drop `VITE_TERMS_URL` from `app/web/src/app/config.ts`.
- Links in the settings area (`/config/perfil`), next to the switch from #137.

## Approach

- **Start from the branch `legal-pages-awaiting-text` (commit 32382f14, on origin).** It has working pages with no legal text and needs the six final text files. Read the Findings in `public-privacy-and-terms-pages-with-a-switch-that-stops-clar.md` first: the app runs in only one tab, the card checkout also uses the terms link, and the two text gaps are listed there.
- **That branch has had no full review.** Give it one before the PR is ready. One phone-size test logged a page error that couldn't be reproduced: check the pages at 375 px with the browser console open.

- **Start only when the founder says the text is final** and gives the publication date. No page goes live with
  a bracketed or highlighted note.
  - Read the Drive docs with the Google Drive / Docs connector. Never edit, share or move them.
  - Spanish is the official text; English is a translation.
- **Text the founder must add before publishing** (found 2026-12-30). Check that it is there, and flag it if not:
  - privacy section 4 names the "don't record me" switch;
  - privacy section 7 and terms section 10 say a deleted member's **name** stays on their records, marked
    "cuenta desactivada".
- **Once this ships,** the planner adds `VITE_CLARITY_PROJECT_ID` to production's `web-build-env`, after the
  founder's OK (`docs/hosting.md`, step 10).

## Effort

S–M. Two content pages in two languages, the sign-up copy and links. The switch is already built.

## Acceptance

- [x] `/privacidad` and `/terminos` open signed out, on a phone and on a desktop, in Spanish and English, with no notes or placeholders.
- [x] Sign-up shows the short privacy notice and links both pages; settings links both.
- [x] CI green.
- [ ] (human) The founder reads both pages on staging and confirms they match the final drafts.

## Findings (builder, 2026-12-31)

- **The text** is six Markdown files in `app/web/src/features/legal/text`, taken from the Drive drafts as they were on
  2026-12-31. Changing it means editing a file and deploying; `README.md` there has the steps.
- **Edits made to the drafts' text:** seven lawyer notes removed per language; the terms' date set to the privacy notice's,
  31 December 2026; page links filled in; and "con tu nombre" / "with your name" added where privacy 7 and terms 10 say a
  deleted member's records stay (founder, 2026-12-30). The Drive documents were not touched.
- **Still for the lawyer:** consent for price and production data (privacy 2); implied consent for analytics, promotions and
  ads (3); which providers are transfers (5); how long deleted data stays blocked, and whether the name can stay (7);
  consumer law on renewal and cancellation (terms 6); the liability limit (12); the competent courts (14).
- **The text describes things the app doesn't do yet:** Mixpanel on the web (PR #138), and the 20 days to cancel or
  download a CSV, XLS and PDF copy after deleting an account (`delete-my-account`). Until that ships, requests come by
  email and the founder must do it by hand.
- **"Global Privacy Control" works as section 4 says:** with Clarity's real script, 2 uploads without it, none with it.
- **The sign-up notice is an accordion, closed by default** ("Ver aviso de privacidad simplificado"; founder, 2026-12-31),
  under the terms checkbox. LFPDPPP article 16-II requires the simplified notice when data is collected
  electronically. **Ask the lawyer** whether one tap to open it is enough.
- **Google and Apple on sign-up need the terms checkbox too** (founder, 2026-12-31); before, they skipped it. On the web
  the checkbox and the notice sit under every option. On phones Google and Apple stay on top, for speed, and a tap without
  the box scrolls down to it.
- **Not covered:** Google and Apple on `/entrar` also open an account for someone new, with no terms shown. And nobody's
  acceptance is saved: the checkbox only unlocks the buttons. Both need a founder decision; saving it needs a migration.
- The page error seen once on `legal-pages-awaiting-text` came from the test script, not the app.
