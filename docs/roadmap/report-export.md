---
id: report-export
title: Report export: PDF and XLS
summary: Download the Básico report for a period as PDF (with charts) and XLS, with a history entry. Deferred: marked 'Futuro' or not in Smartbell 4.0.
verifiedAt: 2026-12-22
---

# Report export: PDF and XLS

## Problem

Farmers share monthly reports with vets and accountants.

## Why

Matches the design's download action.

**Depends on:** `kpi-engine` (built). `reports-overview` is not built and is not needed: this card is the server side, and that card draws the button and format modal that call it.

## What it touches

- `app/api/smartbell/services/report_export.py`: draws a `BasicReport` as PDF (reportlab, with charts) and XLSX (openpyxl). The `smartbell/reports/` package this spec first named never existed (see `kpi-engine`).
- `app/api/smartbell/i18n/reports_es.py`: the files' shared Spanish words (KPI labels are in `sections`, in the service).
- `app/api/smartbell/routes/reports.py`: `GET /api/reports/basic/export?format=pdf|xls&start&end&category`, same defaults and limits as `GET /api/reports/basic`.
- History: `HistoryKey.REPORT_DOWNLOADED` (De Reportes) and a `period` ref. No migration: `event_key` is a plain string and the category was already allowed.
- Web: only the regenerated API types, the entry's name and "De Reportes" in the Historial filter.
- Tests: `app/api/tests/test_report_export.py`, `tests/test_history.py`.

**Figma:** [W 1091-41926](https://www.figma.com/design/6UCRP77ZAdWb1ut1A91yJX/x?node-id=1091-41926)
**Inventory:** alerts-dashboard-reports.md §3.4 spec 1091:41924 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Contents per spec 1091:41924 (header, 1st and 2nd sections). CSV optional. History: "Descargó el reporte general del periodo…".

Decided while building:

- PDF library is reportlab, not WeasyPrint: pure Python, so no system packages in the image or on a Mac (planner, 2026-12-22).
- Downloading takes `REPORTS_EXPORT`, which already exists: domain-model §7.8 denies "Reportes personalizados imprimir / descargar" to Técnico de campo, read here as covering the Básico report too (planner agreed, 2026-12-22).
- Server only; the "Descargar mi reporte" button and modal belong to `reports-overview` (planner, 2026-12-22).
- Assumed (builder, 2026-12-22): a third section, "Salud y hato", holds the Básico KPIs the spec's two sections leave out. The header adds Toros, and its DEL is of the report's category (empty for heifers and bulls). Each row also shows the previous period, the change and the band.
- Assumed (builder, 2026-12-22): "Gestaciones estimadas / diagnosticadas" reads "Diagnósticos de gestación estimados / realizados", because the KPI counts negative checks too.
- Assumed (builder, 2026-12-22): reproductive culls show as a count and as a % of all culls. Culls nobody was asked about count in that total, so the % can read low; when none was asked it says "Sin datos". Labels name no animal kind, since the category can be heifers or bulls; DIM reads DEL.
- Assumed (builder, 2026-12-22): `format=xls` gives an `.xlsx` file, named `reporte-<rancho>-<inicio>-a-<fin>`. No CSV. The entry is written when the file is made, so each download is one entry.

## Effort

S.

## Acceptance

- [x] PDF and XLS download for a period and contain every Básico KPI.
- [x] A history entry is written.
- [x] Tests for the new code pass in CI.
