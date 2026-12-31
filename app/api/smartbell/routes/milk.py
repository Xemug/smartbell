"""Milk records of the active ranch (`X-Ranch-Id`), docs/domain-model.md §7.3.

    POST   /milk/herd-logs            log the herd's total for a day (re-posting overwrites it)
    GET    /milk/herd-logs            the herd logs in a date range, newest first
    DELETE /milk/herd-logs/{date}     delete one day's herd log
    POST   /milk/cow-logs             log litres per cow and destination; withdrawal warnings
    GET    /milk/cow-logs             one day's cow logs
    GET    /milk/summary              production history in buckets plus the KPI tile
    GET    /milk/cows/{animal_id}     one cow's average and peak day
    GET    /milk/cows/{animal_id}/logs     one cow's logs in a date range (her milking curve)
    DELETE /milk/cow-logs/{animal_id}/{date}/{destination}   delete one cow log
    GET    /milk/prices               the price per litre over time, newest first
    POST   /milk/prices               record a price from a day on (same day: updates it)
    PATCH  /milk/prices/{id}          correct a price or its day
    DELETE /milk/prices/{id}          delete a price

Both POSTs take optional client ids (the offline queue): replaying a stored id writes nothing and
answers what is stored; an id stored elsewhere is a 409 `milk_log_id_conflict`.

Writing takes EVENTS_RECORD (logging is field work, like events); reading takes REPORTS_VIEW.
Prices are money: reading and writing them takes FINANCES.
Field refusals use FastAPI's validation shape, like the animal routes.
"""

import datetime as dt
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import MilkDestination, MilkGranularity
from smartbell.routes.animals import Today
from smartbell.schemas.milk import (
    Bucket,
    CowLogOut,
    CowLogsIn,
    CowLogsOut,
    CowLogWarning,
    CowMilkStats,
    HerdLogIn,
    HerdLogOut,
    LatestDay,
    MilkPriceEdit,
    MilkPriceIn,
    MilkPriceOut,
    MilkSummary,
    PeakDay,
)
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.services import milk
from smartbell.services.animals import AnimalNotFound, AnimalRemoved, FieldError
from smartbell.services.onesignal import Outbox, get_outbox

router = APIRouter(prefix="/milk", tags=["milk"])

Session = Annotated[AsyncSession, Depends(get_session)]
Writer = Annotated[RanchContext, Depends(require(Permission.EVENTS_RECORD))]
Reader = Annotated[RanchContext, Depends(require(Permission.REPORTS_VIEW))]
Messages = Annotated[Outbox, Depends(get_outbox)]
Finances = Annotated[RanchContext, Depends(require(Permission.FINANCES))]


def _field_error(error: FieldError) -> HTTPException:
    return HTTPException(
        error.status, detail=[{"loc": list(error.loc), "type": error.code, "msg": error.msg}]
    )


def _animal_not_found() -> HTTPException:
    # The same answer for another ranch's animal, so ids can't be probed.
    return HTTPException(status.HTTP_404_NOT_FOUND, detail="animal_not_found")


@asynccontextmanager
async def _writing(session: AsyncSession) -> AsyncIterator[None]:
    """One transaction per request; refusals become HTTP errors and roll it back."""
    try:
        yield
        await session.commit()
    except FieldError as error:
        await session.rollback()
        raise _field_error(error) from error
    except AnimalNotFound as error:
        await session.rollback()
        raise _animal_not_found() from error
    except AnimalRemoved as error:
        await session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="animal_removed") from error
    except milk.MilkLogIdConflict as error:
        await session.rollback()
        conflict = {"code": "milk_log_id_conflict", "reason": error.reason}
        raise HTTPException(status.HTTP_409_CONFLICT, detail=conflict) from error
    except milk.HerdLogNotFound as error:
        await session.rollback()
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="herd_log_not_found") from error
    except milk.CowLogNotFound as error:
        await session.rollback()
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="cow_log_not_found") from error
    except milk.MilkPriceNotFound as error:
        await session.rollback()
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="milk_price_not_found") from error


# --- Herd log ----------------------------------------------------------------------------------


@router.post("/herd-logs", response_model=HerdLogOut)
async def put_herd_log(
    body: HerdLogIn, ctx: Writer, session: Session, today: Today, outbox: Messages
) -> HerdLogOut:
    async with _writing(session):
        log = await milk.put_herd_log(
            session, ctx.ranch_id, ctx.user.id, body.date, body.liters(), today, body.id
        )
        out = HerdLogOut.from_log(log)
        await outbox.milk_logged(session, ctx.ranch_id, today)
    await outbox.send(session)
    return out


@router.get("/herd-logs", response_model=list[HerdLogOut])
async def list_herd_logs(
    ctx: Reader,
    session: Session,
    today: Today,
    start: dt.date | None = None,
    end: dt.date | None = None,
) -> list[HerdLogOut]:
    """Defaults to the last 7 days, the shipped app's "Últimos 7 días"."""
    try:
        milk.check_dates(start=start, end=end)
        end = end or today
        start = start or end - dt.timedelta(days=6)
        milk.check_range(start, end, MilkGranularity.WEEK)
    except FieldError as error:
        raise _field_error(error) from error
    logs = await milk.list_herd_logs(session, ctx.ranch_id, start, end)
    return [HerdLogOut.from_log(log) for log in logs]


@router.delete("/herd-logs/{day}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_herd_log(day: dt.date, ctx: Writer, session: Session) -> Response:
    async with _writing(session):
        await milk.delete_herd_log(session, ctx.ranch_id, day)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Cow logs ----------------------------------------------------------------------------------


@router.post("/cow-logs", response_model=CowLogsOut)
async def put_cow_logs(
    body: CowLogsIn, ctx: Writer, session: Session, today: Today, outbox: Messages
) -> CowLogsOut:
    entries = [
        milk.CowEntry(entry.animal_id, entry.destination, entry.liters, entry.id)
        for entry in body.entries
    ]
    async with _writing(session):
        result = await milk.put_cow_logs(
            session, ctx.ranch_id, body.date, entries, today, replace_day=body.replace_day
        )
        out = CowLogsOut(
            logs=[CowLogOut.model_validate(log) for log in result.logs],
            warnings=[
                CowLogWarning(animal_id=animal_id, code=code) for animal_id, code in result.warnings
            ],
        )
        if entries:  # None: `replace_day` only cleared the day.
            await outbox.milk_logged(session, ctx.ranch_id, today)
    await outbox.send(session)
    return out


@router.get("/cow-logs", response_model=list[CowLogOut])
async def list_cow_logs(
    ctx: Reader,
    session: Session,
    today: Today,
    day: Annotated[dt.date | None, Query(alias="date")] = None,
) -> list[CowLogOut]:
    logs = await milk.list_cow_logs(session, ctx.ranch_id, day or today)
    return [CowLogOut.model_validate(log) for log in logs]


@router.delete("/cow-logs/{animal_id}/{day}/{destination}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_cow_log(
    animal_id: uuid.UUID,
    day: dt.date,
    destination: MilkDestination,
    ctx: Writer,
    session: Session,
) -> Response:
    """Deletes one cow's litres for a day and destination (the profile's history list)."""
    async with _writing(session):
        await milk.delete_cow_log(session, ctx.ranch_id, animal_id, day, destination)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/cows/{animal_id}/logs", response_model=list[CowLogOut])
async def cow_history(
    animal_id: uuid.UUID,
    ctx: Reader,
    session: Session,
    today: Today,
    start: dt.date | None = None,
    end: dt.date | None = None,
) -> list[CowLogOut]:
    """One cow's logs, newest first: the last 30 days unless a range is given."""
    try:
        milk.check_dates(start=start, end=end)
        end = end or today
        start = start or end - dt.timedelta(days=29)
        milk.check_range(start, end, MilkGranularity.WEEK)
        logs = await milk.cow_history(session, ctx.ranch_id, animal_id, start, end)
    except FieldError as error:
        raise _field_error(error) from error
    except AnimalNotFound as error:
        raise _animal_not_found() from error
    return [CowLogOut.model_validate(log) for log in logs]


@router.get("/cows/{animal_id}", response_model=CowMilkStats)
async def cow_stats(animal_id: uuid.UUID, ctx: Reader, session: Session) -> CowMilkStats:
    try:
        stats = await milk.cow_stats(session, ctx.ranch_id, animal_id)
    except AnimalNotFound as error:
        raise _animal_not_found() from error
    peak = (
        PeakDay(date=stats.peak_date, liters=stats.peak_liters, dim=stats.peak_dim)
        if stats.peak_date is not None and stats.peak_liters is not None
        else None
    )
    return CowMilkStats(
        animal_id=animal_id,
        days_logged=stats.days_logged,
        total_liters=stats.total_liters,
        avg_daily_liters=stats.avg_daily_liters,
        peak=peak,
    )


# --- Aggregates --------------------------------------------------------------------------------


@router.get("/summary", response_model=MilkSummary)
async def summary(
    ctx: Reader,
    session: Session,
    today: Today,
    granularity: MilkGranularity = MilkGranularity.DAY,
    start: dt.date | None = None,
    end: dt.date | None = None,
) -> MilkSummary:
    """Production history ending `end` (today by default), from `start` (a week before)."""
    try:
        milk.check_dates(start=start, end=end)
        end = end or today
        start = start or end - dt.timedelta(days=6)
        result = await milk.summary(session, ctx.ranch_id, granularity, start, end, today)
    except FieldError as error:
        raise _field_error(error) from error
    latest = (
        LatestDay(
            date=result.latest.date,
            total_liters=result.latest.total_liters,
            liters_per_cow=result.latest_per_cow,
            lactating_cows=result.latest_lactating_cows or 0,
            lactating_fallback=result.latest_lactating_fallback,
            tank_liters=result.latest.tanque_liters,
            tank_liters_per_cow=result.latest_tank_per_cow,
        )
        if result.latest is not None
        else None
    )
    return MilkSummary(
        granularity=granularity,
        start=start,
        end=end,
        lactating_cows=result.lactating_cows,
        latest=latest,
        buckets=[
            Bucket(
                start=bucket.start,
                end=bucket.end,
                total_liters=bucket.total_liters,
                days_logged=bucket.days_logged,
                avg_daily_liters=bucket.avg_daily_liters,
                avg_liters_per_cow=bucket.avg_liters_per_cow,
                by_destination=bucket.by_destination,
                avg_lactating_cows=bucket.avg_lactating_cows,
                lactating_fallback_days=bucket.lactating_fallback_days,
                herd_by_destination=bucket.herd_by_destination,
                avg_daily_by_destination=bucket.avg_daily_by_destination,
            )
            for bucket in result.buckets
        ],
    )


# --- Price per litre ---------------------------------------------------------------------------


@router.get("/prices", response_model=list[MilkPriceOut])
async def list_prices(ctx: Finances, session: Session) -> list[MilkPriceOut]:
    prices = await milk.list_prices(session, ctx.ranch_id)
    return [MilkPriceOut.model_validate(price) for price in prices]


@router.post("/prices", response_model=MilkPriceOut)
async def put_price(
    body: MilkPriceIn, ctx: Finances, session: Session, today: Today
) -> MilkPriceOut:
    async with _writing(session):
        price = await milk.put_price(
            session, ctx.ranch_id, body.effective_on, body.price_per_liter, today
        )
        out = MilkPriceOut.model_validate(price)
    return out


@router.patch("/prices/{price_id}", response_model=MilkPriceOut)
async def edit_price(
    price_id: uuid.UUID, body: MilkPriceEdit, ctx: Finances, session: Session, today: Today
) -> MilkPriceOut:
    async with _writing(session):
        price = await milk.edit_price(
            session, ctx.ranch_id, price_id, body.effective_on, body.price_per_liter, today
        )
        out = MilkPriceOut.model_validate(price)
    return out


@router.delete("/prices/{price_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_price(price_id: uuid.UUID, ctx: Finances, session: Session) -> Response:
    async with _writing(session):
        await milk.delete_price(session, ctx.ranch_id, price_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
