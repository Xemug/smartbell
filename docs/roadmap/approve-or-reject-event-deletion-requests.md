---
id: approve-or-reject-event-deletion-requests
title: Approve or reject event deletion requests
summary: "Events API files a DeletionRequest when someone without delete permission removes a health event, but nothing approves it. Add the API and a screen for the Dueño or Admin to approve (delete and re-project) or reject, with a task or alert for the approver."
---

# Approve or reject event deletion requests

## Problem

A member without "Eliminar vacas" (`ANIMALS_DELETE`: Nutriólogo, Técnico de campo) who deletes a
bitácora event gets a 202 and a `DeletionRequest` row (`events-api`), and the app tells them "Un
administrador será notificado". Nobody is notified, and nothing can approve or reject the request,
so the event stays in the bitácora forever and the request never closes.

## Why

The bitácora is the source of truth the projection, alerts and milk withdrawal are computed from
(domain-model §1). A wrong health event that can't be removed keeps a cow in ENFERMAS, keeps a
withdrawal running or a health alert open. The request flow shipped half-built in `events-api`;
this closes the loop the copy already promises.

## What it touches

- API: `app/api/smartbell/models/events.py` (`DeletionRequest`), `smartbell/enums.py`
  (`TaskKind.DELETION_REVIEW`), `smartbell/services/events.py` (filing a request opens a review
  task; `delete_locked_event`, shared by direct deletion and approval),
  `smartbell/services/deletion_requests.py` (new: list, approve, reject),
  `smartbell/routes/events.py` (new endpoints; the bitácora's `deletion_requested`),
  `smartbell/services/tasks.py` and `smartbell/routes/tasks.py` (hide the review task from members
  who can't decide it; no manual completion), migration `0017_deletion_review.py`.
- Web: `app/web/src/features/deletionRequests/` (new page `/solicitudes`),
  `features/tasks/taskList.ts` (the review task opens it), `features/animals/profile/Bitacora.tsx`
  (the "Eliminación solicitada" marker), `app/AvatarMenu.tsx` (menu entry), `app/routes.tsx`,
  i18n catalogs, `src/api/schema.d.ts`.

## Approach

- `GET /deletion-requests`: the ranch's pending requests, oldest first, each with its event (as
  `EventOut`), the animal's id, control id and kind, and the requester's name.
- `POST /deletion-requests/{id}/approve`: deletes the event and re-projects the animal exactly as a
  direct deletion does (same code path), answers `EventDeleted`.
- `POST /deletion-requests/{id}/reject`: keeps the event, answers the request.
- Both decisions record `reviewed_by` and `reviewed_at` and close the request's review task. A
  second decision answers 409 `request_closed`; another ranch's request is 404
  `request_not_found`. Approving on a removed animal is 409 `animal_removed` (reject it instead).
- Deleting an event directly also approves its pending request (by that user).
- Filing a request opens one `DELETION_REVIEW` task (source SYSTEM, linked to the animal and, by
  `linked_event_id`, to the event), titled "Revisar solicitud para eliminar un registro de
  {vaca 0100}". `GET /tasks` hides it from members without `ANIMALS_DELETE`; "Completada" refuses
  it (409 `closes_on_review`). Tapping it opens `/solicitudes`.
- The bitácora list sets `deletion_requested` on events with a pending request; the web shows an
  "Eliminación solicitada" marker on that row.
- Data: `deletion_requests` gains `ranch_id` (backfilled from the event), `reviewed_by`,
  `reviewed_at`; `event_id` becomes nullable with ON DELETE SET NULL (was CASCADE), so the decision
  outlives the deleted event. `tasks.kind` takes `DELETION_REVIEW`.
- **Out of scope:** telling the requester the outcome (follow-up card); a history of decided
  requests on screen.

### Assumed (planner, 2026-12-21)

- Approver = anyone with `ANIMALS_DELETE` (Dueño, Administrador and Médico), the same right that
  deletes directly. The summary's "Dueño or Admin" predates that check.
- One SYSTEM task per pending request, shown only to who may decide it; `/solicitudes` is also in
  the avatar menu for them.
- Migration numbered **0017** because #79 takes 0016. Until #79 merges it revises 0015; whichever
  merges second changes `down_revision` to keep one head. Needs the founder's OK to merge.

### Assumed (builder)

- No Figma frame exists for the screen: a centred column of cards (animal link, event and date,
  who asked and when, Rechazar / Aprobar), each decision behind a confirm dialog; Aprobar's is red.
- The review task's title names the animal at filing time and doesn't follow a later control-id
  edit.

## Effort

M. One migration, three endpoints sharing the existing delete path, one small page.

## Acceptance

- [x] An approver lists pending requests with the event and the animal.
- [x] Approving deletes the event, re-projects the animal and closes the review task.
- [x] Rejecting keeps the event, records who and when, and closes the review task.
- [x] Members without `ANIMALS_DELETE` can't list or decide requests and don't see the task.
- [x] The bitácora marks an event waiting for deletion.
- [ ] From a técnico's deletion to the Dueño's approval on a phone: task → Solicitudes → Aprobar,
  and the event leaves the bitácora (human).

## Verify

- `grep -n "DELETION_REVIEW" app/api/smartbell/enums.py app/web/src/features/tasks/taskList.ts`
- `ls app/api/migrations/versions/` shows one head: 0017's `down_revision` must be the latest
  migration before it (0016 once #79 is in).
