"""Asking for a SINIIGA whose seller still has the animal active (`X-Ranch-Id`).

    POST /siniiga-transfers                 the buyer asks, registering the animal if it is new
    GET  /siniiga-transfers                 the open requests for numbers this ranch holds
    POST /siniiga-transfers/{id}/confirm    the seller removes the animal; the buyer gets the number
    POST /siniiga-transfers/{id}/decline

Only the Dueño answers (`SINIIGA`, §7.8). Refusals use the animals API's shape; one about the new
animal is under `["body", "animal", …]`.
"""

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import DamStatus
from smartbell.routes.animals import Today, animal_detail, writing
from smartbell.schemas.animals import AnimalCreated
from smartbell.schemas.siniiga_transfers import (
    IncomingTransferOut,
    TransferConfirm,
    TransferCreate,
    TransferCreated,
    TransferOut,
)
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.services import siniiga_transfers as transfers
from smartbell.services.animals import FieldError
from smartbell.services.onesignal import Outbox, get_outbox

router = APIRouter(tags=["siniiga-transfers"])

Session = Annotated[AsyncSession, Depends(get_session)]
Member = Annotated[RanchContext, Depends(require(Permission.ANIMALS_VIEW))]
Owner = Annotated[RanchContext, Depends(require(Permission.SINIIGA))]


@asynccontextmanager
async def _answering(session: AsyncSession) -> AsyncIterator[None]:
    try:
        async with writing(session):
            yield
    except transfers.RequestNotFound:
        # The same answer for another ranch's request, so ids can't be probed.
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="request_not_found") from None
    except transfers.RequestClosed:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="request_closed") from None


@asynccontextmanager
async def _one_open_request(session: AsyncSession) -> AsyncIterator[None]:
    """Two ranches asking for one number at the same moment: the index refuses the second."""
    try:
        yield
    except IntegrityError as error:
        if "uq_siniiga_transfer_requests_open" not in str(error.orig):
            raise
        code = "transfer_open"
        raise FieldError(409, ("siniiga",), code, transfers.MESSAGES[code]) from error


@router.post(
    "/siniiga-transfers",
    operation_id="createSiniigaTransfer",
    status_code=status.HTTP_201_CREATED,
)
async def create_transfer(
    body: TransferCreate,
    ctx: Member,
    session: Session,
    today: Today,
    outbox: Annotated[Outbox, Depends(get_outbox)],
) -> TransferCreated:
    """Registers the animal without its number and asks for it, in one transaction. The answer
    says nothing about who holds the number."""
    needed = {Permission.ANIMALS_CREATE if body.animal is not None else Permission.ANIMALS_EDIT}
    if body.animal is not None and body.animal.dam_status not in (None, DamStatus.VIVA):
        needed.add(Permission.ANIMALS_DELETE)  # It writes the dam's baja, as `createAnimal` does.
    if not needed <= ctx.permissions:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="permission_denied")
    async with writing(session), _one_open_request(session):
        done = await transfers.create_request(session, ctx, body, today, outbox)
    await outbox.send(session)
    animal = None
    if done.created is not None:
        detail = animal_detail(done.created.animal, done.created.projection)
        animal = AnimalCreated(
            **detail.model_dump(), created_ids=[a.id for a in done.created.created]
        )
    return TransferCreated(request=TransferOut.model_validate(done.request), animal=animal)


@router.get("/siniiga-transfers", operation_id="listSiniigaTransfers")
async def list_transfers(ctx: Owner, session: Session) -> list[IncomingTransferOut]:
    """The open requests for numbers this ranch's animals hold, oldest first."""
    return [
        IncomingTransferOut(
            id=row.request.id,
            ranch_name=row.ranch_name,
            sale_date=row.request.sale_date,
            note=row.request.note,
            animal_id=row.animal.id,
            animal_control_id=row.animal.control_id,
            animal_kind=row.animal.kind,
            siniiga=row.request.siniiga,
        )
        for row in await transfers.list_incoming(session, ctx.ranch_id)
    ]


@router.post(
    "/siniiga-transfers/{request_id}/confirm",
    operation_id="confirmSiniigaTransfer",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        404: {"description": "request_not_found"},
        409: {"description": "request_closed (already answered)"},
    },
)
async def confirm_transfer(
    request_id: uuid.UUID, body: TransferConfirm, ctx: Owner, session: Session, today: Today
) -> None:
    """Removes this ranch's animal as VENTA_OTRO_RANCHO on the sale date and gives the buyer's
    animal the number, in one transaction."""
    async with _answering(session):
        await transfers.confirm(session, ctx, request_id, body.sale_date, today)


@router.post(
    "/siniiga-transfers/{request_id}/decline",
    operation_id="declineSiniigaTransfer",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        404: {"description": "request_not_found"},
        409: {"description": "request_closed (already answered)"},
    },
)
async def decline_transfer(
    request_id: uuid.UUID, ctx: Owner, session: Session, today: Today
) -> None:
    """Neither animal changes; the buyer is told to contact support."""
    async with _answering(session):
        await transfers.decline(session, ctx, request_id, today)
