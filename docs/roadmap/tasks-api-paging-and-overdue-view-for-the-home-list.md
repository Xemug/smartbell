---
id: tasks-api-paging-and-overdue-view-for-the-home-list
title: Tasks API: paging and overdue view for the home list
summary: "Server only. Extend GET /tasks (routes/tasks.py) per docs/roadmap/tasks-home.md 'API this needs': limit + opaque cursor over (due_date, priority, kind order, title, id) for load-more; an overdue view (to=yesterday, newest first, OPEN only) for the past-due filter; from=to=<day> keeps working for the calendar. Tests incl. stable paging across inserts and ranch isolation. Regenerate schema.d.ts. No UI."
---

# Tasks API: paging and overdue view for the home list

## Problem

`GET /tasks` answers every task in a range in one response. The V4 home (docs/roadmap/tasks-home.md)
needs "today first, then load more" and a past-due filter, and the API has neither: no page size, no
cursor, and no way to ask for open tasks before today with the newest day first.

## Why

The tasks home is the daily driver of V4. Its UI card depends on this API shape; landing the server
half first lets the UI be built against a stable, typed contract (`schema.d.ts`).

## What it touches

- `app/api/smartbell/routes/tasks.py`: `GET /tasks` gains `limit`, `cursor` and `overdue`, and answers a
  `TaskList` envelope (`{items, next_cursor}`) instead of a bare array.
- `app/api/smartbell/services/tasks.py`: `list_tasks` pages with a keyset over `position()` (the
  existing `sort_key` with the day as an ordinal, negated for newest-first).
- `app/api/smartbell/schemas/tasks.py`: `TaskList`.
- `app/web/src/api/schema.d.ts`: regenerated. No web code reads `listTasks` yet, so nothing else moves.

## Approach

- **Order** (unchanged): due date, §3.3 priority bucket, kind order, title (casefolded), id. The id
  makes it a total order, so a cursor names one exact place.
- **Paging:** `limit` (1–200; absent = everything, as before). When more rows follow, `next_cursor` is
  an opaque base64url JSON of the last row's position plus the direction. The next request returns
  only rows strictly after it, so a task added or closed before the cursor never shifts or repeats
  the next page. Rows added after the cursor do appear.
- **Overdue view:** `overdue=true` means open tasks with `due_date <= today - 1` (the ranch's
  `Today`), newest day first, §3.3 order within a day. `from` still bounds it below. `to` or a
  non-OPEN `status` with `overdue` is a 422. A `from` after yesterday answers an empty list.
- **Calendar:** `from=to=<day>` works as before, read from `items`.
- **Cursor safety:** decoded with strict shape/type checks (direction must match the view, valid
  date ordinal, UUID id, ≤1024 chars) → 422 `invalid_cursor` otherwise. The ranch always comes from
  `X-Ranch-Id`, never the cursor; a cursor from another ranch is just a position in your own list.
- **Where the sort runs:** the priority is computed in Python (it depends on source, frequency and
  kind), so SQL bounds the read to whole days: from the cursor's day to the day holding the
  (limit + 1)th task past it (one `OFFSET limit LIMIT 1` probe on `ix_tasks_ranch_id_due_date`).
  The exact order is then applied in Python. A page costs about its own size plus its edge days,
  never the whole history. Moving the priority into SQL is the next step if single days grow large.
- **Edits between pages:** the key is the display order, so renaming a task or changing its
  frequency between pages can move it across the cursor (shown twice, or missed until a reload).
  Inserts and completions don't do this.

Assumptions (no answer needed to proceed, recorded here): the response becomes an envelope rather
than keeping the bare array plus a header, because no client reads it yet. Out of scope: any UI.

## Effort

S: one endpoint, one service function, tests and a regenerated schema.

## Acceptance

- [x] `GET /tasks?limit=N` pages through the same order as the unpaged list, with `next_cursor`
      null on the last page (`test_paging_walks_the_same_order_as_one_answer`).
- [x] Paging stays stable across inserts and completions between pages
      (`test_paging_is_stable_across_inserts_and_completions`).
- [x] `overdue=true` lists open tasks due before today, newest day first, and pages
      (`test_the_overdue_view_lists_open_past_tasks_newest_day_first`).
- [x] `from=to=<day>` still answers one day (`test_the_calendar_day_query_still_answers_one_day`).
- [x] Pages and cursors never cross ranches (`test_paging_stays_on_the_ranch`); bad cursors and
      parameters are a 422.
- [x] `schema.d.ts` regenerated; CI green.

## Verify

`grep -n "overdue\|cursor" app/api/smartbell/routes/tasks.py` still shows the parameters, and
`app/web/src/api/schema.d.ts` still types `listTasks` as `TaskList`.
