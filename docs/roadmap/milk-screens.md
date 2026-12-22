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

- **Reworked 2026-12-20 after the founder reviewed PR #79** against the shipped FlutterFlow app. Their decisions: the herd log is three separate totals; milk is its own section, reached from the production KPI rather than from inside Reportes; the second category is labelled "Vaquillas"; everything ships in #79. Logging individual cows stays optional: when farmers do it, the app can draw each cow's milking curve. Integrating milk meters is a separate backlog card (the planner made it).
- **Route:** the milk section is at `/leche` (tab in `?registro=individual`), and the tank log is at `/leche/registros`. `/reportes` shows the milk production KPI, which opens `/leche`, until `dashboard` builds its board there. The Reportes tab stays lit inside `/leche` (`NavItem.sections`). *Assumed (planner, 2026-12-20)* for the Reportes tab being built.
- **Herd log by destination (API, migration 0016):** `milk_herd_logs` gains `tanque_liters`, `becerras_liters` and `antibioticos_liters`. `total_liters` stays as their sum (a database check enforces it). Every existing log, the 615 imported legacy rows on staging included, is backfilled as all tank, so history and KPIs read the same as before. `POST /milk/herd-logs` takes `by_destination`; the old `{total_liters}` body is still accepted as all tank, so writes queued offline by older clients still replay. Summary buckets add `herd_by_destination` and `avg_daily_by_destination`, and `latest` adds `tank_liters` and `tank_liters_per_cow`. The legacy importer now keeps the old app's split (`milk` / `milkHeifers` / `milkAntibiotics`) instead of summing it.
- *Assumed (planner, 2026-12-20):* "lts/día por vaca" and the production figures use the sum of the three destinations (the milk produced); "leche vendida" and any price math use TANQUE only. The milk screen's KPI shows both: litres per cow in the tank, and litres per cow produced. The Reportes KPI shows produced.
- **Writes** go through `features/milk/useQueuedWrite.ts`: `useQueuedWrite('milkHerdLog' | 'milkCowLogs')`, a plain `useMutation` that adds client UUIDs. `queue-event-writes-offline` swaps it for the real queue by import. There is no offline logic here (planner's instruction). The herd body is now `{date?, by_destination}`.
- **Chart** (`ProductionChart.tsx`, Recharts `LineChart`): one line per destination, coloured as in the shipped app (Tanque success green, Vaquillas info blue, Antibióticos error red), with a legend and the y-axis labelled "lts". Each point is the average litres per logged day in its bucket. Periods: week = a day per point (Lun…Dom); month = this Monday-start week and the 3 before it (Sem 1…Sem 4); quarter, semester and year = calendar months.
- **Registro global:** the KPI, three fields (Tanque / Vaquillas / Antibióticos, in lts), the button "Registrar mi producción de hoy", and a link to the tank log. When today already has a log, the form says saving again replaces the day. Litres over the API limits (99,999,999 for the herd, 999 per cow) are flagged on the field and the save waits.
- **Registros de leche en tanque** (`/leche/registros`, uikit S2): filters for the last 7, 30 and 90 days; columns Fecha / Tanque / Vaquillas / Antib. (two-digit years, so it fits a 360px phone); edit (the three fields, re-posts the day); delete (confirms first, then calls `DELETE /milk/herd-logs/{date}`); and "Agregar registro de leche" for any day up to today. Adding to a day that already has a log warns that it replaces it.
- **Registro individual** (quick daily pass): a card for each active cow with `lactation_state = LACTANDO` that has no log today. Only filled cards are saved, and saved cows move to "Registradas hoy", where each can be edited. *Assumed:* here the destination is ANTIBIOTICOS while the cow is in withdrawal and TANQUE otherwise, with no picker. The explicit destination choice is on the cow's profile.
- **Cow profile, Producción tab** (`CowProduction.tsx`): her milking curve (default: the current lactation, a point per lactation week; or the last 30 days, a point per day), the form "Registrar producción de la vaca" (destination radios, date, litres), and her logs, each with edit and delete. The form sends only the destination it sets, with `replace_day: false`, so her others stay as they are. New API endpoints: `GET /milk/cows/{id}/logs` (last 30 days by default) and `DELETE /milk/cow-logs/{id}/{date}/{destination}`. Withdrawal warnings show as snackbars here too.
- *Assumed (builder, 2026-12-20):* staging's 615 imported herd days stay all tank, as 0016 left them (the planner's instruction: history doesn't change). A fresh import of the same legacy data would now keep the old app's split, so its tank figures would differ from staging's. Re-importing a ranch is not planned.
- **For `queue-event-writes-offline`** (solved by `per-destination-cow-milk-log-writes-safe-offline-replay`: the profile now posts one destination with `replace_day: false`)**:** the profile's write reads the cow's day and then posts the whole day, because a cow-logs POST replaces her day. Online this is safe. A queued body, though, is a snapshot from when it was queued, and its ids are new, so on replay it would overwrite her day, including a destination another device logged meanwhile. The queue card should either re-read the day at send time or add a per-destination write endpoint.
- **Herd totals:** each destination is at most 99,999,999 lts, and so is their sum (the stored total's column). Both the API (422) and the form refuse more.
- **Snackbar copy fixed:** "Producción de la vaca {id} registrada" / "Producción de {n} vacas registrada".
- **Lactating cows** are read from `/api/animals?kind=VACA` in pages of 100 and filtered on the client, because the list API has no lactation filter.

## Effort

M.

## Acceptance

- [ ] The herd log saves three totals (Tanque / Vaquillas / Antibióticos). They show in "Registros de leche en tanque" with add, edit and delete. Per-cow logs save from the daily pass and from the cow profile, where each one can be edited and deleted.
- [ ] The chart draws one line per destination. Reportes shows the milk KPI, which opens `/leche`. The golden path logs milk after calving.
- [ ] The chart switches between week, month and quarter.
- [ ] Matches V 3269-9429 and V 3274-587, and the shipped app's Producción screens (human).
- [ ] Tests for the new code pass in CI.
