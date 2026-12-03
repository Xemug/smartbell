---
id: tasks-engine
title: Tasks engine: manual and automatic tasks with priority
summary: Task API and generator: manual tasks (name, date, frequency, animal, assignee, notes), automatic tasks generated from alerts and onboarding/promo rules, completion that records the linked event, and the V4 display priority.
---

# Tasks engine: manual and automatic tasks with priority

## Problem

V4 and the shipped app make tasks the daily driver, replacing the alert list and reminders.

## Why

Home, onboarding and every automatic prompt (heat, pregnancy, dry-off, calving, diet) are tasks.

**Depends on:** `alert-engine`.

## What it touches

`app/api/smartbell/routes/tasks.py` (the spec first said `api/tasks.py`; routes live in `routes/`), `app/api/smartbell/schemas/tasks.py`, `app/api/smartbell/services/tasks.py` (onboarding/promo rules, manual tasks, completion, priority), `app/api/smartbell/services/alert_sync.py` (the alert → task upsert, next to `close_tasks`, so the alert syncs can call it without an import cycle), `jobs/daily.py`, tests (`tests/test_tasks.py`).

**Audit (2026-12-02):** the `Task` model, its enums and the partial unique index on open `alert_id` already shipped with `alert-engine` (migration 0002), as did `close_tasks` (alert closes → task closes). Only migration 0012 (`tasks.recurrence_day`, after #55's 0011) is new. Before this card, nothing created alert tasks or exposed a task API.

**Figma:** n/a (no UI)
**Inventory:** domain-model.md §7.2; v4-onboarding-dashboard-tasks.md §3 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Per domain-model.md §7.2 and v4-onboarding-dashboard-tasks.md §3.1–3.4. Each open Alert has exactly one OPEN automatic task (idempotent upsert keyed by alert id); closing the alert closes the task and vice versa. Onboarding and promo rules: ONBOARDING_TUTORIAL, REGISTER_ANIMALS (until registered ≥ declared or a membership exists), BUY_PLAN, FIRST_EVENT. Manual tasks: frequency ONCE/DAILY/WEEKLY/MONTHLY; recurring tasks create the next instance on completion. Category enum from the shipped app (CAMBIO_POTRERO, DIETA, REPRODUCCION, SALUD, OTRA). `GET /tasks?from=&to=` returns tasks sorted by date, then by priority bucket (§3.3).

## Decisions and assumptions

- **Alert tasks** are upserted under the animal's row lock by `alert_sync.sync_alert_tasks`, called from `sync_animal` (events API, daily job) and `alerts.sync_vaccines`. Due date = the alert's `window_start`. Alerts that were already open before this card get their task at the next daily run.
- **Completion** (`POST /tasks/{id}/complete`): `{}` confirms the task's alert by hand; `{"negated": true}` is "No entró" (alert NEGATED, no event); `{"event": EventCreate}` records the event on the task's animal and links it (`linked_event_id`). Completing a task that records an event or closes an alert needs `EVENTS_RECORD`; everything else needs `ANIMALS_VIEW` (every role).
- **Delete** only manual tasks; automatic and rule tasks close with their alert or rule (409 `not_manual`).
- **Recurring:** the next instance is one step after the due date, stepping on until it is after today (an overdue daily task doesn't leave a backlog). A monthly series keeps its day of the month (`tasks.recurrence_day`, migration 0012), clamped to short months: Jan 31 → Feb 28 → Mar 31. Deleting a recurring task ends the series.
- **Rules** are re-checked on every `GET /tasks` (under the ranch row lock) and by the daily job. Open rule tasks are carried to today so they stay on top.
  - ONBOARDING_TUTORIAL: once per ranch, closed by its checkbox.
  - REGISTER_ANIMALS: "registered" = active animals of kind VACA; "declared" = `RanchSettings.target_cow_count`; "membership" = the ranch has a plan (`plans.has_pro`). With no declared count (the mobile V4 hides that question) it closes at the first cow. Once closed it stays closed. It can't be completed by a click (409 `closes_on_rule`).
  - BUY_PLAN (PROMO): open whenever the ranch has no plan, and it comes back if the plan lapses.
  - FIRST_EVENT: once the ranch has a cow and no event other than ALTA / REMOVAL / GROUP_CHANGE (which registering and managing animals write on their own), on the first registered cow. It closes when such an event exists, or when completed with one (a bookkeeping event is refused). If its cow leaves the ranch it moves to the first cow still there, or is dropped until the next one is registered.
- **Priority** (`priority` in the response, 0 first): onboarding (tutorial, register, first event) > health (treatment follow-up, vaccine, milk withdrawal, diet change) > reproduction (heat, inseminate, pregnancy, last calving, dry-off, close-up, calving, heifer to register) > one-off user tasks > recurring user tasks > promo. Ties: §3.3 kind order, then title.
- **Titles name the animal by its kind** (founder, 2026-12-02): vaca, vaquilla, toro, becerro, novillo (`alert_sync.ANIMAL_NOUNS`), never "vaca" for every animal. Open alert tasks re-take their title on each sync, so a heifer that calves becomes "vaca" and an edited control id shows.
- `GET /tasks` defaults to `status=OPEN` with no date bounds; `from`/`to` are inclusive.

## Effort

M.

## Acceptance

- [x] A HEAT alert produces one 'Observar el celo de vaca {ID}' task; completing it with 'No entró' negates the alert.
- [x] Completing a daily recurring task creates tomorrow's instance.
- [x] Within a day, a health task sorts before a reproduction task, which sorts before a user task.
- [x] REGISTER_ANIMALS disappears once registered cows ≥ the declared count.
- [ ] Tests for the new code pass in CI.
