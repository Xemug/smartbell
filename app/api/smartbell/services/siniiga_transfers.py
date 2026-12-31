"""Transferring a SINIIGA whose seller hasn't recorded the sale (docs/domain-model.md §7.7).

The buyer asks for the number; the owner of the ranch that holds it confirms or declines. The
system finds the holder, and the buyer is only ever told whether the number was released.

A request follows the number, not the button: `_settle` gives the buyer the number as soon as no
animal holds it. Confirming is therefore the seller's ordinary removal (VENTA_OTRO_RANCHO), and a
seller who records the sale without opening the task gets the same result.

Locks are always taken in this order, so two of these can't deadlock: the seller's animal, the
buyer's animal, the request. The caller commits, except in `run_daily`.
"""

import datetime as dt
import logging
import uuid
from dataclasses import dataclass

from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from smartbell.enums import (
    AnimalStatus,
    HistoryKey,
    RemovalReason,
    SiniigaTransferStatus,
    TaskCategory,
    TaskKind,
    TaskSource,
    TaskStatus,
)
from smartbell.models import Animal, Ranch, SiniigaTransferRequest, Task
from smartbell.schemas.animals import AnimalRemoval
from smartbell.schemas.history import HistoryRefs
from smartbell.schemas.siniiga_transfers import TransferCreate
from smartbell.security.ranch import RanchContext
from smartbell.services import animals, history, ranches
from smartbell.services.alert_sync import animal_label
from smartbell.services.animals import RANCH_TIMEZONE, Created, FieldError
from smartbell.services.onesignal import Outbox

log = logging.getLogger(__name__)

Status = SiniigaTransferStatus
OPEN_STATUSES = (Status.PENDING, Status.ESCALATED)
ESCALATE_AFTER_DAYS = 14
# Per buying ranch, whatever became of the requests: room for buying a lot of cattle, too few to
# pester ranches or test numbers.
MAX_REQUESTS = 20
LIMIT_DAYS = 30

REVIEW_TITLE = "Confirmar la venta de {animal}"
RULE_ANSWERED = "transfer_answered"
UPDATES = {
    Status.CONFIRMED: (
        "El SINIIGA de {animal} ya quedó registrado",
        "El número {siniiga} se liberó y ya está en tu animal. No tienes que hacer nada más.",
    ),
    Status.DECLINED: (
        "No se liberó el SINIIGA de {animal}",
        "No se pudo liberar el número {siniiga}. Escríbenos a Soporte y te ayudamos a resolverlo.",
    ),
    Status.ESCALATED: (
        "Sin respuesta sobre el SINIIGA de {animal}",
        # Doesn't say Soporte knows: its email goes out later, and may fail.
        "Pasaron 14 días sin respuesta a tu solicitud del número {siniiga}. Escríbenos a "
        "Soporte y te ayudamos a resolverlo.",
    ),
}
MESSAGES = {
    "transfer_open": "Ya hay una solicitud abierta para este número",
    "transfer_declined": "Este número ya se solicitó y no se liberó. Escríbenos a Soporte.",
    "transfer_limit": "Llegaste al límite de solicitudes de este mes. Escríbenos a Soporte.",
    "siniiga_free": "Este número ya está libre. Guárdalo directamente en tu animal.",
    "animal_has_siniiga": "Este animal ya tiene un SINIIGA",
    "ranch_name_required": "Escribe el nombre de tu rancho",
}


class RequestNotFound(Exception):
    """A 404: no such request for this ranch."""


class RequestClosed(Exception):
    """A 409: the request was already answered."""


def _refused(code: str) -> FieldError:
    return FieldError(409, ("siniiga",), code, MESSAGES[code])


def _now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


# --- The buyer asks ------------------------------------------------------------------------------


@dataclass(frozen=True)
class Requested:
    request: SiniigaTransferRequest
    created: Created | None


async def create_request(
    session: AsyncSession,
    ctx: RanchContext,
    body: TransferCreate,
    today: dt.date,
    outbox: Outbox | None = None,
) -> Requested:
    """Registers the animal without its number (or takes one already registered) and files the
    request, with a task for the holding ranch's owner."""
    if body.sale_date > today:
        raise FieldError(422, ("sale_date",), "date_in_future", "La fecha no puede ser futura")
    await animals.refuse_in_demo(session, ctx.ranch_id)
    created: Created | None = None
    if body.animal is not None:
        try:
            created = await animals.create_animal(session, ctx, body.animal, today, outbox)
        except FieldError as error:
            error.loc = ("animal", *error.loc)
            raise
        animal = created.animal
    else:
        assert body.animal_id is not None  # noqa: S101 - TransferCreate holds one or the other.
        animal = await animals.get_animal(session, ctx.ranch_id, body.animal_id, lock=True)
        if animal.status is AnimalStatus.REMOVED:
            raise animals.AnimalRemoved
        if animal.siniiga is not None:
            raise _refused("animal_has_siniiga")
    if body.sale_date < animal.birth_date:
        raise FieldError(
            422,
            ("sale_date",),
            "date_before_birth",
            "La fecha no puede ser anterior al nacimiento",
        )
    await _check_limit(session, ctx.ranch_id)
    await _name_ranch(session, ctx, body.ranch_name)

    holders = await animals.siniiga_holders(session, body.siniiga)
    if not holders:
        raise _refused("siniiga_free")
    if not animals.transferable(holders, ctx.ranch_id):
        raise FieldError(409, ("siniiga",), "siniiga_taken")
    [holder] = holders  # One ACTIVE holder at a time (uq_animals_siniiga_active).
    await _check_earlier(session, ctx.ranch_id, body.siniiga, holder.ranch_id)

    owner_id = await session.scalar(select(Ranch.owner_user_id).where(Ranch.id == holder.ranch_id))
    task = Task(
        id=uuid.uuid4(),
        ranch_id=holder.ranch_id,
        source=TaskSource.SYSTEM,
        kind=TaskKind.SINIIGA_TRANSFER,
        category=TaskCategory.OTRA,
        title=REVIEW_TITLE.format(animal=animal_label(holder)),
        due_date=today,
        animal_id=holder.id,
        assignee_user_id=owner_id,
        status=TaskStatus.OPEN,
    )
    session.add(task)
    await session.flush()  # The models have no relationships, so parents go first.
    request = SiniigaTransferRequest(
        id=uuid.uuid4(),
        siniiga=body.siniiga,
        ranch_id=ctx.ranch_id,
        animal_id=animal.id,
        requested_by=ctx.user.id,
        sale_date=body.sale_date,
        note=body.note,
        holder_ranch_id=holder.ranch_id,
        holder_animal_id=holder.id,
        task_id=task.id,
        status=Status.PENDING,
    )
    session.add(request)
    await session.flush()
    return Requested(request, created)


async def _check_limit(session: AsyncSession, ranch_id: uuid.UUID) -> None:
    # The ranch's row, so two requests at once can't both take the last place. Taken after the
    # animals' locks, as the daily job does.
    await session.execute(
        select(Ranch.id).where(Ranch.id == ranch_id).with_for_update(key_share=True)
    )
    recent = await session.scalar(
        select(func.count())
        .select_from(SiniigaTransferRequest)
        .where(
            SiniigaTransferRequest.ranch_id == ranch_id,
            SiniigaTransferRequest.created_at > _now() - dt.timedelta(days=LIMIT_DAYS),
        )
    )
    if (recent or 0) >= MAX_REQUESTS:
        raise _refused("transfer_limit")


async def _name_ranch(session: AsyncSession, ctx: RanchContext, name: str | None) -> None:
    """The seller has to recognise who asks, and every ranch starts as "Mi rancho". So whoever may
    edit the ranch names it with the request. Others can't: the seller sees no name for it
    (`schemas.IncomingTransferOut`). A ranch that has its own name keeps it."""
    ranch = await session.get_one(Ranch, ctx.ranch_id, populate_existing=True)
    default = ranches.FIRST_RANCH_NAME
    if ctx.role not in ranches.RANCH_EDITORS or not ranches.same_name(ranch.name, default):
        return
    if name is None or ranches.same_name(name, default):
        code = "ranch_name_required"
        raise FieldError(422, ("ranch_name",), code, MESSAGES[code])
    ranch.name = name
    await session.flush()


async def _check_earlier(
    session: AsyncSession, ranch_id: uuid.UUID, siniiga: str, holder_ranch_id: uuid.UUID
) -> None:
    """One open request per number; and a ranch that said no isn't asked again by the same one."""
    earlier = await session.execute(
        select(
            SiniigaTransferRequest.status,
            SiniigaTransferRequest.ranch_id,
            SiniigaTransferRequest.holder_ranch_id,
        ).where(SiniigaTransferRequest.siniiga == siniiga)
    )
    rows = earlier.all()
    if any(status in OPEN_STATUSES for status, _, _ in rows):
        raise _refused("transfer_open")
    if any(row == (Status.DECLINED, ranch_id, holder_ranch_id) for row in map(tuple, rows)):
        raise _refused("transfer_declined")


# --- The seller answers --------------------------------------------------------------------------


@dataclass(frozen=True)
class Incoming:
    request: SiniigaTransferRequest
    ranch_name: str | None  # None while it still has the name every ranch starts with.
    animal: Animal


async def list_incoming(session: AsyncSession, ranch_id: uuid.UUID) -> list[Incoming]:
    """The open requests for numbers this ranch holds, oldest first."""
    rows = await session.execute(
        select(SiniigaTransferRequest, Ranch.name, Animal)
        .join(Ranch, Ranch.id == SiniigaTransferRequest.ranch_id)
        .join(Animal, Animal.id == SiniigaTransferRequest.holder_animal_id)
        .where(
            SiniigaTransferRequest.holder_ranch_id == ranch_id,
            SiniigaTransferRequest.status.in_(OPEN_STATUSES),
        )
        .order_by(SiniigaTransferRequest.created_at, SiniigaTransferRequest.id)
    )
    default = ranches.FIRST_RANCH_NAME
    return [
        Incoming(request, None if ranches.same_name(name, default) else name, animal)
        for request, name, animal in rows
    ]


async def _incoming(
    session: AsyncSession, ranch_id: uuid.UUID, request_id: uuid.UUID
) -> SiniigaTransferRequest:
    """An open request to this ranch, locked: of two answers, the second finds it closed."""
    found = await session.scalar(
        select(SiniigaTransferRequest.id).where(
            SiniigaTransferRequest.id == request_id,
            SiniigaTransferRequest.holder_ranch_id == ranch_id,
        )
    )
    if found is None:
        raise RequestNotFound
    request = await _lock_open(session, request_id, holder=True)
    if request is None or request.holder_animal_id is None or request.animal_id is None:
        raise RequestClosed
    return request


async def confirm(
    session: AsyncSession,
    ctx: RanchContext,
    request_id: uuid.UUID,
    sale_date: dt.date | None,
    today: dt.date,
) -> None:
    """The seller's animal is removed as sold to another ranch, dated with the sale; that frees
    the number, and `after_change` puts it on the buyer's animal, all in the same transaction."""
    request = await _incoming(session, ctx.ranch_id, request_id)
    assert request.holder_animal_id is not None  # noqa: S101 - checked by `_incoming`.
    removal = AnimalRemoval(
        reason=RemovalReason.VENTA_OTRO_RANCHO, removed_on=sale_date or request.sale_date
    )
    try:
        await animals.remove_animal(session, ctx, request.holder_animal_id, removal, today)
    except FieldError as error:
        error.loc = ("sale_date",)  # The only field a removal can refuse here.
        raise
    if request.status is not Status.CONFIRMED:
        # Something else keeps the number from the buyer; don't remove the animal for nothing.
        raise RequestClosed


async def decline(
    session: AsyncSession, ctx: RanchContext, request_id: uuid.UUID, today: dt.date
) -> None:
    """Neither animal changes; the buyer is sent to support."""
    request = await _incoming(session, ctx.ranch_id, request_id)
    await _close(session, request, Status.DECLINED, ctx.user.id)
    await _tell_buyer(session, request, today)


# --- Settling ------------------------------------------------------------------------------------


async def _lock_open(
    session: AsyncSession, request_id: uuid.UUID, *, holder: bool
) -> SiniigaTransferRequest | None:
    """The request if it is still open, with its animals and itself locked, in that order.
    `holder=False` when the caller already holds the lock of whichever animal it changed."""
    seen = await session.get(SiniigaTransferRequest, request_id)
    if seen is None:
        return None
    for animal_id in (seen.holder_animal_id if holder else None, seen.animal_id):
        if animal_id is not None:
            await session.execute(select(Animal.id).where(Animal.id == animal_id).with_for_update())
    request = await session.scalar(
        select(SiniigaTransferRequest)
        .where(SiniigaTransferRequest.id == request_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return request if request is not None and request.status in OPEN_STATUSES else None


async def lock_about(
    session: AsyncSession, animal_id: uuid.UUID, siniiga: str | None
) -> list[SiniigaTransferRequest]:
    """The open requests for the number an animal holds or held (`siniiga`), or that it waits for,
    locked for `after_change`. Before deleting the animal: that clears the request's link to it."""
    found = await session.scalars(
        select(SiniigaTransferRequest.id).where(
            SiniigaTransferRequest.status.in_(OPEN_STATUSES),
            or_(
                SiniigaTransferRequest.animal_id == animal_id,
                SiniigaTransferRequest.siniiga == siniiga,
            ),
        )
    )
    locked = [await _lock_open(session, request_id, holder=False) for request_id in found.all()]
    return [request for request in locked if request is not None]


async def after_change(
    session: AsyncSession,
    requests: list[SiniigaTransferRequest],
    user_id: uuid.UUID,
    today: dt.date,
) -> None:
    """Settles what `lock_about` found, once its animal was removed, deleted or renumbered."""
    await session.flush()
    for request in requests:
        await session.refresh(request)  # The database clears links to a deleted animal.
        await _settle(session, request, today, user_id)


async def _settle(
    session: AsyncSession,
    request: SiniigaTransferRequest,
    today: dt.date,
    user_id: uuid.UUID | None = None,
) -> bool:
    """Closes a locked open request if the facts already answer it. False: the seller still has
    the animal and the buyer still waits."""
    buyer = await _buyer_animal(session, request)
    if buyer is None or buyer.status is AnimalStatus.REMOVED or buyer.siniiga is not None:
        await _close(session, request, Status.CANCELLED, user_id)
        return True
    holders = await animals.siniiga_holders(session, request.siniiga)
    if any(holder.id == request.holder_animal_id for holder in holders) and all(
        holder.status is AnimalStatus.ACTIVE for holder in holders
    ):
        return False
    if holders:  # Retired by death or slaughter, or registered meanwhile by someone else.
        await _close(session, request, Status.DECLINED, user_id)
        await _tell_buyer(session, request, today)
        return True
    buyer.siniiga = request.siniiga
    await session.flush()
    # No user: whoever released it is not from this ranch, and the buyer must not learn who.
    await history.record(
        session,
        buyer.ranch_id,
        None,
        HistoryKey.ANIMALS_EDITED,
        HistoryRefs(animal_ids=[buyer.id]),
    )
    await _close(session, request, Status.CONFIRMED, user_id)
    await _tell_buyer(session, request, today)
    return True


async def _buyer_animal(session: AsyncSession, request: SiniigaTransferRequest) -> Animal | None:
    if request.animal_id is None:
        return None
    animal: Animal | None = await session.scalar(
        select(Animal)
        .where(Animal.id == request.animal_id)
        .execution_options(populate_existing=True)
    )
    return animal


async def _close(
    session: AsyncSession,
    request: SiniigaTransferRequest,
    status: SiniigaTransferStatus,
    user_id: uuid.UUID | None,
) -> None:
    now = _now()
    request.status = status
    request.closed_at = now
    request.closed_by = user_id
    if request.task_id is not None:
        # As SQL, not through the row: the task goes with an animal deleted as an error.
        cancelled = status is Status.CANCELLED
        await session.execute(
            update(Task)
            .where(Task.id == request.task_id, Task.status == TaskStatus.OPEN)
            .values(
                status=TaskStatus.DELETED if cancelled else TaskStatus.DONE,
                completed_at=None if cancelled else now,
                completed_by=None if cancelled else user_id,
                completion_rule=RULE_ANSWERED,
            )
        )
    await session.flush()


async def _tell_buyer(
    session: AsyncSession, request: SiniigaTransferRequest, today: dt.date
) -> None:
    """A task on the buyer's ranch with the news, replacing the previous one about this animal."""
    buyer = await _buyer_animal(session, request)
    if buyer is None:
        return
    await session.execute(
        update(Task)
        .where(
            Task.animal_id == buyer.id,
            Task.kind == TaskKind.SINIIGA_TRANSFER_UPDATE,
            Task.status == TaskStatus.OPEN,
        )
        .values(status=TaskStatus.DELETED)
    )
    title, notes = UPDATES[request.status]
    session.add(
        Task(
            ranch_id=buyer.ranch_id,
            source=TaskSource.SYSTEM,
            kind=TaskKind.SINIIGA_TRANSFER_UPDATE,
            category=TaskCategory.OTRA,
            title=title.format(animal=animal_label(buyer)),
            notes=notes.format(siniiga=request.siniiga),
            due_date=today,
            animal_id=buyer.id,
            status=TaskStatus.OPEN,
        )
    )
    await session.flush()


# --- The daily job -------------------------------------------------------------------------------


async def run_daily(sessionmaker: async_sessionmaker[AsyncSession], today: dt.date) -> int:
    """Settles requests whose number was released without passing through this module (a deleted
    ranch), then escalates those unanswered for 14 days. Each in its own transaction, so one that
    fails is logged and the rest go on. Returns how many were escalated.

    Logs an error while support hasn't been told of an earlier escalation: the job that emails it
    (`notifications.siniiga_escalation`) may not be deployed, so it can't be the one to say so."""
    async with sessionmaker() as session:
        untold = await session.scalar(
            select(func.count())
            .select_from(SiniigaTransferRequest)
            .where(
                SiniigaTransferRequest.status == Status.ESCALATED,
                SiniigaTransferRequest.support_notified_at.is_(None),
            )
        )
        if untold:
            log.error("%d escalated SINIIGA transfers support hasn't been told about", untold)
        ids = list(
            await session.scalars(
                select(SiniigaTransferRequest.id).where(
                    SiniigaTransferRequest.status.in_(OPEN_STATUSES)
                )
            )
        )
    escalated = 0
    for request_id in ids:
        async with sessionmaker() as session:
            try:
                escalated += await _daily(session, request_id, today)
                await session.commit()
            except Exception:
                await session.rollback()
                log.exception("SINIIGA transfer request %s failed", request_id)
    return escalated


async def _daily(session: AsyncSession, request_id: uuid.UUID, today: dt.date) -> bool:
    request = await _lock_open(session, request_id, holder=True)
    if request is None or await _settle(session, request, today):
        return False
    if request.status is not Status.PENDING or not _overdue(request.created_at, today):
        return False
    request.status = Status.ESCALATED
    request.escalated_at = _now()
    await _tell_buyer(session, request, today)
    return True


def _overdue(created_at: dt.datetime, today: dt.date) -> bool:
    if created_at.tzinfo is None:  # SQLite hands back naive datetimes.
        created_at = created_at.replace(tzinfo=dt.UTC)
    asked_on = created_at.astimezone(RANCH_TIMEZONE).date()
    return (today - asked_on).days >= ESCALATE_AFTER_DAYS
