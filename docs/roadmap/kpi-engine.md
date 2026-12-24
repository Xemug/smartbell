---
id: kpi-engine
title: Report KPI engine (Básico report)
summary: A tested service computing every Básico KPI for a ranch, period and animal category, with previous-period delta and benchmark bands. Deferred: marked 'Futuro' or not in Smartbell 4.0.
---

# Report KPI engine (Básico report)

## Problem

Reports are how the product proves profitability; the formulas are scattered across report specs.

## Why

Report screens and exports become thin renderers.

**Depends on:** `events-api`.

## What it touches

- `app/api/smartbell/domain/kpis.py` (the engine) and `domain/bands.py` (bands, KPI keys): pure, like the repro engine (the import contract forbids I/O in `domain`). The `smartbell/reports/` package this spec first named never existed; the orchestrator agreed this layout (2026-12-02).
- `app/api/smartbell/services/reports.py` loads the herd, events and alert windows; `routes/reports.py` serves `GET /api/reports/basic?start&end&category` (REPORTS_VIEW, every role); `schemas/reports.py`.
- `RemovalPayload` and the Baja body (`POST /animals/{id}/removal`) gain an optional `repro_cull: bool`. A JSON payload field, so no migration. Forms are untouched; a separate card wires the checkbox.
- Tests: `tests/domain/test_kpis.py` (fixture herd, every value hand-computed), `tests/domain/test_kpi_bands.py`, `tests/test_reports.py` (API).

**Figma:** n/a (no UI)
**Inventory:** alerts-dashboard-reports.md §3.4; 2019 reference: `legacy-2019-web.md` §3.1 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Per alerts-dashboard-reports.md §3.4 (each KPI's formula, unit, bands) and spec 1091:41924 contents. Include: confirmed/expected heats, pregnancies, calvings; sick treated/waiting; heat detection efficiency; heats 45–60 DIM; services performed; first-service conception rate; services per conception (+ distribution); calving interval (days, months view); age at first calving; days calving→first service (+ histogram); culled total and for repro problems; lactation-number distribution; DIM; days open. Each returns value, unit, band, previous value, delta %, and drill-down cow IDs. Regional benchmark copy is out of scope (no data).

### Definitions (agreed with the orchestrator 2026-12-02; ⚙ = my assumption, open to change)

- **Period:** both ends included; default the month so far; `end` ≤ today; at most seven years, 2,562 days (founder, 2026-12-22; it was two). The previous period is the same number of days ending the day before. Every KPI reads only events dated up to the period's end, so a past period doesn't change when later events arrive.
- **Category:** VACA (default), VAQUILLA, TORO, by the animal's *current* kind ⚙ (a heifer that calved counts as a cow, including for her first calving). An animal is in a period's herd from its registration (or its earliest backdated event) until its removal. Semen-only bulls are not counted.
- **Esperados** (heats, pregnancy checks, calvings): HEAT / PREGNANCY_CHECK / CALVING alerts whose `window_start` is in the period, one per animal and window however often the alert was regenerated. An alert closed EXPIRED before its window ended (an event moved or cancelled it, or the animal left) is not counted; one the engine expired after its window, unanswered, is a miss and is counted. Windows after an animal left the herd are not counted. Re-checks (PREG_RECHECK) are not counted.
- **Celo confirmados:** observed HEAT events (outcome ≠ NOT_OBSERVED). **Eficiencia** = confirmados ÷ esperados × 100 (can pass 100). **Celo 45–60:** cows whose *first* observed heat after a calving falls in the period at DIM 45–60 inclusive.
- **Preñez diagnósticos:** PREGNANCY_CHECK events that judge a service (re-checks of a known pregnancy excluded). **Servicios realizados:** INSEMINATED heats, shown against confirmed heats.
- **Service outcome:** a service conceives on a positive check, a calving or an abortion; it fails on a negative check or a return to heat. A service counts in the period its outcome is *settled* in. Services declared at registration are not counted, but a service logged on or before the declared date of a cow registered pregnant without one replaces the engine's estimate and counts (as her 1st, conceived on that date). A calving logged on the date already declared at registration is not counted twice. **TCPS** = first services (in the lactation; a heifer's ever) settled in the period that conceived ÷ settled. **Servicios por concepción** = mean service number of the conceptions settled in the period; distribution 1…8, >8 by cow.
- **Partos confirmados:** CALVING events. **Tiempo entre partos:** mean days from the previous calving (logged or declared) for calvings in the period; months = days ÷ 30.44. **Edad primer parto:** first calvings in the period, (calving − birth) ÷ 30.44 in months; years = months ÷ 12. **Días a primer servicio:** first services in the period after a known calving; histogram <70, 70–75, 75–80, 80–90, >90 (each bin includes its low edge, except >90, which starts at 91).
- **Enfermas tratadas:** animals with an ILLNESS or ACCIDENT event in the period; **en espera:** animals still sick at the period's end.
- **Desechadas:** REMOVAL with VENTA_RASTRO or MUERTE in the period. **Por problemas reproductivos:** those with `repro_cull = true`; null with `reason: "sin_datos"` when there were culls and none of them was asked.
- **Herd at the period's end** (folded by the repro engine as of that day): lactation distribution 1…8, 9+; DIM mean over lactating cows with ranges 0-45, 45-60, 60-90, 90-120, 120-150, 150+ (the UI's ranges, §5 q8); days open mean, (conception or end) − last calving.
- **Bands** (§3.4): heat detection <45/45/60/75; TCPS <50/50/55/65 (an edge starts the better band). Where §3.4 gives only ticks, the three ticks nearest the good end are the edges, and an edge is in the better band ⚙: calving interval ≤420 Excelente, ≤435 Bueno, ≤450 Aceptable, else Malo (judged in days); age at first calving ≤24 / ≤25 / ≤26 months; days to first service ≤70 / ≤80 / ≤90. Services per conception ≤1.6 / ≤1.7 / ≤1.8 (added by `reports-kpi-detail` from the founder's 2019 ticks; §3.4's gauge is a paste bug, §5 q5).
- **Delta %** = (value − previous) ÷ previous × 100, null when either is missing or previous is 0; `better` (HIGHER / LOWER) tells the client which way is an improvement.
- **Daily lactating counts:** none of these KPIs need them; if one does later, use `herd_daily_counts` from `track-cows-in-production-over-time`.

## Effort

L.

## Acceptance

- [x] Every KPI in §3.4's Básico list has a test against a fixture with a hand-computed value.
- [x] Changing the period changes values and deltas correctly.
- [x] Bands map values to Malo/Aceptable/Bueno/Excelente per §3.4.
- [ ] Tests for the new code pass in CI.
