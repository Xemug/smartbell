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

Follow the Material Design 2 mobile calendar picker (m2.material.io/components/date-pickers,
"Mobile pickers"). The founder rejected a first cut with native month and year dropdowns as clunky.

- Header row: "mes año ▾" on the left, ‹ › month arrows on the right. No month selector.
- Tapping the header swaps the days for a year grid: 3 columns, oldest first, opened scrolled to
  and focused on the shown year. The shown year is a filled pill and the current year is in the
  accent colour. Picking one returns to the days, same month in that year (clamped to the limits).
- Days: `fixedWeeks` (always six rows), single-letter weekday initials, today outlined, the
  picked day filled. The year grid has the same footprint, so the popover never changes size.
- `ui/Calendar` owns the shown month and the view; react-day-picker 10 renders only the day grid
  (`hideNavigation`, caption hidden) and still owns its keyboard model.
- Year range: from `minDate` (else 30 years back) to `maxDate` (else 10 years ahead). A default
  bound stretches to cover the month on show (an older typed date stays reachable) and a lone
  limit on the other side (the range never inverts).

Assumptions: 30 years back covers any living animal. Every product call site sets
`maxDate="today"` (only the /dev/ui "Sin límite" demo has none). M2's modal header (big selected
date) and Cancel/OK buttons are left out: the popover hangs off a field that already shows the
date, and tapping a day still picks and closes. Out of scope: changing typed-date entry.

## Effort

S: one shared component, library features already present; tests in the existing suite.

## Acceptance

- [x] The calendar always shows six week rows and the year grid takes the same space, so the
      popover does not change size (`DateField.test.tsx` "draws six week rows whatever the month").
- [x] Tapping "mes año ▾" opens a year grid; picking a year returns to that month in that year and
      a day can be picked. There are no dropdowns ("opens a year grid from the header…").
- [x] Years and months past `maxDate` / before `minDate` are not offered; the arrows stop there.
- [x] CI green on the PR.
- [x] On a 375px phone, /vacas/nueva Fecha de nacimiento looks like the M2 mobile calendar, stays
      one size, and a birth year a few back takes two taps (human)

## Verify

`grep -n "fixedWeeks\|YearGrid" app/web/src/ui/Calendar.tsx` should still find both, and
`cd app/web && npx vitest run src/ui/DateField.test.tsx` should pass.
