"""Deletion requests: what a member without ANIMALS_DELETE asked to delete, waiting for someone
with it (docs/domain-model.md §1). Approving deletes the event and re-projects the animal, as a
direct deletion does; rejecting keeps the event. Either closes the request's review task.

The events API files the requests (`events.delete_event`); this module reads and decides them.
The caller commits.
"""

import datetime as dt
import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import DeletionRequestStatus
from smartbell.models import Animal, DeletionRequest, Event
from smartbell.security.ranch import RanchContext
from smartbell.services import events


class RequestNotFound(Exception):
    """A 404: no such request on this ranch."""


class RequestClosed(Exception):
    """A 409: the request was already approved or rejected, or its event is gone."""


@dataclass(frozen=True)
class PendingRequest:
    request: DeletionRequest
    event: Event
    animal: Animal
    requested_by_name: str | None


async def list_pending(session: AsyncSession, ranch_id: uuid.UUID) -> list[PendingRequest]:
    """The ranch's pending requests, oldest first, with the event and animal each one names."""
    rows = (
        await session.execute(
            select(DeletionRequest, Event, Animal)
            .join(Event, Event.id == DeletionRequest.event_id)
            .join(Animal, Animal.id == Event.animal_id)
            .where(
                DeletionRequest.ranch_id == ranch_id,
                DeletionRequest.status == DeletionRequestStatus.PENDING,
            )
            .order_by(DeletionRequest.created_at, DeletionRequest.id)
        )
    ).all()
    names = await events.recorder_names(
        session, {row[0].requested_by for row in rows if row[0].requested_by is not None}
    )
    return [
        PendingRequest(
            request,
            event,
            animal,
            names.get(request.requested_by) if request.requested_by else None,
        )
        for request, event, animal in rows
    ]


async def _locked_pending(
    session: AsyncSession, ranch_id: uuid.UUID, request_id: uuid.UUID
) -> tuple[DeletionRequest, Event]:
    """The pending request and its event. The event's animal is locked first, as every event
    write does, then the request is read again: of two decisions on one request, the second finds
    it closed."""
    request = await session.scalar(
        select(DeletionRequest).where(
            DeletionRequest.id == request_id, DeletionRequest.ranch_id == ranch_id
        )
    )
    if request is None:
        raise RequestNotFound
    if request.status is not DeletionRequestStatus.PENDING or request.event_id is None:
        raise RequestClosed
    event = await session.get(Event, request.event_id)
    if event is None:
        raise RequestClosed
    await session.execute(select(Animal.id).where(Animal.id == event.animal_id).with_for_update())
    request = await session.get_one(
        DeletionRequest, request.id, with_for_update=True, populate_existing=True
    )
    if request.status is not DeletionRequestStatus.PENDING or request.event_id is None:
        raise RequestClosed
    # Read again under the lock: an edit that landed meanwhile (its date) is what gets deleted.
    fresh = await session.get(Event, request.event_id, populate_existing=True)
    if fresh is None:
        raise RequestClosed
    return request, fresh


async def approve(
    session: AsyncSession, ctx: RanchContext, request_id: uuid.UUID, today: dt.date
) -> events.Deleted:
    """Deletes the request's event and re-projects the animal; the request becomes APPROVED.
    A removed animal's events can't be deleted (409 `animal_removed`): reject the request."""
    _, event = await _locked_pending(session, ctx.ranch_id, request_id)
    animal = await events.writable_animal(session, ctx.ranch_id, event.animal_id)
    # Approved by the deletion itself, which closes any pending request on the event.
    return await events.delete_locked_event(session, ctx, animal, event, today)


async def reject(
    session: AsyncSession, ctx: RanchContext, request_id: uuid.UUID
) -> DeletionRequest:
    """Keeps the event; the request becomes REJECTED, recording who rejected it and when."""
    request, _ = await _locked_pending(session, ctx.ranch_id, request_id)
    await events.close_deletion_request(
        session, request, DeletionRequestStatus.REJECTED, ctx.user.id
    )
    await session.flush()
    return request
