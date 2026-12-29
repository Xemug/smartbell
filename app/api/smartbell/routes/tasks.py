"""The tasks of the active ranch (`X-Ranch-Id`): the V4 home.

    GET    /tasks?from=&to=&status=&limit=&cursor=&overdue=
                                      by due date, then the §3.3 display priority; re-checks the
                                      onboarding and promo rules first. `limit` pages it ("load
                                      more") with an opaque `cursor`; `overdue=true` is the
                                      past-due view: open tasks due before today, newest day first
    GET    /tasks/{id}
    POST   /tasks                     a manual task
    PATCH  /tasks/{id}                edit an open manual task
    DELETE /tasks/{id}                "Eliminar" an open manual task
    POST   /tasks/{id}/complete       "Completada": optionally recording the task's event, or
                                      "No entró" (`negated`)

Every member may read and manage tasks (`ANIMALS_VIEW`, which every role holds); completing one
that records an event or closes an alert takes `EVENTS_RECORD`, as the events and alerts APIs do.
"""

import base64
import binascii
import datetime as dt
import json
import uuid
from collections.abc import Sequence
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import TaskKind, TaskSource, TaskStatus
from smartbell.models import Task
from smartbell.routes.animals import Today
from smartbell.routes.events import _writing, _written
from smartbell.schemas.tasks import (
    TaskComplete,
    TaskCompleted,
    TaskCreate,
    TaskList,
    TaskOut,
    TaskUpdate,
)
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.services import alerts, tasks

router = APIRouter(tags=["tasks"])

Session = Annotated[AsyncSession, Depends(get_session)]
Member = Annotated[RanchContext, Depends(require(Permission.ANIMALS_VIEW))]

REVIEWERS = {
    TaskKind.DELETION_REVIEW: Permission.ANIMALS_DELETE,
    TaskKind.SINIIGA_TRANSFER: Permission.SINIIGA,  # The Dueño's alone (§7.8).
}


def _out(task: Task, control_ids: dict[uuid.UUID, str]) -> TaskOut:
    return TaskOut(
        id=task.id,
        source=task.source,
        kind=task.kind,
        title=task.title,
        due_date=task.due_date,
        frequency=task.frequency,
        category=task.category,
        animal_id=task.animal_id,
        animal_control_id=control_ids.get(task.animal_id) if task.animal_id else None,
        assignee_user_id=task.assignee_user_id,
        notes=task.notes,
        status=task.status,
        completed_by=task.completed_by,
        completed_at=task.completed_at,
        linked_event_id=task.linked_event_id,
        alert_id=task.alert_id,
        completion_rule=task.completion_rule,
        priority=tasks.priority(task),
        promo=task.source is TaskSource.PROMO,
    )


async def _many(session: AsyncSession, rows: Sequence[Task]) -> list[TaskOut]:
    ids = await tasks.control_ids(session, rows)
    return [_out(row, ids) for row in rows]


async def _one(session: AsyncSession, row: Task) -> TaskOut:
    [out] = await _many(session, [row])
    return out


def _not_found() -> HTTPException:
    # The same answer for another ranch's task, so ids can't be probed.
    return HTTPException(status.HTTP_404_NOT_FOUND, detail="task_not_found")


def _invalid(field: str) -> HTTPException:
    return HTTPException(
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail=[{"loc": ["body", field], "type": "not_on_ranch", "msg": "Not on this ranch"}],
    )


def _query_error(field: str, kind: str, msg: str) -> HTTPException:
    return HTTPException(
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail=[{"loc": ["query", field], "type": kind, "msg": msg}],
    )


# The cursor is the last row's `tasks.position` plus the direction it was read in, as base64url
# JSON. Opaque to clients; it holds nothing the page didn't show, and the ranch always comes from
# the request, never from the cursor.
_ASC, _DESC = "a", "d"


def _encode_cursor(key: tasks.SortKey, *, newest_first: bool) -> str:
    raw = json.dumps(
        [_DESC if newest_first else _ASC, *key], separators=(",", ":"), ensure_ascii=False
    )
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def _decode_cursor(cursor: str, *, newest_first: bool) -> tasks.SortKey:
    try:
        raw = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
        direction, day, bucket, kind, title, task_id = raw
        ordinal = -day if direction == _DESC else day
        valid = (
            direction == (_DESC if newest_first else _ASC)
            and all(type(n) is int for n in (day, bucket, kind))
            and 1 <= ordinal <= dt.date.max.toordinal()
            and isinstance(title, str)
            and isinstance(task_id, str)
        )
        if valid:
            uuid.UUID(task_id)
    except (binascii.Error, UnicodeDecodeError, ValueError, TypeError):
        valid = False
    if not valid:
        raise _query_error("cursor", "invalid_cursor", "Not a cursor for this list")
    return (day, bucket, kind, title, task_id)


@router.get("/tasks", operation_id="listTasks")
async def list_tasks(
    ctx: Member,
    session: Session,
    today: Today,
    start: Annotated[dt.date | None, Query(alias="from")] = None,
    end: Annotated[dt.date | None, Query(alias="to")] = None,
    task_status: Annotated[TaskStatus | None, Query(alias="status")] = TaskStatus.OPEN,
    limit: Annotated[int | None, Query(ge=1, le=200)] = None,
    # Room for any cursor `_encode_cursor` makes: a 200-character title (TaskCreate's limit) is at
    # most ~2.4 KB of UTF-8 once casefolded, ~3.3K characters of base64.
    cursor: Annotated[str | None, Query(max_length=4096)] = None,
    overdue: bool = False,
) -> TaskList:
    if overdue:
        # The past-due filter: open tasks due before today, the most recent day first.
        if end is not None:
            raise _query_error("to", "overdue", "overdue sets to (yesterday)")
        if task_status is not TaskStatus.OPEN:
            raise _query_error("status", "overdue", "overdue lists open tasks only")
        end = today - dt.timedelta(days=1)
    elif start is not None and end is not None and end < start:
        raise _query_error("to", "range", "to is before from")
    after = _decode_cursor(cursor, newest_first=overdue) if cursor is not None else None
    await tasks.sync_ranch_rules(session, ctx.ranch_id, today)
    await session.commit()
    if start is not None and end is not None and end < start:
        return TaskList(items=[], next_cursor=None)  # overdue with `from` after yesterday
    page = await tasks.list_tasks(
        session,
        ctx.ranch_id,
        start,
        end,
        task_status,
        newest_first=overdue,
        after=after,
        limit=limit,
        # A review shows only to those who can answer it.
        hidden_kinds=[kind for kind, needed in REVIEWERS.items() if needed not in ctx.permissions],
    )
    next_cursor = (
        _encode_cursor(tasks.position(page.rows[-1], newest_first=overdue), newest_first=overdue)
        if page.more
        else None
    )
    return TaskList(items=await _many(session, page.rows), next_cursor=next_cursor)


@router.get("/tasks/{task_id}", operation_id="getTask")
async def get_task(task_id: uuid.UUID, ctx: Member, session: Session, today: Today) -> TaskOut:
    try:
        row = await tasks.get_task(session, ctx.ranch_id, task_id)
        if row.kind is TaskKind.MISSING_SINIIGA and row.status is TaskStatus.OPEN:
            # Its title counts the animals left, and people come back here after each number.
            await tasks.sync_ranch_rules(session, ctx.ranch_id, today)
            await session.commit()
            row = await tasks.get_task(session, ctx.ranch_id, task_id)
    except tasks.TaskNotFound:
        raise _not_found() from None
    return await _one(session, row)


@router.post("/tasks", operation_id="createTask", status_code=status.HTTP_201_CREATED)
async def create_task(body: TaskCreate, ctx: Member, session: Session) -> TaskOut:
    fields = tasks.ManualFields(**body.model_dump())
    try:
        row = await tasks.create_task(session, ctx.ranch_id, fields)
    except tasks.InvalidReference as error:
        raise _invalid(error.field) from None
    await session.commit()
    return await _one(session, row)


@router.patch("/tasks/{task_id}", operation_id="updateTask")
async def update_task(
    task_id: uuid.UUID, body: TaskUpdate, ctx: Member, session: Session
) -> TaskOut:
    try:
        row = await tasks.update_task(
            session, ctx.ranch_id, task_id, body.model_dump(exclude_unset=True)
        )
    except tasks.TaskNotFound:
        raise _not_found() from None
    except tasks.InvalidReference as error:
        raise _invalid(error.field) from None
    except tasks.TaskLocked as error:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=error.code) from None
    await session.commit()
    return await _one(session, row)


@router.delete("/tasks/{task_id}", operation_id="deleteTask")
async def delete_task(task_id: uuid.UUID, ctx: Member, session: Session) -> TaskOut:
    try:
        row = await tasks.delete_task(session, ctx.ranch_id, task_id)
    except tasks.TaskNotFound:
        raise _not_found() from None
    except tasks.TaskLocked as error:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=error.code) from None
    await session.commit()
    return await _one(session, row)


@router.post("/tasks/{task_id}/complete", operation_id="completeTask")
async def complete_task(
    task_id: uuid.UUID, body: TaskComplete, ctx: Member, session: Session, today: Today
) -> TaskCompleted:
    try:
        row = await tasks.get_task(session, ctx.ranch_id, task_id)
    except tasks.TaskNotFound:
        raise _not_found() from None
    records = body.event is not None or row.alert_id is not None or row.kind is TaskKind.FIRST_EVENT
    if records and Permission.EVENTS_RECORD not in ctx.permissions:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="permission_denied")
    try:
        async with _writing(session):
            done = await tasks.complete_task(
                session, ctx, task_id, today, negated=body.negated, event=body.event
            )
    except tasks.TaskNotFound:
        raise _not_found() from None
    except tasks.TaskLocked as error:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail=error.code) from None
    except alerts.AlertClosed:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="closed") from None
    ids = await tasks.control_ids(
        session, [done.task] + ([done.next_task] if done.next_task else [])
    )
    return TaskCompleted(
        task=_out(done.task, ids),
        next_task=_out(done.next_task, ids) if done.next_task else None,
        event=_written(done.event) if done.event else None,
    )
