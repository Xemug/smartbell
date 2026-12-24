---
id: reports-kpi-detail
title: Report KPI detail screens
summary: Per-KPI detail: change over period, trend chart, Malo→Excelente gauge, coaching copy, distribution table that drills to a cow list. Deferred: marked 'Futuro' or not in Smartbell 4.0.
verifiedAt: 2026-12-23
---

# Report KPI detail screens

## Problem

A number alone doesn't tell the farmer what to do; the detail screens explain and point to cows.

## Why

Completes the reports experience.

**Depends on:** `reports-overview`.

**Note (planner, 2026-12-23):** `reports-overview` shipped (PR #95). Build the detail from its `KpiCard.tsx` in `app/web/src/features/reports/overview/` and the `/reports/basic` endpoint in `app/api/smartbell/routes/reports.py`, which already returns each KPI's previous-period value. It left the trend chart, the gauge, the band's info dot and the other KPIs' details to this card. For a trend over time, add a series endpoint next to `/reports/basic` rather than calling it once per period. The 2019 app paired each KPI with a trend chart and a bar or percent chart (`docs/design-inventory/legacy-2019-web.md` §3 and its images): use that as reference only, since the R frames win.

## What it touches

- `app/web/src/features/reports/detail/*`: the detail window, its trend chart (Recharts), the gauge and the coaching copy.
- `app/web/src/features/reports/overview/*`: every card opens its detail; `RangeTable.tsx` and `KpiChange.tsx` come out of `MeasureDialog.tsx` and `KpiCard.tsx`, which both windows share. `ReportsPage.tsx` is untouched (`dashboard` changes it at the same time).
- `app/web/src/i18n/locales/*.json`: `reports.detail`.
- `app/api/smartbell/{domain/bands,domain/kpis,services/reports,routes/reports,schemas/reports}.py`: `GET /api/reports/basic/series`, the gauge's edges (`scale`) in `/reports/basic`, and the services-per-conception bands, which the PDF and XLS now show too.
- Tests: `app/web/src/features/reports/overview/reports.test.tsx`, `app/api/tests/test_reports.py`, `app/api/tests/domain/test_kpis.py`, `test_kpi_bands.py`, `app/web/src/features/reports/detail/TrendChart.test.tsx`.

**Figma:** [R 1-123396](https://www.figma.com/design/nUJCa7ZxyUPwr3J6sxato1/x?node-id=1-123396), [R 1-123548](https://www.figma.com/design/nUJCa7ZxyUPwr3J6sxato1/x?node-id=1-123548), [R 1-123848](https://www.figma.com/design/nUJCa7ZxyUPwr3J6sxato1/x?node-id=1-123848), [W 1091-41926](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=1091-41926)
**Inventory:** alerts-dashboard-reports.md 1.8–1.9, §3.4; 2019 reference: `legacy-2019-web.md` §3.1 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route.
Per alerts-dashboard-reports.md 1.8–1.9 detail frames and §3.4. Services-per-conception uses a count gauge, not the % gauge (design bug). Calving interval toggle Días/Meses; age at first calving Meses/Años. Built already in `reports-overview` (`MeasureDialog.tsx`): the distribution table and cow list of services per conception and days to first service, and the DEL ranges. The founder's 2019 screen (2026-12-22) also gives the services-per-conception gauge its ticks, 2 / 1.8 / 1.7 / 1.6 from Malo to Excelente, which `domain/bands.py` was waiting for. Coaching copy keyed to band in the es-MX catalog.

Decided while building (assumed by the builder, 2026-12-23):

- The linked R frames are the overview, not the details. The details follow the web popovers they open (W `1129:42798`, `1138:43008`, `1148:43596`, `1148:42886`) and M `2361:176082`.
- The detail is a window over the report at both widths, as those frames draw it. The category's colour is a band along its top, not a filled title bar, which the shared `Modal` doesn't have.
- The trend runs along the report's period and each point counts its own stretch alone: days up to 14 days, weeks up to 14 weeks, months up to two years, then quarters. A stretch with nothing to measure, or before the ranch had animals, has no dot. When the last point is cut short, the chart says how many days it counts. One answer holds every KPI's trend, so opening one detail saves them all for when there is no signal.
- Only KPIs with a scale have a gauge. A plain count (heats, calvings, culls, days open, DEL) has no Malo or Excelente to show. Heats, diagnoses, services and calvings show their "done of expected" bar instead (W `1148:43596`).
- Services per conception: above 1.8 is Malo, up to 1.8 Aceptable, up to 1.7 Bueno, up to 1.6 Excelente. It is `kpi-engine`'s rule for ticks (the three nearest the good end are the edges), and the frame draws 2.0 as Malo.
- The gauge's bands are equally wide and its ends are open: a value past the end stays at the tip.
- The headline and the last advice follow the band; the middle tip is the KPI's own. The frames' "2% más celos que el rancho promedio de Jalisco" is left out: there are no regional averages.
- A range opens the animals' list over the detail, and closing it comes back. The lactation histogram opens lists too. DEL keeps opening straight on its list (founder, 2026-12-22), with "Ver tendencia" for its chart and copy.
- The band's info dot stays the mark and word the card already shows ("Malo"), since the whole card opens the detail.

## Effort

M.

## Acceptance

- [x] Each Básico KPI has a detail screen with chart, gauge and copy.
- [x] Distribution rows open the matching cow list.
- [ ] Matches R 1-123396 and R 1-123548 (human).
- [x] Tests for the new code pass in CI.
