---
id: milk-screens
title: Milk screens: daily log, per-cow log and production history chart
summary: Registro global (today's herd litres), Registro individual (per-cow litres, cows leave the list once saved), the tank-log history with edit/delete, and the production history chart (bars + trend) by period.
---

# Milk screens: daily log, per-cow log and production history chart

## Problem

Farmers log milk daily; the shipped app's users depend on it.

## Why

Parity with the shipped app, plus the V4 charts.

**Depends on:** `milk-api`, `ui-surfaces-feedback`.

## What it touches

`app/web/src/features/milk/*` (Recharts bar + line).

**Figma:** [V 3269-9429](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3269-9429), [V 3274-587](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3274-587), [V 3274-10634](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3274-10634), [V 3633-1096](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3633-1096), [K 40935-510](https://www.figma.com/design/61o8icnDCev7fz5IN4irtj/x?node-id=40935-510)
**Inventory:** v4-reports.md §1.2–1.6; uikit-product.md S1–S2 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route. Smartbell 4.0 (V links) supersedes the older Mobile/Web frames where both exist; see `docs/reconciliation-v4.md` §2.
Per v4-reports.md §1.2–1.6 and uikit-product.md S1–S2. Fix the garbled snackbar copy. The y-axis is labelled "lts". Period menu: week, month, quarter, semester, year (semester and year reuse the monthly chart).

### As built (groomed 2026-12-20)

Audit: `milk-api` has shipped (`app/api/smartbell/routes/milk.py`, schema in `app/web/src/api/schema.d.ts`), so the premise holds. `app/web/src/features/milk/` did not exist and was created.

- **Route:** `/reportes/leche`, tab in `?registro=individual`. `/reportes` redirects there and the Reportes tab is now built. *Assumed (planner, 2026-12-20).* `dashboard` must take over `/reportes` and link its milk row to `/reportes/leche`.
- **Writes** go through `features/milk/useQueuedWrite.ts`: `useQueuedWrite('milkHerdLog' | 'milkCowLogs')`, a plain `useMutation` that adds client UUIDs. `queue-event-writes-offline` swaps it for the real queue by import. There is no offline logic here (planner's instruction).
- **Chart** (`ProductionChart.tsx`, Recharts `ComposedChart`): the bars are the herd's average litres per logged day in each bucket (`avg_daily_liters`), with the y-axis labelled "lts". The line is the trend: the mean of each bucket and its logged neighbours, drawn smooth with an area fill. The newest bucket is the dark bar. Periods: week = a day per bar (Lun…Dom); month = this Monday-start week and the 3 before it (Sem 1…Sem 4); quarter, semester and year = calendar months (3, 6 or 12). *Assumed:* the Figma leaves what the bars, the line and the dark bar mean unlabelled (v4-reports 1.4).
- **KPI card** shows `latest.liters_per_cow` from `/milk/summary`, or "–" / "Sin registro" when there is none. When today already has a herd log, the field says that saving again replaces its total. Litres over the API limits (99,999,999 for the herd, 999 per cow) are flagged on the field and the save waits.
- **Tank-log history** (uikit S2) sits under the herd card, with filters for the last 7, 30 and 90 days. Edit re-posts the day (the API overwrites it). Delete confirms first, then calls `DELETE /milk/herd-logs/{date}`.
- **Per-cow log:** a card for each active cow with `lactation_state = LACTANDO` that has no log today. Only filled cards are saved; saved cows leave the list for "Registradas hoy", where each cow can be edited (a re-post replaces her day, keeping her other destinations). *Assumed:* the destination is ANTIBIOTICOS while the cow is in withdrawal (`milk_withdrawal_until >= today`) and TANQUE otherwise, with no picker. Any withdrawal warnings in the response show in a snackbar. **Per-cow delete is out of scope:** the API has no endpoint for it.
- **Snackbar copy fixed:** "Producción de la vaca {id} registrada" / "Producción de {n} vacas registrada".
- **Lactating cows** are read from `/api/animals?kind=VACA` in pages of 100 and filtered on the client, because the list API has no lactation filter.

## Effort

M.

## Acceptance

- [ ] Herd and per-cow logs save. Herd logs show in the tank-log history with edit/delete; per-cow logs show under "Registradas hoy" with edit (no per-cow delete API).
- [ ] The chart switches between week, month and quarter.
- [ ] Matches V 3269-9429 and V 3274-587 (human).
- [ ] Tests for the new code pass in CI.
