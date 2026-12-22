---
id: milk-price-log-record-and-edit-the-price-per-litre
title: Milk price log: record and edit the price per litre
summary: "Ranchers log what they're paid per litre over time, as in the FlutterFlow app; imported MilkPrices already sit in milk_prices with no API or screen."
verifiedAt: 2026-12-22
---


# Milk price log: record and edit the price per litre

## Problem

Ranchers recorded what they're paid per litre in the old FlutterFlow app (`milk_price_log_history`, `docs/spikes/flutterflow-audit.md` line 44). The table `milk_prices` exists (`app/api/smartbell/models/milk.py` `MilkPrice`: `effective_on`, `price_per_liter`, unique per ranch and date), and the legacy import fills it. But no route or screen reads or writes it (checked: no `price` in `routes/milk.py`, and no web file references it).

## Why

Money KPIs ("leche vendida", the loss insight in the audit line 191) need a price over time. Imported ranchers lose a feature they had. This finishes the milk section (`/leche`).

## What it touches

- `app/api/smartbell/routes/milk.py`: new `GET/POST /api/milk/prices`, `PATCH/DELETE /api/milk/prices/{id}`.
- `app/api/smartbell/services/milk.py`: list (newest first), upsert by `effective_on`, edit, delete; plus `price_on(day)` = the latest price on or before the day, for later KPIs.
- `app/api/smartbell/schemas/milk.py`: `MilkPriceIn` / `MilkPriceOut`.
- `app/api/tests/`: a new `test_milk_prices.py`.
- `app/web/src/features/milk/`: a new `PricesPage.tsx` at `/leche/precios` (in `paths.ts`, next to `TANK_LOG_PATH`), and a "Precio de la leche" summary on `MilkPage.tsx` showing the current price with a link to the list.
- `app/web/src/features/milk/api.ts`, `app/web/src/api/schema.d.ts` (regenerated), and the `es-MX.json` / `en.json` locales.
- No migration: the table and constraints already exist.

## Approach

- **Permission:** read and write gated by `FINANCES` ("Ingresos y egresos"), since price is money. A role without it doesn't see the summary on `/leche`. Assumed (planner, 2026-12-22).
- **List:** newest first, each row shows date and `$X.XX /L` in MXN with es-MX formatting. Add uses a bottom sheet (date defaulting to the ranch's today, price), following the existing milk bottom-sheet/edit patterns (`TankLogPage.tsx`). Edit and delete come from the row menu, with a confirm on delete, as in `TankLogPage`. No native dropdowns.
- **Rules:** price ≥ 0 with at most 2 decimals. A date can't be after the ranch's today (reuse the milk `date_in_future` error). Adding a price for a date that already has one updates it (upsert), as herd logs do.
- **Writes:** online only for this card (not queued offline). Show the standard offline disabled state.
- **History:** each write adds a History entry ("Registró el precio de la leche …"), if the history service makes that a one-liner. Otherwise skip it and note that. Skipped: see Decisions.
- **Out of scope:** money KPIs that use the price, the loss insight, and currency other than MXN.

## Decisions

Assumed (builder, 2026-12-22):

- **No History entry.** It is not a one-liner (a new key, template and refs fields), and Historial is
  open to `USERS_VIEW`, which a técnico has: an entry with the price would show it to roles without
  `FINANCES`.
- **An edit can also move the date.** Moving onto a day that has another price is refused (409
  `price_date_taken`), because it would silently drop one of the two. Adding on such a day updates it.
- **Someone without `FINANCES` who types `/leche/precios`** is sent back to `/leche`.
- **"Current price"** is the latest one on or before today, so an imported future price doesn't count yet.
- **The list has no date filter** (unlike the tank log): prices change a few times a year.
- **Offline:** the shared disabled state comes with PR #88. Until it merges, this card carries the same
  `useOnline` hook and `disabledReason` on `DataTable` actions, and its own `milk.price.needsSignal` copy.

## Effort

S. One small CRUD over an existing table, plus one list screen copied from the tank log pattern.

## Acceptance

- [x] API tests: CRUD, upsert on the same date, future date refused, negative refused, a role without FINANCES gets 403, `price_on(day)` picks the latest on or before.
- [x] Imported prices show on `/leche/precios` for an imported ranch (fixture or test data).
- [ ] An owner adds, edits and deletes a price on a 375 px screen. The current price shows on `/leche`. (human)
- [ ] A técnico de campo doesn't see the price summary. (human)
- [x] Tests for the new code pass in CI.

## Verify

- `grep -n "class MilkPrice" -A14 app/api/smartbell/models/milk.py`: are the columns unchanged?
- `grep -n "FINANCES" app/api/smartbell/security/permissions.py`: which presets have it?
