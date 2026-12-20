---
id: tasks-home
title: Tasks home: task list, new task, task detail
summary: The V4 home: tasks grouped by month and day with icons for animal-linked and assigned tasks, a red border for promo tasks, the value banner, Nuevo animal / Nueva tarea, the create-task form and task detail (Completada, Eliminar), with automatic tasks opening the event wizard.
---

# Tasks home: task list, new task, task detail

## Problem

This is the screen users open every day in V4 and in the shipped app.

## Why

It turns the engine's tasks into actions and replaces the alerts tab.

**Depends on:** `tasks-engine`, `event-launcher`, `app-shell-navigation`.

## What it touches

`app/web/src/features/tasks/*`.

**Figma:** [V 3049-9523](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3049-9523), [V 3099-9569](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3099-9569), [V 3099-9118](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3099-9118), [V 3099-10935](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3099-10935), [V 3099-10595](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3099-10595), [V 3282-10075](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3282-10075), [V 3282-10240](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3282-10240), [V 3023-8355](https://www.figma.com/design/hmrArjwi6iI4cOlPkR5hQD/x?node-id=3023-8355)
**Inventory:** v4-onboarding-dashboard-tasks.md §1.9–1.12; uikit-product.md S3–S4 (files in `docs/design-inventory/`, except `domain-model.md` in `docs/`). Domain rules: `docs/domain-model.md` (§7 overrides earlier sections). Reconciliation: `docs/reconciliation-v4.md`. Screen index: `docs/screen-inventory.md`.

## Approach

Before building, open every linked frame with the Figma MCP (`get_screenshot`; load the figma:figma-design-to-code skill before `get_design_context`). Use only components from `app/web/src/ui` and tokens from the design-system cards; Spanish copy goes in the es-MX i18n catalog. Build the mobile layout (<960px) and the web layout (≥960px) in the same route. Smartbell 4.0 (V links) supersedes the older Mobile/Web frames where both exist; see `docs/reconciliation-v4.md` §2.
Per v4-onboarding-dashboard-tasks.md §1.9–1.12 and uikit-product.md S3–S4 (shipped create-task fields: name ≤60, description ≤150, category, due date). Value banner: registered × $2,100 MXN vs declared. Automatic tasks open `openEvent(...)` from event-launcher; manual ones open the detail. No snooze (not designed).

## Decided by the founder (2026-12-02)

- **Today first.** The home opens on today's tasks only, in the §3.3 priority order.
- **Load more, lazily.** A "load more" / infinite-scroll pattern pulls further tasks in pages instead of loading the whole list.
- **Past-due filter.** A filter lets the user load overdue tasks (due before today, still open). Automatic tasks keep the date their alert window opened (`tasks-engine`), so without this filter they would vanish from a today-only home.
- **Calendar picker.** A date picker jumps to any past or future day to see the tasks scheduled for it.

**API this needs (extend `GET /tasks` in `app/api/smartbell/routes/tasks.py`):** today it takes `from`, `to` and `status`, returning everything in range sorted by date then priority. Add paging (`limit` plus a cursor over `(due_date, priority, kind order, title, id)`) for load more, and an overdue view (`to=yesterday`, newest first) for the past-due filter. The calendar picker already works with `from=to=<day>`.

## Audit and assumptions (builder, 2026-12-20)

- **Premise holds.** `GET /tasks` already has the paging (`limit` + opaque `cursor`) and the
  `overdue=true` view (card `tasks-api-paging-and-overdue-view-for-the-home-list`), so this card
  is the web side plus one field: `GET /ranch` now returns `target_cow_count` (the declared herd),
  which nothing exposed before and the value banner needs.
- **Built in** `app/web/src/features/tasks/`: `TasksHomePage` (route `/`), `NewTaskPage`
  (`/tareas/nueva`), `TaskDetailPage` (`/tareas/:id`); the pure rules are in `taskList.ts`.
- **Today first, then later days.** "Hoy" reads `from=to=today` page by page, then `from=tomorrow`;
  an infinite-scroll sentinel plus a "Ver más tareas" button pull the next page. The view lives in
  the URL (`?vista=vencidas`, `?dia=YYYY-MM-DD`) so back returns to it.
- **What a tap does.** Automatic heat/inseminate → `openEvent(…, 'HEAT', taskId)`; pregnancy
  check, calving, treatment follow-up and diet change open their forms the same way. If the task is
  still open after the event is recorded, the home closes it with `POST /tasks/{id}/complete`.
  Kinds with no form yet (dry-off, close-up, last-calving confirm, withdrawal, vaccine) open the
  detail, where Completada confirms the alert. The tutorial completes from its checkbox; Registrar
  mis vacas goes to the animal form; first event and calf-to-register go to the cow's profile;
  Contratar mi plan opens a WhatsApp modal with the payment message (billing isn't built).
- **Permissions.** Without `EVENTS_RECORD` automatic tasks open the detail and Completada is hidden
  on tasks with an alert; Nuevo animal needs `ANIMALS_CREATE`; Asignar needs `USERS_VIEW` (the
  members list).
- **Form.** Name ≤60 and notes ≤150 (shipped limits), date defaults to today, frequency defaults to
  "Una vez" (the frame's "Diaria" placeholder would make every new task recur), category "Otra".
- **Eliminar asks first** (a confirm dialog), though none is drawn; only manual tasks can be deleted.
- **Value banner** shows only while registered cows < declared herd; with no declared herd it stays
  hidden. Closing it hides it for the browser session, per ranch.
- **Web layout (≥960px):** no V frame exists for it, so the list is a centred column with
  Nuevo animal / Nueva tarea beside the filters, and the form and detail are a centred card.

## Effort

M.

## Acceptance

- [ ] Tasks render grouped by month/day in priority order at both widths.
- [ ] A new manual task can be created, completed and deleted.
- [ ] The automatic heat task opens the heat confirmation and disappears after recording.
- [ ] Matches V 3099-9569, V 3099-10595 and V 3282-10075 (human).
- [ ] The home shows today's tasks first; "load more" pages in further tasks lazily.
- [ ] A past-due filter lists open tasks due before today.
- [ ] A calendar picker shows the tasks of any past or future day.
- [ ] Tests for the new code pass in CI.
