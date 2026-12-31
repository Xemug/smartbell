---
id: public-privacy-and-terms-pages-with-a-switch-that-stops-clar
title: Public privacy and terms pages, with a switch that stops Clarity
summary: Anyone can read the Aviso de Privacidad and the Términos on smartbell.app, sign-up links both, and a farmer can switch session recording off for real
verifiedAt: 2026-12-31
---

# Public privacy and terms pages, with a switch that stops Clarity

> **Scope, decided by the founder on 2026-12-31 (relayed by the planner):** this card ships **the switch alone** (PR #137).
> The two pages, the sign-up notice and every link to them move to a follow-up card, for when the legal text is final.
> Clarity stays **off in production** until the pages are public. Migration `0024` is approved.

## Problem

- **The app has no privacy notice and no terms page.**
  - Sign-up shows "Acepto los Términos y condiciones". It is a link only when `VITE_TERMS_URL` is set
    (`app/web/src/app/config.ts`, `app/web/src/features/auth/SignUpPage.tsx`), and it isn't set today.
  - Privacy isn't mentioned at all.
- **Clarity (PR #135) and Mixpanel (`mixpanel-events-in-the-web-app`) will record what farmers do.** The founder
  wants this disclosed, and wants a real way to say no.

Proposed by the Clarity builder at the founder's request (2026-12-30).

## Why

The founder decided that Clarity is not switched on in production before these pages are public. The legal
drafts also promise things the app must then do: this switch, and account deletion (`delete-my-account`).

## What it touches

- **Text:** Google Docs in the founder's private Drive folder "Smartbell - Borradores legales (sin publicar)".
  - Read them with the Google Drive / Docs connector. Never share, move or edit them.
  - They still hold yellow notes for a lawyer, and empty date and link placeholders. **No page goes live with a
    bracketed or highlighted note in it.** If any remain, stop and ask the founder.
  - Spanish is the official text; English is a translation.
- **New public routes** that open without signing in, next to the invitation page in
  `app/web/src/app/appRoutes.tsx` (`INVITATION_ROUTE` is already public):
  - `/privacidad`, the Aviso de Privacidad;
  - `/terminos`, the Términos y Condiciones.

  The worker may choose other paths and documents why.
- `app/web/src/features/auth/SignUpPage.tsx`:
  - shows the short privacy notice (the end of the privacy doc);
  - links both pages;
  - `termsUrl` becomes the internal route, so `VITE_TERMS_URL` and its `config.ts` fallback can go.
- The account and settings area (`/config/perfil`, `AccountPage`): links to both pages, plus **the switch**.
- `app/web/src/analytics/clarity.ts`, from PR #135 (**start after #135 merges**).

## Approach

**The switch is real, not a simulation** (founder, explicit):
- **Off** means Clarity is never loaded for that person: no `clarity.ms` script and no uploads.
- Masking, a tag, or Clarity's `consent(false)` don't count. The builder read `consent(false)` in Clarity's
  source: it changes consent and cookies, and does not stop recording.
- **Timing.** Today the loader runs on window `load`, before the app knows who the user is. A choice stored only on
  the account would arrive too late.
  - Keep the choice in the browser too (`localStorage`), and read it before loading.
  - Store it on the account so it follows the person to a new device. The loader waits for the account before
    loading on a device with no saved choice.
  - Whether the account copy needs a column, and so a migration that needs the founder's OK, or lives in an
    existing preferences store, is the worker's finding. Ask before any migration.
- **Turning it off mid-session** stops the running recording. Saving, then reloading the page, is the simplest
  sure way. Clarity's `stop` is optional on top.
- **Default: on**, with the switch disclosed in the notice (assumed, planner, 2026-12-30). Mexico needs no consent
  banner, as checked in #135. If the legal drafts say otherwise, the drafts win.
- **The same switch also governs Mixpanel** once `mixpanel-events-in-the-web-app` lands (assumed, planner). Name it
  for what it does, for example "Ayúdanos a mejorar: registrar cómo uso la app". The exact copy comes from the
  privacy doc.
- **When this ships, section 4 of the privacy notice must name the switch.** Today it only offers browser settings.
  Flag the line for the founder; don't edit their doc.
- **The notice and terms must say that a deleted member's name stays on the records they made, marked "cuenta desactivada"** (founder, 2026-12-30). If the drafts don't say so, flag it to the founder; don't edit their doc.
- **Out of scope:** account deletion (`delete-my-account`), Meta tracking (not decided) and cookie banners.

## Findings (builder, 2026-12-30)

- **Legal text: not ready.** All four drafts still hold the date placeholder and lawyer notes: privacy 2, 3, 5 and 7;
  terms 6, 12 and 14. The page link is empty in terms 1 and in the short notice. No draft text is in this repository,
  which is **public**. The pages move to a follow-up card.
- **For that card:** a working version of the pages, without text, is on the local branch `legal-pages-awaiting-text`
  (commit `32382f14`). They must open outside the app: it runs in only one tab, so a page opened from sign-up in a new tab
  would say the app is open elsewhere. The card checkout also uses `VITE_TERMS_URL` (`features/billing/useCheckout.ts`).
- **Gaps in the drafts, for the founder:** privacy 4 doesn't name the switch. Privacy 7 and terms 10 say a deleted
  member's records are marked as from a deactivated account, but not that the **name** stays.
- **The account copy needs a migration:** `0024` adds `users.usage_recording_off_at` (NULL: on), because
  `notification_preferences` is per person **and ranch**. Approved by the founder on 2026-12-31.
- **How the switch decides** (`app/web/src/analytics/UsageRecordingSync.tsx`): signed in, the account's answer, once the
  API gives it. A yes in the offline copy of the account doesn't count: they may have said no on another device since.
  Signed out, this device's last answer. Neither known: nothing loads, so a first visit isn't recorded before signing in.
- **Switching off** stops Clarity at the tap, saves, then reloads the page. Clarity still sends what it had recorded up to
  the tap, about 0.1 s after it; nothing after that.
- **A no that comes from elsewhere** (another tab, another device, someone else signing in) only stops Clarity, without a
  reload that could lose a form or an unsent record. Tested with the real script: `stop` holds while moving around the app.
- **Another device already open** learns of it when the app opens or comes back to the front there, with signal.
- **Shared phone:** the pages before signing in follow the last person's answer, whoever holds the phone.
- The drafts' section 4 also offers "Global Privacy Control". That is Clarity's own behaviour and wasn't tested.

## Effort

M. Two public content pages in two languages, sign-up copy, the switch with its storage and loader timing, and a
real-browser proof.

## Acceptance

- **Follow-up card:** `/privacidad` and `/terminos` open signed out, on a phone and on a desktop, in Spanish and in English, and contain no bracketed or highlighted notes.
- **Follow-up card:** sign-up shows the short privacy notice and links both pages; settings links both pages.
- [x] In a real browser with the real Clarity script: switch off means **zero** requests to `*.clarity.ms`, also after moving between pages, reloading, and signing out and in again.
- [x] Switching off mid-session stops recording at once, and switching back on resumes it.
- [x] A new device with an account that switched off loads nothing from Clarity.
- [ ] CI green.
- **Follow-up card:** (human) the founder reads both pages on staging and confirms the text matches the approved drafts.
- [ ] (human) On staging, the founder switches it off and on in Mi cuenta, and it is still as they left it after reloading.
- **Once Clarity is on in production:** (human) the founder switches it off on their phone and sees no new Clarity session.

## Verify

- `gh pr view 135 --json state`: merged? If not, this card waits.
- `grep -n "load" app/web/src/analytics/clarity.ts`: is it still loading on window `load`?
- Does the Drive folder still hold notes for the lawyer? Ask the founder before publishing.
