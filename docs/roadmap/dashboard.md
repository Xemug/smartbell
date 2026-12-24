---
id: dashboard
title: Inicio, the 'General' dashboard (V4)
summary: The V4 General view as the app's home (Inicio): Vacas / Vaquillas / Toros counters, Días abiertos and DEL cards, heat watch split into A revisar hoy / Para seguimiento, sick, pregnancy follow-up toward calving, a herd-distribution donut on web, and litres per cow per day, each opening its animals in a dialog; Expandido/Avanzado as fake doors.
verifiedAt: 2026-12-23
---

# Inicio, the 'General' dashboard (V4)

## Problem

The home screen must answer "what needs attention today" at a glance.

## Why

First screen after onboarding; ties alerts and registry together.

**Depends on:** `alert-engine`, `animal-lists`, `milk-api`.

**Note (from `milk-screens`, 2026-12-20):** `/reportes` currently shows only the milk production KPI (`features/reports/ReportsPage.tsx`), which opens the milk section at `/leche`. This card replaces that page with the board and keeps the milk KPI linking to `/leche`. Litres per cow are the sum of all three destinations; "leche vendida" is TANQUE only (planner, 2026-12-20).

**Note (from `reports-overview`, 2026-12-22):** `/reportes` now also holds the Básicos / Avanzados report (`features/reports/overview/ReportOverview.tsx`) under the milk KPI. Give the board and the report each their place there; don't drop the report with the old page.

## What it touches

One aggregate endpoint: a new `app/api/smartbell/routes/dashboard.py` with its service in `app/api/smartbell/services/` (reuse `projection.py`; `herd_counts.py` leaves out semen-only bulls, so the counters don't use it). Web: `app/web/src/features/dashboard/*`, mounted on `/` by `HomePage.tsx`; the tabs in `app/web/src/app/navigation.ts`. `/reportes` keeps the report as `reports-overview` built it.

**Figma:** [V 3259-9504](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3259-9504), [V 3633-1096](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3633-1096)
**Inventory:** v4-reports.md §1.1, §3; 2019 reference: `legacy-2019-web.md` §1, Founder decisions (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route. Smartbell 4.0 (V links) supersedes the older Mobile/Web frames where both exist; see `docs/reconciliation-v4.md` §2.
Per v4-reports.md §1.1 and §3. Formulas in the KPI table there. Expandido/Avanzado open the fake-door modal. Counters drill into the animal list with preset filters.

**Founder decisions (2026-11-26).** These settle the v3→v4 conflicts in v4-reports.md §3. Where they disagree with a frame, they win over the frame.

1. **Keep the heat split.** The heat tile shows two counts: **"A revisar hoy"** and **"Para seguimiento"**. Both count cows whose expected-heat window includes today. "A revisar hoy" is the first expected heat since her last calving. "Para seguimiento" is the second or a later cycle, meaning she has already gone through at least one expected heat with no service recorded. This is the 2019 rule (`mixins/heats.js` and `HomeFullCard.vue` in the recovered app). It takes cycle length and window from `RanchSettings` (`heat_cycle_days`, `heat_window_days`), not the 2019 hard-coded 21 ± 3 days. Each count drills into its own list, and the two together equal the old single "Vacas a observar celos" count. If v4 has no two-part tile, add the second count to the V 3259-9504 heat row in the same style.
2. **"Seguimiento preñez" follows confirmed pregnant cows toward calving.** It is not a count of cows due for a pregnancy check. It counts cows with a confirmed pregnancy (`repro_state` GESTANTE or SECA, i.e. `pregnancy_confirmed_date` is set). Its purpose is to help the farmer give each cow proper attention and care in the days around calving. The drill-down list:
   - is sorted by `expected_calving_date`, soonest first;
   - shows days left to calving;
   - highlights cows whose calving window (`calving_window()` in `app/api/smartbell/domain/repro.py`, domain-model §3.5) includes today;
   - keeps the "Siguientes partos entre" range filter from alerts-dashboard-reports.md (Preñadas list).
3. **Keep the "Distribución del hato" donut, on web (≥960px) only.** Lay it out from W 1091-41524 (alerts-dashboard-reports.md §1.2). The slices split the cows in the selected category by reproductive state:
   - **Preñadas**: GESTANTE + SECA.
   - **Con servicio**: SERVIDA.
   - **Abiertas**: ABIERTA + RECIEN_PARIDA.

   The slices add up to the total in the centre. **Enfermas** is a legend line with a count, not a slice, because a sick cow already sits in one of the three slices. "Ver más" and each legend line drill into the animal list with that filter.

**Founder decisions (2026-12-23, after testing).** These win over everything else here, the notes above included.

1. **The dashboard is home.** It is the first screen after opening the app, at `/`, for action today. Reportes is for analysis and goes back to what it was, with no board on top.
2. **Tabs, on both layouts: Inicio, Tareas, Vacas, Grupos, Reportes.** Tareas moved to `/tareas`. Ranchos is only in the avatar menu ("Mis ranchos").
3. **What a count opens is a dialog over the board**, never the Vacas tab: the filtered list lost the reader, and the bulls' list had no way back.

Following from those (assumed by the builder):

- Usuarios left the web tabs too: it was an unbuilt duplicate of "Administrar usuarios" in the avatar menu. `/ranchos` and `/usuarios` lead to the avatar menu's pages.
- The bulls' counter, "Ver lista de…", and the donut's lines and "Ver más" open dialogs too.
- The open dialog is in the address (`?ver=`), so the back arrow or the browser's Back from an animal's profile finds the same list open.
- Milk still opens `/leche`, its own section (founder, 2026-12-20). Its back arrow returns to whichever screen opened it.
- Reportes keeps one gain: its Días abiertos card opens its cows by range.

## Decided while building (assumed by the builder)

The first two were agreed with the planner on 2026-12-22; the rest are the builder's. None comes from the founder, who can overturn any of them when testing.

- **Counters.** Vacas and Vaquillas choose the board's category, kept in the address (`?animales=`). Toros opens the bulls: they have no heats or pregnancies, so no board.
- **Served cows' day-21 return-to-heat watch is in Tareas, not in the heat tile.** The tile counts cows with no service pending (`Projection.next_heat`). A served cow is watched through the alert engine's task.
- **First or later cycle.** For a cow, first is the window one cycle after her last calving; a heat seen up to about half a cycle after calving moves that window but it still counts as the first. For a heifer, it is the first window once her heat alerts start; heats seen before that age only set the day. A cow with no calving date has no first heat to count from, so she goes in "Para seguimiento".
- **Preñadas** go by `repro_state` GESTANTE or SECA, not `pregnancy_confirmed_date`: a cow registered as already dry has no such date. With no expected date she is listed last.
- **Abiertas** are every animal that is neither Preñada nor Con servicio, so the slices always add up. For heifers that includes the VAQUILLA state.
- **Toros** counts semen-only bulls too, because its list shows them.
- **The animal list's** Estado filter has "Preñadas y secas" and "Vacías y recién paridas", the donut's groups.
- **Días abiertos and DEL** are the report engine's numbers for today, and say their date. Días abiertos now opens its cows by range, as DEL does. Heifers have neither, so they show a dash.
- **Expandido / Avanzado** taps are counted under the existing `REPORTES` fake-door feature; the WhatsApp message names the view. No new enum value or migration.

## Effort

M.

## Acceptance

- [x] Tile counts match the fixture herd's projections (API test).
- [x] The heat tile shows "A revisar hoy" and "Para seguimiento". The API test has a cow on her first post-calving cycle in the first count and a cow on her second cycle in the second, and the two counts sum to the cows whose expected-heat window includes today.
- [x] "Seguimiento preñez" counts only cows with a confirmed pregnancy. Its list is sorted by expected calving date, shows days to calving, and highlights cows inside their calving window (API and component tests).
- [x] At ≥960px the herd donut shows Preñadas / Con servicio / Abiertas, which sum to the centre total, with Enfermas as a legend count. Below 960px the donut is not rendered.
- [x] On a phone and on a desktop browser, the heat split, the pregnancy follow-up list and the web donut look right and their counts match the lists they open (human: tested and approved 2026-12-23).
- [x] Each tile opens a list whose count equals the tile, in a dialog over the board (milk opens its section).
- [x] The app opens on the dashboard; the tabs are Inicio, Tareas, Vacas, Grupos, Reportes; Reportes has no board.
- [x] Back from an animal opened on the board returns to the board with the same list open.
- [x] Matches M 1725-93380 and W 1091-41524 (human: tested and approved 2026-12-23, with the founder's navigation changes above).
- [x] Tests for the new code pass in CI.
