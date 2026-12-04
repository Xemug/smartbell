---
id: calendar-picker-steady-size-and-year-navigation
title: Calendar picker: steady size and year navigation
summary: "ui/Calendar (DateField, DateRangeField, every date picker): keep the popover a constant size (always 6 week rows) so it doesn't jump between months, and add a year (and month) selector in the header so birth dates years back are quick to pick. Seen on /vacas/nueva Fecha de nacimiento at 375px."
---

# Calendar picker: steady size and year navigation

## Problem

Every date picker (`DateField`, `DateRangeField`) opens `ui/Calendar`, which drew only the
weeks a month needs: four, five or six rows. Stepping months made the popover grow and shrink
under the thumb. Its only navigation was one-month arrows, so a birth date five years back on
/vacas/nueva (Fecha de nacimiento, seen at 375px) took sixty taps, or typing the date by hand.

## Why

Registering animals (birth dates years back) and backdating events are core flows for a
farmer on a phone. A jumping popover and arrow-only navigation make the most common historic
date the slowest one to pick.

## What it touches

- `app/web/src/ui/Calendar.tsx`: the only change; both fields render through it.
- `app/web/src/ui/DateField.test.tsx`: new "Calendar header and size" tests.
- No API, data or copy changes: the selectors' labels ("Elegir el mes", "Elegir el año") and
  month names come from react-day-picker's `es` / `enUS` locales.

## Approach

Use react-day-picker 10's built-ins rather than custom components:

- `fixedWeeks` (with the existing `showOutsideDays`): always six week rows.
- `captionLayout="dropdown"`: month and year are native `<select>`s laid invisibly over the
  styled caption, so phones get the system picker wheel. `reverseYears` lists newest first.
- `navLayout="around"`: the arrows stay, and tab order runs previous → month → year → next.
- Year range: from `minDate` (else 30 years back) to `maxDate` (else 10 years ahead). The
  library's own default would have ended the list at this year, blocking future dates on
  fields without a `maxDate`. A default bound stretches to cover the month on show (an older
  typed date stays reachable) and a lone limit on the other side (the range never inverts).
  Months and years outside the limits are disabled or left out.

Assumptions (no ambiguity worth escalating): 30 years back covers any living animal; every
product call site sets `maxDate="today"` (only the /dev-ui "Sin límite" demo has none), so the
ahead bound only matters for future fields.
Out of scope: a dedicated year-grid view, changing typed-date entry.

## Effort

S: one shared component, library features already present; tests in the existing suite.

## Acceptance

- [x] The calendar always shows six week rows, so its size does not change between months
      (`DateField.test.tsx` "draws six week rows whatever the month").
- [x] The header has month and year selectors; picking a year and month jumps there and a day
      can be picked (`"jumps years back with the year selector…"`).
- [x] Years and months past `maxDate` / before `minDate` are not offered or are disabled.
- [x] CI green on the PR.
- [ ] On a 375px phone, /vacas/nueva Fecha de nacimiento: the popover stays the same size while
      stepping months, and choosing a year a few back takes two picks (human)

## Verify

`grep -n "fixedWeeks\|captionLayout" app/web/src/ui/Calendar.tsx` should still find both, and
`cd app/web && npx vitest run src/ui/DateField.test.tsx` should pass.
