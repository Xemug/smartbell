---
id: reports-overview
title: Reports tab: Básicos overview
summary: Mobile and web reports overview with period, ranch and category filters, KPI cards with change vs previous period, and Avanzados shown as locked. Deferred: marked 'Futuro' or not in Smartbell 4.0.
verifiedAt: 2026-12-22
---

# Reports tab: Básicos overview

## Problem

Users need the monthly "estado de cuenta" of their herd.

## Why

Entry to KPI detail and exports.

**Depends on:** `kpi-engine`.

## What it touches

- `app/web/src/features/reports/overview/*`: the overview, its filters, the download modal and the locked Avanzados tiles.
- `app/web/src/features/reports/ReportsPage.tsx`: `/reportes` already existed with the milk KPI (`milk-screens`); it keeps it, above the overview.
- `app/web/src/i18n/locales/*.json`: the `reports` copy.
- `app/api/smartbell/{domain/kpis,services/reports,routes/reports,schemas/reports}.py`: `GET /api/reports/basic` (`kpi-engine`) also names the animals behind each distribution, each with her own number, and takes periods of up to seven years. `/export` (`report-export`) is unchanged.
- `app/web/src/i18n/index.ts`, `app/web/src/app/AvatarMenu.tsx`, `app/web/index.html`: the Español / English switch, and no browser translation.
- Tests: `app/web/src/features/reports/overview/reports.test.tsx`, `app/web/src/app/AppShell.test.tsx`, `app/api/tests/test_reports.py`.

**Figma:** [M 2315-175535](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2315-175535), [M 2380-177190](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2380-177190), [M 2334-5855](https://www.figma.com/design/gv5ugNqVKPF8N2Ol5cQCyV/x?node-id=2334-5855), [W 1166-32](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=1166-32), [W 1091-41926](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=1091-41926), [R 1-129207](https://www.figma.com/design/nUJCa7ZxyUPwr3J6sxato1/x?node-id=1-129207), [R 1-122903](https://www.figma.com/design/nUJCa7ZxyUPwr3J6sxato1/x?node-id=1-122903), [R 0-1](https://www.figma.com/design/nUJCa7ZxyUPwr3J6sxato1/x?node-id=0-1)
**Inventory:** alerts-dashboard-reports.md 1.8–1.9; 2019 reference: `legacy-2019-web.md` §3 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route.
Per alerts-dashboard-reports.md 1.8–1.9 and Reports file frames. Period default current month. Avanzados tiles (Finanzas, Genética) render locked with the plan badge.
"Descargar mi reporte" opens the format modal (W `1166:32`: XLS / PDF), which calls `GET /api/reports/basic/export?format=pdf|xls&start&end&category` (built in `report-export`) with the period and category on screen. Show it only to members with `REPORTS_EXPORT`.

Founder's review of the PR (2026-12-22):

- Tapping "Servicios por concepción" or "Días entre parto y primer servicio" opens how many animals fall in each range and which ones, best first, so the most fertile cows and heifers stand out. The range colours follow the KPI's band; services use the founder's 2019 table (1 green, 2 light green, 3-4 amber, 5 or more red).
- DEL moves to the top, right of the milk KPI, and opens the cows by range (0-45 … 150+) with breed, state, DEL and group. It is always today's, for cows, whatever the filters say (assumed: "which cows are where" is a question about now); the download keeps the period's.
- The three lists open in a window that keeps one size whatever the range, with rows per page (10, 25, 50, 100), pages when needed, and rows that scroll under a fixed header. DEL picks its range from a dropdown that says "0-45 días: 2 vacas", because the bare second number on the chips wasn't clear.
- In those lists the state and group are today's, and an animal that has left says "Baja". A cow with two services in the period has two rows and counts once.
- No Toros: every KPI is about heats, pregnancies and calvings.
- A period can be up to seven years long.
- Avanzados tiles open WhatsApp with a message naming the module. The smart ear tags tile is gone until `smart-devices-which-ones-on-the-market-can-smartbell-connect` finds devices with an API.
- "Zeal", "Childbirth" and "OF" were Chrome translating the Spanish page. The account menu now switches to the app's own English (Heat, Calvings, DIM), kept on the device, and the page asks browsers not to translate it. Spanish keeps DEL.

Decided while building (assumed by the builder, 2026-12-22, unless noted):

- The ranch filter is the shell's ranch switcher, which both layouts already show; the page has no second one.
- The period, category and tab live in the address (`?inicio&fin&animales&vista`), so the report survives a reload and the browser's Back. With no period the server picks this month so far, and the field and the download use the dates it answered with.
- Each KPI shows its change against the previous period in words as well as colour ("mejoró" / "empeoró"); a KPI with no good direction shows only the number. The dates compared are named once, on top.
- The frames draw only DEL outside the four categories. "Hato al <día>" holds días abiertos, animals in the system and the lactation histogram, so every engine KPI shows. DIM reads DEL.
- The format modal picks one format (radio, XLS first), not W 1166:32's checkboxes: the endpoint makes one file per call, and each is a history entry.
- No plan data exists yet (`plans-billing` is parked), so the Avanzados tiles are locked for everyone, with a "No incluido en tu plan" badge.
- The trend chart, the gauge, the band's info dot and the other KPIs' details belong to `reports-kpi-detail`.

## Effort

M.

## Acceptance

- [x] Overview shows every Básico KPI from the engine for the selected period at both widths.
- [x] Changing period/category refetches.
- [ ] Matches R 1-129207 and W 1091-41926 (human).
- [x] Tests for the new code pass in CI.
