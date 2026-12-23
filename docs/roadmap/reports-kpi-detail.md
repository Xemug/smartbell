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

`app/web/src/features/reports/detail/*` (Recharts line/bar, Gauge component).

**Figma:** [R 1-123396](https://www.figma.com/design/nUJCa7ZxyUPwr3J6sxato1/x?node-id=1-123396), [R 1-123548](https://www.figma.com/design/nUJCa7ZxyUPwr3J6sxato1/x?node-id=1-123548), [R 1-123848](https://www.figma.com/design/nUJCa7ZxyUPwr3J6sxato1/x?node-id=1-123848), [W 1091-41926](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=1091-41926)
**Inventory:** alerts-dashboard-reports.md 1.8–1.9, §3.4; 2019 reference: `legacy-2019-web.md` §3.1 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route.
Per alerts-dashboard-reports.md 1.8–1.9 detail frames and §3.4. Services-per-conception uses a count gauge, not the % gauge (design bug). Calving interval toggle Días/Meses; age at first calving Meses/Años. Built already in `reports-overview` (`MeasureDialog.tsx`): the distribution table and cow list of services per conception and days to first service, and the DEL ranges. The founder's 2019 screen (2026-12-22) also gives the services-per-conception gauge its ticks, 2 / 1.8 / 1.7 / 1.6 from Malo to Excelente, which `domain/bands.py` was waiting for. Coaching copy keyed to band in the es-MX catalog.

## Effort

M.

## Acceptance

- [ ] Each Básico KPI has a detail screen with chart, gauge and copy.
- [ ] Distribution rows open the matching cow list.
- [ ] Matches R 1-123396 and R 1-123548 (human).
- [ ] Tests for the new code pass in CI.
