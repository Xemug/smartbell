---
id: number-fields-read-a-typed-comma-as-a-decimal-point
title: Number fields read a typed comma as a decimal point
summary: "Typing 1,440 litres in a decimal field (milk log, prices) saves 1.44, because each keystroke turns the comma into a point before the rest is typed. In Mexico the comma separates thousands, so it should be ignored."
verifiedAt: 2026-12-29
---

# Number fields read a typed comma as a decimal point

## Problem

In a decimal field, typing `1,440` saves 1.44. `sanitizeNumber` (`app/web/src/ui/sanitize.ts`) runs on
every keystroke. At `1,` the comma isn't yet followed by three digits, so the second `replace` turns it
into a point. The next keys then become decimals, and they are cut to the field's `decimals`. This was
found by the onboarding worker on 2026-12-29.

It affects every `NumberField` with `decimals > 0`, which includes the milk logs (`HerdLogFields.tsx`,
`CowsTab.tsx`, `CowProduction.tsx`), the milk prices (`PricesPage.tsx`), `AnimalForm.tsx`,
`PregnancyFlow.tsx` and `DietFields.tsx`. A herd's tank total can be in the thousands, so a 1,440-litre day
gets stored as 1.44 without anyone noticing.

## Why

Wrong milk totals corrupt the dashboard, the KPI trends and the price math. The person entering them
sees nothing wrong until a report looks off.

## What it touches

- `app/web/src/ui/sanitize.ts`: `sanitizeNumber`.
- `app/web/src/ui/sanitize.test.ts`.
- `app/web/src/ui/TextField.test.tsx`: the keystroke-by-keystroke test.

## Approach

es-MX writes decimals with a point and groups thousands with a comma. So **a comma is always a
thousands separator and is dropped**, and only `.` starts the decimals.

**Assumed (planner, 2026-12-29):** nobody in Mexico types `12,5` to mean 12.5. If someone does, they
get 125, which is visible on screen as they type, unlike today's silent 1.44.

Tests:
- type `1,440` one character at a time, and the value is `1440`;
- `1,440.5` gives `1440.5`;
- `12.5` stays `12.5`;
- a pasted `1,440` gives `1440`;
- integer fields are unchanged, except a pasted `12,5` (see Build notes).

## Effort

S. One function and its tests.

## Acceptance

- [x] Typing `1,440` key by key in a decimal field gives 1440. A test covers it in `TextField.test.tsx`.
- [x] `1,440.5` gives 1440.5, and `12.5` stays 12.5. Unit tests in `sanitize.test.ts`.
- [x] CI is green.
- [x] Typing `1440` shows `1,440` and saves 1440; the caret stays put when the commas move.

## Verify

- `grep -n "replace(/,/g" app/web/src/ui/sanitize.ts`: no match once fixed (it matched while the bug was there).

## Build notes (2026-12-29)

- Premise confirmed: typing `1,440` key by key gave `1.44`; pasting it already gave `1440`.
- `NumberField` is the only caller of `sanitizeNumber`, so the one-line fix covers every field listed.
- The old unit test expected `12,5` to give `12.5`; it now expects `125`, per the assumption above.
- Assumed: whole-number fields follow the same rule, so a pasted `12,5` gives 125 there (it gave 12).
- Founder, 2026-12-29: the field adds the thousands commas while typing (`1440` shows `1,440`), the
  plain number is what gets saved, and `.` is always the decimal point. `NumberField` does both.
- `/tu-rancho` had its own workaround that kept the raw text and read `180,5` as 180.5. It now uses
  `NumberField`, so the amount on screen is always the amount saved.
- Values already saved wrong are not corrected; this only stops new ones.
