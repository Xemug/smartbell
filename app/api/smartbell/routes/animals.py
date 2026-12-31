"""The animal registry of the active ranch (`X-Ranch-Id`): create, read, edit, remove, list.

Refusals tied to a field use FastAPI's validation shape, so the form can put the message under
the field: `{"detail": [{"loc": ["body", "siniiga"], "type": "siniiga_taken", "msg": "…"}]}`.
A taken ID is a 409; every other field refusal is a 422.
"""

import datetime as dt
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.domain.repro import Projection, ReminderKind
from smartbell.enums import (
    AnimalKind,
    Breed,
    BullAvailability,
    DamStatus,
    RemovalReason,
    ReproState,
    Sex,
)
from smartbell.models import Animal
from smartbell.schemas.animals import (
    AnimalCreate,
    AnimalCreated,
    AnimalDetail,
    AnimalOut,
    AnimalPage,
    AnimalRemoval,
    AnimalUpdate,
    GroupFilter,
    Health,
    ProjectionOut,
    ReproGroup,
    SortKey,
    window_out,
)
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.services import animals
from smartbell.services.animals import (
    PAGE_SIZE,
    AnimalFilters,
    AnimalInUse,
    AnimalNotFound,
    AnimalRemoved,
    FieldError,
    ranch_today,
)
from smartbell.services.onesignal import Outbox, get_outbox

router = APIRouter(tags=["animals"])

Session = Annotated[AsyncSession, Depends(get_session)]


TEST_TODAY_HEADER = "X-Test-Today"


def get_today(request: Request) -> dt.date:
    """The ranch's date. A dependency, so tests can pin it.

    With TEST_CLOCK_ENABLED (refused when ENV=prod) an `X-Test-Today: YYYY-MM-DD` header pins it
    for the request instead, for the end-to-end suite. Without the setting the header is ignored.
    """
    pinned = request.headers.get(TEST_TODAY_HEADER)
    if pinned and request.app.state.settings.test_clock_enabled:
        try:
            return dt.date.fromisoformat(pinned)
        except ValueError:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, f"{TEST_TODAY_HEADER} must be YYYY-MM-DD"
            ) from None
    return ranch_today()


Today = Annotated[dt.date, Depends(get_today)]


def _field_error(error: FieldError) -> HTTPException:
    detail: dict[str, object] = {"loc": ["body", *error.loc], "type": error.code, "msg": error.msg}
    if error.ctx is not None:
        detail["ctx"] = error.ctx
    return HTTPException(error.status, detail=[detail])


def _not_found() -> HTTPException:
    # The same answer for another ranch's animal, so ids can't be probed.
    return HTTPException(status.HTTP_404_NOT_FOUND, detail="animal_not_found")


def _removed() -> HTTPException:
    return HTTPException(status.HTTP_409_CONFLICT, detail="animal_removed")


@asynccontextmanager
async def writing(session: AsyncSession) -> AsyncIterator[None]:
    """One transaction per request; domain refusals become HTTP errors and roll it back."""
    try:
        yield
        await session.commit()
    except FieldError as error:
        await session.rollback()
        raise _field_error(error) from error
    except IntegrityError as error:
        await session.rollback()
        raise _field_error(animals.integrity_field_error(error)) from error
    except AnimalNotFound as error:
        await session.rollback()
        raise _not_found() from error
    except AnimalRemoved as error:
        await session.rollback()
        raise _removed() from error
    except AnimalInUse as error:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="animal_in_use") from error


def _projection_out(projection: Projection) -> ProjectionOut:
    return ProjectionOut(
        development_stage=projection.development_stage,
        dim=projection.dim,
        days_open=projection.days_open,
        breeding_unlocked=projection.breeding_unlocked,
        next_heat=window_out(projection.next_heat),
        pregnancy_check=window_out(projection.pregnancy_check),
        calving=window_out(projection.calving),
        dry_off_date=projection.dry_off_date,
        close_up_date=projection.close_up_date,
        service_bull_id=projection.service_bull_id,
        pending_calvings=sorted(
            spec.due_on
            for spec in projection.reminders
            if spec.kind is ReminderKind.HEIFER_TO_REGISTER
        ),
        warnings=sorted({warning.flag.name for warning in projection.warnings}),
    )


def animal_detail(animal: Animal, projection: Projection) -> AnimalDetail:
    out = AnimalOut.model_validate(animal)
    return AnimalDetail(**out.model_dump(), projection=_projection_out(projection))


@router.post("/animals", operation_id="createAnimal", status_code=status.HTTP_201_CREATED)
async def create_animal(
    body: AnimalCreate,
    ctx: Annotated[RanchContext, Depends(require(Permission.ANIMALS_CREATE))],
    session: Session,
    today: Today,
    outbox: Annotated[Outbox, Depends(get_outbox)],
) -> AnimalCreated:
    """Alta. A nested `dam` or `sire` is created first, in the same transaction."""
    retires_dam = body.dam_status not in (None, DamStatus.VIVA)
    if retires_dam and Permission.ANIMALS_DELETE not in ctx.permissions:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="permission_denied")
    async with writing(session):
        created = await animals.create_animal(session, ctx, body, today, outbox)
    await outbox.send(session)
    detail = animal_detail(created.animal, created.projection)
    return AnimalCreated(**detail.model_dump(), created_ids=[a.id for a in created.created])


@router.get("/animals", operation_id="listAnimals")
async def list_animals(
    ctx: Annotated[RanchContext, Depends(require(Permission.ANIMALS_VIEW))],
    session: Session,
    kind: AnimalKind | None = None,
    sex: Annotated[Sex | None, Query(description="Only this sex (the parent pickers)")] = None,
    q: Annotated[str | None, Query(max_length=60, description="Search by ID or name")] = None,
    group: Annotated[
        GroupFilter | None, Query(description="A group id, or a preset such as GENERAL")
    ] = None,
    breed: Breed | None = None,
    repro: ReproState | None = None,
    repro_group: Annotated[
        ReproGroup | None,
        Query(description="PRENADAS: pregnant or dry. ABIERTAS: neither pregnant nor served"),
    ] = None,
    health: Health | None = None,
    born_from: Annotated[
        dt.date | None, Query(description="Born on or after this date (the bulls' Edad filter)")
    ] = None,
    born_to: Annotated[dt.date | None, Query(description="Born on or before this date")] = None,
    availability: Annotated[
        BullAvailability | None, Query(description="The bulls' Disponibilidad filter")
    ] = None,
    on_ranch: Annotated[
        bool, Query(description="Only bulls on the ranch, EN_RANCHO or AMBOS (bull groups)")
    ] = False,
    removed_reason: Annotated[
        RemovalReason | None, Query(description="Lists the removed animals with this reason")
    ] = None,
    missing_siniiga: Annotated[
        bool, Query(description="Only active animals with no SINIIGA (semen-only bulls need none)")
    ] = False,
    sort: SortKey = "control_id",
    page: Annotated[int, Query(ge=1, le=100_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = PAGE_SIZE,
) -> AnimalPage:
    filters = AnimalFilters(
        kind=kind,
        sex=sex,
        q=q,
        group=group,
        breed=breed,
        repro=repro,
        repro_group=repro_group,
        health=health,
        born_from=born_from,
        born_to=born_to,
        availability=availability,
        on_ranch=on_ranch,
        removed_reason=removed_reason,
        missing_siniiga=missing_siniiga,
        sort=sort,
        page=page,
        page_size=page_size,
    )
    rows, total, missing = await animals.list_animals(session, ctx.ranch_id, filters)
    return AnimalPage(
        items=[AnimalOut.model_validate(row) for row in rows],
        total=total,
        missing_siniiga_count=missing,
        page=page,
        page_size=page_size,
    )


@router.get("/animals/{animal_id}", operation_id="getAnimal")
async def get_animal(
    animal_id: uuid.UUID,
    ctx: Annotated[RanchContext, Depends(require(Permission.ANIMALS_VIEW))],
    session: Session,
    today: Today,
) -> AnimalDetail:
    try:
        animal = await animals.get_animal(session, ctx.ranch_id, animal_id)
    except AnimalNotFound as error:
        raise _not_found() from error
    return animal_detail(animal, await animals.projection_of(session, animal, today))


@router.patch("/animals/{animal_id}", operation_id="updateAnimal")
async def update_animal(
    animal_id: uuid.UUID,
    body: AnimalUpdate,
    ctx: Annotated[RanchContext, Depends(require(Permission.ANIMALS_EDIT))],
    session: Session,
    today: Today,
) -> AnimalDetail:
    async with writing(session):
        animal, projection = await animals.update_animal(session, ctx, animal_id, body, today)
    return animal_detail(animal, projection)


@router.post(
    "/animals/{animal_id}/removal",
    operation_id="removeAnimal",
    response_model=AnimalOut,
    responses={204: {"description": "ERROR_REGISTRO: the animal was deleted"}},
)
async def remove_animal(
    animal_id: uuid.UUID,
    body: AnimalRemoval,
    ctx: Annotated[RanchContext, Depends(require(Permission.ANIMALS_DELETE))],
    session: Session,
    today: Today,
) -> AnimalOut | Response:
    """Baja. ERROR_REGISTRO deletes the animal and its events (204); any other reason keeps
    them and marks the animal REMOVED (200)."""
    async with writing(session):
        animal = await animals.remove_animal(session, ctx, animal_id, body, today)
    if animal is None:
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    return AnimalOut.model_validate(animal)
