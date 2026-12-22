"""The bitácora of an animal in the active ranch (`X-Ranch-Id`): list, record, edit, delete.

Field refusals use the animals API's shape: `{"detail": [{"loc": [...], "type": ..., "msg": ...}]}`.
"""

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.models import DeletionRequest
from smartbell.routes.animals import Today, animal_detail
from smartbell.schemas.event_api import (
    AlertOut,
    BullServiceOut,
    DeletionRequestOut,
    EventCreate,
    EventDeleted,
    EventOut,
    EventUpdate,
    EventWritten,
    LateCalfOut,
    PendingDeletionOut,
)
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.services import deletion_requests, events
from smartbell.services.animals import AnimalNotFound, AnimalRemoved, FieldError
from smartbell.services.events import (
    AdminOnly,
    EventIdConflict,
    EventLocked,
    EventNotFound,
    Written,
)

router = APIRouter(tags=["events"])

Session = Annotated[AsyncSession, Depends(get_session)]
Recorder = Annotated[RanchContext, Depends(require(Permission.EVENTS_RECORD))]
# Deciding a deletion request takes the right to delete directly ("Eliminar vacas").
Approver = Annotated[RanchContext, Depends(require(Permission.ANIMALS_DELETE))]


@asynccontextmanager
async def _writing(session: AsyncSession) -> AsyncIterator[None]:
    """One transaction per request; domain refusals become HTTP errors and roll it back."""
    try:
        yield
        await session.commit()
    except FieldError as error:
        await session.rollback()
        detail = [{"loc": ["body", *error.loc], "type": error.code, "msg": error.msg}]
        raise HTTPException(error.status, detail=detail) from error
    except AnimalNotFound as error:
        await session.rollback()
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="animal_not_found") from error
    except EventNotFound as error:
        await session.rollback()
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="event_not_found") from error
    except AnimalRemoved as error:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="animal_removed") from error
    except EventLocked as error:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail=error.code) from error
    except EventIdConflict as error:
        await session.rollback()
        conflict = {"code": "event_id_conflict", "reason": error.reason}
        raise HTTPException(status.HTTP_409_CONFLICT, detail=conflict) from error
    except AdminOnly as error:
        await session.rollback()
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="admin_only") from error
    except deletion_requests.RequestNotFound as error:
        await session.rollback()
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="request_not_found") from error
    except deletion_requests.RequestClosed as error:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="request_closed") from error


def _written(result: Written) -> EventWritten:
    return EventWritten(
        event=EventOut.model_validate(result.event).model_copy(
            update={"loss": result.derived.loss}
        ),
        derived=result.derived,
        animal=animal_detail(result.animal, result.projection),
        open_alerts=[AlertOut.model_validate(row) for row in result.open_alerts],
    )


@router.get("/animals/{animal_id}/events", operation_id="listEvents")
async def list_events(
    animal_id: uuid.UUID,
    ctx: Annotated[RanchContext, Depends(require(Permission.ANIMALS_VIEW))],
    session: Session,
    today: Today,
) -> list[EventOut]:
    """The bitácora, newest first. An abortion carries its §3.9 class. A calf from one of her
    earlier calvings registered on a later day adds a derived, read-only row (`late_calf`): the
    calf's own ALTA, dated the day she was registered."""
    try:
        rows = await events.list_events(session, ctx.ranch_id, animal_id)
        losses = await events.event_losses(session, ctx.ranch_id, animal_id, today)
    except AnimalNotFound as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="animal_not_found") from error
    late = await events.late_calf_registrations(session, ctx.ranch_id, animal_id, rows)
    names = await events.recorder_names(
        session,
        {row.recorded_by for row in [*rows, *(r.alta for r in late)] if row.recorded_by},
    )
    pending = await events.pending_deletions(session, ctx.ranch_id, [row.id for row in rows])
    out = [EventOut.model_validate(row) for row in rows]
    for event in out:
        event.loss = losses.get(event.id)
        event.deletion_requested = event.id in pending
    for registration in late:
        row = EventOut.model_validate(registration.alta)
        row.late_calf = LateCalfOut(calved_on=registration.calved_on)
        out.append(row)
    for event in out:
        if event.recorded_by is not None:
            event.recorded_by_name = names.get(event.recorded_by)
    # Newest first, as list_events orders hers: the derived rows fall in by date.
    out.sort(key=lambda event: (event.occurred_on, event.created_at), reverse=True)
    return out


@router.get("/animals/{animal_id}/services", operation_id="listBullServices")
async def list_bull_services(
    animal_id: uuid.UUID,
    ctx: Annotated[RanchContext, Depends(require(Permission.ANIMALS_VIEW))],
    session: Session,
) -> list[BullServiceOut]:
    """The cows a bull served (IA or monta), newest first: his reproduction history."""
    try:
        rows = await events.list_bull_services(session, ctx.ranch_id, animal_id)
    except AnimalNotFound as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="animal_not_found") from error
    return [BullServiceOut.model_validate(row, from_attributes=True) for row in rows]


@router.post(
    "/animals/{animal_id}/events",
    operation_id="recordEvent",
    status_code=status.HTTP_201_CREATED,
    responses={
        200: {"model": EventWritten, "description": "A replay of a stored client id: no write"},
        409: {
            "description": "`event_id_conflict` (`detail.reason`: deleted, other_animal, "
            "other_type), `animal_removed` or `bull_semen_only`"
        },
    },
)
async def record_event(
    animal_id: uuid.UUID,
    body: EventCreate,
    ctx: Recorder,
    session: Session,
    today: Today,
    response: Response,
) -> EventWritten:
    """Records an event, re-projects the animal and opens or closes its alerts. With a client
    `id` that is already stored for this animal, answers that event with 200 and writes nothing,
    so an offline queue can send it again safely."""
    async with _writing(session):
        result = await events.record_event(session, ctx, animal_id, body, today)
    if result.replayed:
        response.status_code = status.HTTP_200_OK
    return _written(result)


@router.patch("/animals/{animal_id}/events/{event_id}", operation_id="editEvent")
async def edit_event(
    animal_id: uuid.UUID,
    event_id: uuid.UUID,
    body: EventUpdate,
    ctx: Recorder,
    session: Session,
    today: Today,
) -> EventWritten:
    """Health, diet, group, vaccination and weight events; repro events by admins only. ALTA and
    REMOVAL have their own flows (409)."""
    async with _writing(session):
        result = await events.edit_event(session, ctx, animal_id, event_id, body, today)
    return _written(result)


@router.delete(
    "/animals/{animal_id}/events/{event_id}",
    operation_id="deleteEvent",
    response_model=EventDeleted | DeletionRequestOut,
    responses={
        200: {"model": EventDeleted, "description": "Deleted; the animal re-projected"},
        202: {"model": DeletionRequestOut, "description": "Sent to an admin for approval"},
        409: {"description": "event_not_deletable: ALTA, REMOVAL and repro events"},
    },
)
async def delete_event(
    animal_id: uuid.UUID,
    event_id: uuid.UUID,
    ctx: Recorder,
    session: Session,
    today: Today,
    response: Response,
) -> EventDeleted | DeletionRequestOut:
    """Deletes and re-projects (200). Without ANIMALS_DELETE, files a DeletionRequest (202)."""
    async with _writing(session):
        result = await events.delete_event(session, ctx, animal_id, event_id, today)
    if isinstance(result, DeletionRequest):
        response.status_code = status.HTTP_202_ACCEPTED
        return DeletionRequestOut.model_validate(result)
    return _deleted(result)


def _deleted(result: events.Deleted) -> EventDeleted:
    return EventDeleted(
        animal=animal_detail(result.animal, result.projection),
        open_alerts=[AlertOut.model_validate(row) for row in result.open_alerts],
    )


# --- Deletion requests (§1): someone with ANIMALS_DELETE approves or rejects them --------------


@router.get("/deletion-requests", operation_id="listDeletionRequests")
async def list_deletion_requests(ctx: Approver, session: Session) -> list[PendingDeletionOut]:
    """The ranch's pending deletion requests, oldest first."""
    rows = await deletion_requests.list_pending(session, ctx.ranch_id)
    return [
        PendingDeletionOut(
            id=row.request.id,
            created_at=row.request.created_at,
            requested_by=row.request.requested_by,
            requested_by_name=row.requested_by_name,
            event=EventOut.model_validate(row.event).model_copy(
                update={"deletion_requested": True}
            ),
            animal_id=row.animal.id,
            animal_control_id=row.animal.control_id,
            animal_kind=row.animal.kind,
        )
        for row in rows
    ]


@router.post(
    "/deletion-requests/{request_id}/approve",
    operation_id="approveDeletionRequest",
    responses={
        404: {"description": "request_not_found"},
        409: {"description": "request_closed (already decided), or animal_removed"},
    },
)
async def approve_deletion_request(
    request_id: uuid.UUID, ctx: Approver, session: Session, today: Today
) -> EventDeleted:
    """Deletes the event and re-projects the animal, as a direct deletion does."""
    async with _writing(session):
        result = await deletion_requests.approve(session, ctx, request_id, today)
    return _deleted(result)


@router.post(
    "/deletion-requests/{request_id}/reject",
    operation_id="rejectDeletionRequest",
    responses={
        404: {"description": "request_not_found"},
        409: {"description": "request_closed (already decided)"},
    },
)
async def reject_deletion_request(
    request_id: uuid.UUID, ctx: Approver, session: Session
) -> DeletionRequestOut:
    """Keeps the event; records who rejected the request and when."""
    async with _writing(session):
        request = await deletion_requests.reject(session, ctx, request_id)
    return DeletionRequestOut.model_validate(request)
