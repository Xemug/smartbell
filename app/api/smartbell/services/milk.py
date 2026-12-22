"""Milk records (docs/domain-model.md §7.3): the herd's daily total, each cow's litres by
destination, and the aggregates the milk screens, the dashboard tile and the profile read.

Writes are upserts. The herd log is unique per (ranch, day) and a cow log per (cow, day,
destination), so re-entering a value overwrites it, and two requests at once can't duplicate it.
"""

import datetime as dt
import uuid
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import (
    AnimalKind,
    AnimalStatus,
    LactationState,
    MilkDestination,
    MilkGranularity,
    MilkWarning,
    Sex,
)
from smartbell.models import (
    Animal,
    HerdDailyCount,
    MilkCowLog,
    MilkHerdLog,
    MilkLogId,
    MilkPrice,
)
from smartbell.services.animals import AnimalNotFound, AnimalRemoved, FieldError, get_animal

CENTS = Decimal("0.01")

# The longest history one request may ask for: ten years of buckets, or one year of days.
MAX_RANGE_DAYS = 3660
MAX_DAY_BUCKETS = 366


class HerdLogNotFound(Exception):
    pass


def _invalid(loc: Sequence[str | int], code: str, msg: str) -> FieldError:
    """A 422 whose `loc` is complete, starting with "body" or "query"."""
    return FieldError(422, [str(part) for part in loc], code, msg)


def _log_date(day: dt.date | None, today: dt.date) -> dt.date:
    """A log is for a day that has started: today by default, back-dating allowed (S2 edits)."""
    day = day or today
    if day > today:
        raise _invalid(("body", "date"), "date_in_future", "La fecha no puede ser futura")
    return day


def dialect_insert(session: AsyncSession, model: type[Any]) -> Any:
    """The dialect's INSERT, which has `on_conflict_do_update` on both PostgreSQL and SQLite."""
    dialect = session.get_bind().dialect.name
    return (postgresql.insert if dialect == "postgresql" else sqlite.insert)(model)


def _round(value: Decimal) -> Decimal:
    return value.quantize(CENTS)


# --- Herd log ----------------------------------------------------------------------------------


class MilkLogIdConflict(Exception):
    """A 409: the client id was accepted for another log (`other_log`: another ranch, day, cow or
    destination), or for a herd log that has been deleted since (`deleted`)."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


async def _herd_replay(
    session: AsyncSession, ranch_id: uuid.UUID, log_id: uuid.UUID, day: dt.date | None
) -> MilkHerdLog | None:
    """The day's herd log when `log_id` was accepted before (a replay), else None."""
    known = await session.get(MilkLogId, log_id, populate_existing=True)
    if known is None:
        return None
    if known.ranch_id != ranch_id or known.animal_id is not None:
        raise MilkLogIdConflict("other_log")
    if day is not None and known.date != day:
        raise MilkLogIdConflict("other_log")
    stored = await session.scalar(
        select(MilkHerdLog)
        .where(MilkHerdLog.ranch_id == ranch_id, MilkHerdLog.date == known.date)
        .execution_options(populate_existing=True)
    )
    if stored is None:
        raise MilkLogIdConflict("deleted")
    return stored


def herd_values(liters: Mapping[MilkDestination, Decimal]) -> dict[str, Decimal]:
    """The herd log's litre columns for litres by destination (missing ones are zero)."""
    by = {destination: liters.get(destination, Decimal(0)) for destination in MilkDestination}
    return {
        "tanque_liters": by[MilkDestination.TANQUE],
        "becerras_liters": by[MilkDestination.BECERRAS],
        "antibioticos_liters": by[MilkDestination.ANTIBIOTICOS],
        "total_liters": sum(by.values(), Decimal(0)),
    }


async def put_herd_log(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    user_id: uuid.UUID,
    day: dt.date | None,
    liters: Mapping[MilkDestination, Decimal],
    today: dt.date,
    log_id: uuid.UUID | None = None,
) -> MilkHerdLog:
    """Logs the herd's litres by destination for a day, overwriting that day's log if there is
    one. A destination left out counts as zero; `total_liters` is their sum.

    With a client id (offline queue), every accepted id is kept in `milk_log_ids`. A replay of
    one answers the day's log as it is now and overwrites nothing, so a late replay can't undo a
    correction made since, nor bring back a deleted log (409 `deleted`). A new id for a day
    already logged (a second device) overwrites it: the last write wins.
    """
    if log_id is not None and (replay := await _herd_replay(session, ranch_id, log_id, day)):
        return replay
    day = _log_date(day, today)
    values = herd_values(liters)
    statement = dialect_insert(session, MilkHerdLog).values(
        id=uuid.uuid4(), ranch_id=ranch_id, date=day, entered_by=user_id, **values
    )
    statement = statement.on_conflict_do_update(
        index_elements=["ranch_id", "date"], set_={**values, "entered_by": user_id}
    )
    try:
        async with session.begin_nested():
            if log_id is not None:
                session.add(MilkLogId(id=log_id, ranch_id=ranch_id, date=day))
                await session.flush()
            await session.execute(statement)
    except IntegrityError:
        # The same client id accepted at the same moment by another request.
        if log_id is None:
            raise
        if (replay := await _herd_replay(session, ranch_id, log_id, day)) is not None:
            return replay
        raise
    return (
        await session.scalars(
            select(MilkHerdLog)
            .where(MilkHerdLog.ranch_id == ranch_id, MilkHerdLog.date == day)
            .execution_options(populate_existing=True)
        )
    ).one()


async def list_herd_logs(
    session: AsyncSession, ranch_id: uuid.UUID, start: dt.date, end: dt.date
) -> Sequence[MilkHerdLog]:
    """The ranch's herd logs between two days (inclusive), newest first."""
    return (
        await session.scalars(
            select(MilkHerdLog)
            .where(MilkHerdLog.ranch_id == ranch_id, MilkHerdLog.date.between(start, end))
            .order_by(MilkHerdLog.date.desc())
        )
    ).all()


async def delete_herd_log(session: AsyncSession, ranch_id: uuid.UUID, day: dt.date) -> None:
    result = await session.execute(
        delete(MilkHerdLog).where(MilkHerdLog.ranch_id == ranch_id, MilkHerdLog.date == day)
    )
    if not result.rowcount:  # type: ignore[attr-defined]
        raise HerdLogNotFound


# --- Cow logs ----------------------------------------------------------------------------------


class CowLogNotFound(Exception):
    pass


async def cow_history(
    session: AsyncSession, ranch_id: uuid.UUID, animal_id: uuid.UUID, start: dt.date, end: dt.date
) -> Sequence[MilkCowLog]:
    """One cow's logs between two days (inclusive), newest first. Another ranch's cow is a
    not-found, so ids can't be probed; a removed cow's history still reads."""
    animal = await session.get(Animal, animal_id)
    if animal is None or animal.ranch_id != ranch_id:
        raise AnimalNotFound
    return (
        await session.scalars(
            select(MilkCowLog)
            .where(
                MilkCowLog.ranch_id == ranch_id,
                MilkCowLog.animal_id == animal_id,
                MilkCowLog.date.between(start, end),
            )
            .order_by(MilkCowLog.date.desc(), MilkCowLog.destination)
        )
    ).all()


async def delete_cow_log(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    animal_id: uuid.UUID,
    day: dt.date,
    destination: MilkDestination,
) -> None:
    """Deletes one row. A queued replay of it later leaves it deleted: replays never rewrite a
    cow whose ids were all accepted before (see `put_cow_logs`)."""
    result = await session.execute(
        delete(MilkCowLog).where(
            MilkCowLog.ranch_id == ranch_id,
            MilkCowLog.animal_id == animal_id,
            MilkCowLog.date == day,
            MilkCowLog.destination == destination,
        )
    )
    if not result.rowcount:  # type: ignore[attr-defined]
        raise CowLogNotFound


def in_withdrawal(animal: Animal, day: dt.date) -> bool:
    """Whether the cow's milk is withheld on `day`.

    The projection keeps only the end of the current withdrawal (`milk_withdrawal_until`), so a
    back-dated log before the treatment that started it also counts as in withdrawal.
    """
    until = animal.milk_withdrawal_until
    return until is not None and day <= until


def withdrawal_warning(
    animal: Animal, day: dt.date, destination: MilkDestination
) -> MilkWarning | None:
    withheld = in_withdrawal(animal, day)
    if withheld and destination is MilkDestination.TANQUE:
        return MilkWarning.WITHDRAWAL_TO_TANK
    if not withheld and destination is MilkDestination.ANTIBIOTICOS:
        return MilkWarning.ANTIBIOTICS_OUTSIDE_WITHDRAWAL
    return None


@dataclass(frozen=True)
class CowEntry:
    animal_id: uuid.UUID
    destination: MilkDestination
    liters: Decimal
    id: uuid.UUID | None = None  # The client's id for the row.


@dataclass(frozen=True)
class CowLogsResult:
    logs: list[MilkCowLog]
    warnings: list[tuple[uuid.UUID, MilkWarning]]


async def put_cow_logs(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    day: dt.date | None,
    entries: Sequence[CowEntry],
    today: dt.date,
    *,
    replace_day: bool = True,
) -> CowLogsResult:
    """Logs litres per cow and destination for one day. Each cow named in the body has her day
    replaced: a destination left out is cleared, so moving litres from TANQUE to ANTIBIOTICOS
    doesn't count them twice. With `replace_day=False` only the destinations named are set and
    her others stay as they are.

    Every cow must be an active female of the ranch; one bad entry refuses the whole body. Logs
    that break the withdrawal rule are saved and come back as warnings.

    Client ids (offline queue): every accepted id is kept in `milk_log_ids`. Replays are judged
    per cow: a cow whose entries all carry ids accepted before for her, that day and destination,
    is left as she is now (a row deleted or replaced since stays so), even if she was removed
    since. Every other cow in the body has her day replaced as always (a second device's log of
    the same cow: the last write wins). So a queued body that gained a cow before its retry
    writes only the new cow. With `replace_day=False` they are judged per entry instead: an entry
    accepted before is left as it is now, even next to a new one. An id stored for another ranch,
    day, cow or destination is a 409.
    """
    day = _log_date(day, today)
    seen: set[tuple[uuid.UUID, MilkDestination]] = set()
    seen_ids: set[uuid.UUID] = set()
    for index, entry in enumerate(entries):
        key = (entry.animal_id, entry.destination)
        if key in seen:
            raise _invalid(
                ("body", "entries", index),
                "duplicate_entry",
                "La vaca ya tiene litros para ese destino",
            )
        seen.add(key)
        if entry.id is not None:
            if entry.id in seen_ids:
                raise _invalid(
                    ("body", "entries", index, "id"), "duplicate_id", "El id ya está en el envío"
                )
            seen_ids.add(entry.id)
    stored_ids = await _stored_cow_log_ids(session, ranch_id, day, entries)

    ids = list(dict.fromkeys(entry.animal_id for entry in entries))
    # A cow with any new entry (no id, or an id not accepted before) is written; the rest replay.
    fresh = {entry.animal_id for entry in entries if entry.id not in stored_ids}
    writes = [
        entry
        for entry in entries
        if (entry.animal_id in fresh if replace_day else entry.id not in stored_ids)
    ]
    write_ids = [animal_id for animal_id in ids if animal_id in fresh]
    animals: dict[uuid.UUID, Animal] = {}
    if writes:
        # The whole body, so a refusal names the entry's index in it.
        animals = await _writable_cows(session, ranch_id, entries, write_ids)
    if replayed := [animal_id for animal_id in ids if animal_id not in fresh]:
        # Already stored: answered even if the cow was removed since, as an event replay is.
        animals |= {
            animal.id: animal
            for animal in await session.scalars(
                select(Animal).where(Animal.ranch_id == ranch_id, Animal.id.in_(replayed))
            )
        }
    if writes:
        try:
            async with session.begin_nested():
                for entry in writes:
                    if entry.id is not None and entry.id not in stored_ids:
                        session.add(
                            MilkLogId(
                                id=entry.id,
                                ranch_id=ranch_id,
                                date=day,
                                animal_id=entry.animal_id,
                                destination=entry.destination.value,
                            )
                        )
                await session.flush()
                if replace_day:
                    await _clear_cow_days(session, ranch_id, day, write_ids)
                await _upsert_cow_logs(session, ranch_id, day, writes)
        except IntegrityError:
            # A client id accepted for another row at the same moment: a 409, as if seen first.
            if not seen_ids:
                raise
            await _stored_cow_log_ids(session, ranch_id, day, entries)
            raise
    logs = await list_cow_logs(session, ranch_id, day, ids)
    # From the rows as they are now, so a replayed cow corrected since isn't warned about the
    # body's destinations. A written cow's rows are the body's entries, plus the destinations she
    # already had when her day isn't replaced.
    warnings = [
        (log.animal_id, warning)
        for log in logs
        # A replayed cow deleted since has no animal left.
        if log.animal_id in animals
        and (warning := withdrawal_warning(animals[log.animal_id], day, log.destination))
        is not None
    ]
    return CowLogsResult(logs=list(logs), warnings=warnings)


async def _writable_cows(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    entries: Sequence[CowEntry],
    ids: Sequence[uuid.UUID],
) -> dict[uuid.UUID, Animal]:
    # Each cow's row is locked until commit, in id order so two bodies can't deadlock. Without
    # it, two replacements of one cow's empty day both delete nothing and both insert, keeping
    # two destinations. FOR NO KEY UPDATE conflicts with itself but not with the key-share locks
    # of FK checks, so inserting other records of the cow isn't held up. (SQLite has no row
    # locks; its writes are serialized anyway.)
    found = await session.scalars(
        select(Animal)
        .where(Animal.ranch_id == ranch_id, Animal.id.in_(ids))
        .order_by(Animal.id)
        .with_for_update(key_share=True)
    )
    animals = {animal.id: animal for animal in found}
    for index, entry in enumerate(entries):
        if entry.animal_id not in ids:
            continue  # a replayed cow: nothing is written for her
        animal = animals.get(entry.animal_id)
        if animal is None:
            raise AnimalNotFound  # also another ranch's cow, so ids can't be probed
        if animal.status is AnimalStatus.REMOVED:
            raise AnimalRemoved
        if animal.sex is not Sex.HEMBRA:
            raise _invalid(
                ("body", "entries", index, "animal_id"), "not_a_cow", "Solo las hembras dan leche"
            )
    return animals


async def _stored_cow_log_ids(
    session: AsyncSession, ranch_id: uuid.UUID, day: dt.date, entries: Sequence[CowEntry]
) -> set[uuid.UUID]:
    """The entries' client ids accepted before, each for that entry's cow, day and destination
    (a 409 otherwise). The row may have been replaced or deleted since."""
    wanted = {entry.id: entry for entry in entries if entry.id is not None}
    if not wanted:
        return set()
    known = list(
        await session.scalars(
            select(MilkLogId)
            .where(MilkLogId.id.in_(wanted))
            .execution_options(populate_existing=True)
        )
    )
    for row in known:
        entry = wanted[row.id]
        if (row.ranch_id, row.date, row.animal_id, row.destination) != (
            ranch_id,
            day,
            entry.animal_id,
            entry.destination.value,
        ):
            raise MilkLogIdConflict("other_log")
    return {row.id for row in known}


async def _clear_cow_days(
    session: AsyncSession, ranch_id: uuid.UUID, day: dt.date, ids: Sequence[uuid.UUID]
) -> None:
    await session.execute(
        delete(MilkCowLog).where(
            MilkCowLog.ranch_id == ranch_id, MilkCowLog.date == day, MilkCowLog.animal_id.in_(ids)
        )
    )


async def _upsert_cow_logs(
    session: AsyncSession, ranch_id: uuid.UUID, day: dt.date, entries: Sequence[CowEntry]
) -> None:
    # An upsert even after clearing the day, as a backstop to the lock in `_writable_cows`.
    statement = dialect_insert(session, MilkCowLog).values(
        [
            {
                "id": uuid.uuid4(),
                "ranch_id": ranch_id,
                "animal_id": entry.animal_id,
                "date": day,
                "liters": entry.liters,
                "destination": entry.destination,
            }
            for entry in entries
        ]
    )
    await session.execute(
        statement.on_conflict_do_update(
            index_elements=["animal_id", "date", "destination"],
            set_={"liters": statement.excluded.liters},
        )
    )


async def list_cow_logs(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    day: dt.date,
    animal_ids: Sequence[uuid.UUID] | None = None,
) -> Sequence[MilkCowLog]:
    """A day's cow logs, so the per-cow screen can drop the cows already logged."""
    query = select(MilkCowLog).where(MilkCowLog.ranch_id == ranch_id, MilkCowLog.date == day)
    if animal_ids is not None:
        query = query.where(MilkCowLog.animal_id.in_(animal_ids))
    query = query.order_by(MilkCowLog.animal_id, MilkCowLog.destination)
    return (await session.scalars(query.execution_options(populate_existing=True))).all()


@dataclass(frozen=True)
class CowStats:
    days_logged: int
    total_liters: Decimal
    avg_daily_liters: Decimal | None
    peak_date: dt.date | None
    peak_liters: Decimal | None
    peak_dim: int | None


async def cow_stats(session: AsyncSession, ranch_id: uuid.UUID, animal_id: uuid.UUID) -> CowStats:
    """The cow's average litres per logged day and her peak day (all destinations summed)."""
    animal = await get_animal(session, ranch_id, animal_id)
    daily = func.sum(MilkCowLog.liters)
    rows = (
        await session.execute(
            select(MilkCowLog.date, daily)
            .where(MilkCowLog.ranch_id == ranch_id, MilkCowLog.animal_id == animal_id)
            .group_by(MilkCowLog.date)
        )
    ).all()
    if not rows:
        return CowStats(0, Decimal(0), None, None, None, None)
    totals = [(day, Decimal(liters)) for day, liters in rows]
    total = sum((liters for _, liters in totals), Decimal(0))
    # Highest litres; the earliest day wins a tie.
    peak_date, peak_liters = max(totals, key=lambda row: (row[1], -row[0].toordinal()))
    calving = animal.last_calving_date
    dim = (peak_date - calving).days if calving is not None and peak_date >= calving else None
    return CowStats(
        days_logged=len(totals),
        total_liters=_round(total),
        avg_daily_liters=_round(total / len(totals)),
        peak_date=peak_date,
        peak_liters=_round(peak_liters),
        peak_dim=dim,
    )


# --- Aggregates --------------------------------------------------------------------------------


def bucket_start(day: dt.date, granularity: MilkGranularity) -> dt.date:
    match granularity:
        case MilkGranularity.DAY:
            return day
        case MilkGranularity.WEEK:
            return day - dt.timedelta(days=day.weekday())  # Monday
        case MilkGranularity.MONTH:
            return day.replace(day=1)
        case MilkGranularity.QUARTER:
            return dt.date(day.year, (day.month - 1) // 3 * 3 + 1, 1)
        case MilkGranularity.SEMESTER:
            return dt.date(day.year, 1 if day.month <= 6 else 7, 1)
        case MilkGranularity.YEAR:
            return dt.date(day.year, 1, 1)


def next_bucket(start: dt.date, granularity: MilkGranularity) -> dt.date:
    def add_months(months: int) -> dt.date:
        index = start.year * 12 + start.month - 1 + months
        return dt.date(index // 12, index % 12 + 1, 1)

    match granularity:
        case MilkGranularity.DAY:
            return start + dt.timedelta(days=1)
        case MilkGranularity.WEEK:
            return start + dt.timedelta(days=7)
        case MilkGranularity.MONTH:
            return add_months(1)
        case MilkGranularity.QUARTER:
            return add_months(3)
        case MilkGranularity.SEMESTER:
            return add_months(6)
        case MilkGranularity.YEAR:
            return add_months(12)


# Query dates outside these bounds are refused, so bucket and default-range arithmetic can't
# overflow `datetime.date`.
MIN_QUERY_DATE = dt.date(1900, 1, 1)
MAX_QUERY_DATE = dt.date(2999, 12, 31)


def check_dates(**days: dt.date | None) -> None:
    for name, day in days.items():
        if day is not None and not MIN_QUERY_DATE <= day <= MAX_QUERY_DATE:
            raise _invalid(("query", name), "date_out_of_range", "Fecha fuera de rango")


def check_range(start: dt.date, end: dt.date, granularity: MilkGranularity) -> None:
    if start > end:
        raise _invalid(("query", "start"), "start_after_end", "El inicio es posterior al fin")
    span = (end - start).days + 1
    limit = MAX_DAY_BUCKETS if granularity is MilkGranularity.DAY else MAX_RANGE_DAYS
    if span > limit:
        raise _invalid(("query", "start"), "range_too_long", f"El rango supera {limit} días")


async def lactating_cows(session: AsyncSession, ranch_id: uuid.UUID) -> int:
    count = await session.scalar(
        select(func.count())
        .select_from(Animal)
        .where(
            Animal.ranch_id == ranch_id,
            Animal.status == AnimalStatus.ACTIVE,
            Animal.kind == AnimalKind.VACA,  # The same rule as the daily herd counts.
            Animal.lactation_state == LactationState.LACTANDO,
        )
    )
    return count or 0


async def lactating_by_day(
    session: AsyncSession, ranch_id: uuid.UUID, first: dt.date, last: dt.date
) -> dict[dt.date, int]:
    """The recorded `lactating` of each day between two days (inclusive) that has a record."""
    rows = await session.execute(
        select(HerdDailyCount.day, HerdDailyCount.lactating).where(
            HerdDailyCount.ranch_id == ranch_id, HerdDailyCount.day.between(first, last)
        )
    )
    return {day: lactating for day, lactating in rows}


def per_cow(liters: Decimal, cows: int | Decimal) -> Decimal | None:
    return _round(liters / cows) if cows else None


@dataclass(frozen=True)
class BucketTotals:
    start: dt.date
    end: dt.date
    total_liters: Decimal
    days_logged: int
    avg_daily_liters: Decimal | None
    avg_liters_per_cow: Decimal | None
    by_destination: dict[MilkDestination, Decimal]
    # The cows the per-cow value divides by: the recorded `lactating` averaged over the logged
    # days, today's count standing in for the days with no record (`lactating_fallback_days`).
    avg_lactating_cows: Decimal | None = None
    lactating_fallback_days: int = 0
    # The herd logs' litres by destination: summed, and averaged over the logged days.
    herd_by_destination: dict[MilkDestination, Decimal] = field(default_factory=dict)
    avg_daily_by_destination: dict[MilkDestination, Decimal] = field(default_factory=dict)


@dataclass(frozen=True)
class Summary:
    lactating_cows: int
    latest: MilkHerdLog | None
    latest_per_cow: Decimal | None
    buckets: list[BucketTotals]
    # The cows the latest day's per-cow value divides by, and whether that was today's count
    # because the day has no record.
    latest_lactating_cows: int | None = None
    latest_lactating_fallback: bool = False
    # The latest day's tank litres per cow: the "Leche en tanque" KPI (milk for sale).
    latest_tank_per_cow: Decimal | None = None


async def summary(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    granularity: MilkGranularity,
    start: dt.date,
    end: dt.date,
    today: dt.date | None = None,
) -> Summary:
    """Production history in buckets covering `start`..`end`, plus the latest day's KPI.

    Buckets are whole calendar periods (a Monday-start week, a month…), so the first and last may
    reach outside the range; every bucket in between is present, empty ones with zeros. Litres
    per cow divide the average daily litres by the cows lactating on the logged days, as the daily
    job recorded them in `herd_daily_counts`; a logged day with no record counts today's lactating
    cows instead, and the bucket says how many days did.
    """
    check_range(start, end, granularity)
    cows = await lactating_cows(session, ranch_id)
    first = bucket_start(start, granularity)
    last_end = next_bucket(bucket_start(end, granularity), granularity) - dt.timedelta(days=1)

    herd = (
        await session.execute(
            select(
                MilkHerdLog.date,
                MilkHerdLog.total_liters,
                MilkHerdLog.tanque_liters,
                MilkHerdLog.becerras_liters,
                MilkHerdLog.antibioticos_liters,
            ).where(MilkHerdLog.ranch_id == ranch_id, MilkHerdLog.date.between(first, last_end))
        )
    ).all()
    cow_rows = (
        await session.execute(
            select(MilkCowLog.date, MilkCowLog.destination, func.sum(MilkCowLog.liters))
            .where(MilkCowLog.ranch_id == ranch_id, MilkCowLog.date.between(first, last_end))
            .group_by(MilkCowLog.date, MilkCowLog.destination)
        )
    ).all()

    recorded = await lactating_by_day(session, ranch_id, first, last_end)
    if today is not None:
        recorded[today] = cows  # Today is counted live, after the morning's snapshot.

    herd_by_bucket: dict[dt.date, list[Decimal]] = defaultdict(list)
    cows_by_bucket: dict[dt.date, list[int | None]] = defaultdict(list)
    herd_destinations: dict[dt.date, dict[MilkDestination, Decimal]] = defaultdict(
        lambda: {destination: Decimal(0) for destination in MilkDestination}
    )
    for day, liters, tanque, becerras, antibioticos in herd:
        key = bucket_start(day, granularity)
        herd_by_bucket[key].append(Decimal(liters))
        cows_by_bucket[key].append(recorded.get(day))
        for destination, value in (
            (MilkDestination.TANQUE, tanque),
            (MilkDestination.BECERRAS, becerras),
            (MilkDestination.ANTIBIOTICOS, antibioticos),
        ):
            herd_destinations[key][destination] += Decimal(value)
    destinations: dict[dt.date, dict[MilkDestination, Decimal]] = defaultdict(
        lambda: {destination: Decimal(0) for destination in MilkDestination}
    )
    for day, destination, liters in cow_rows:
        destinations[bucket_start(day, granularity)][MilkDestination(destination)] += Decimal(
            liters
        )

    buckets: list[BucketTotals] = []
    cursor = first
    while cursor <= end:
        following = next_bucket(cursor, granularity)
        days = herd_by_bucket.get(cursor, [])
        total = sum(days, Decimal(0))
        average = total / len(days) if days else None
        day_cows = cows_by_bucket.get(cursor, [])
        fallback_days = sum(1 for count in day_cows if count is None)
        avg_cows = (
            Decimal(sum(cows if count is None else count for count in day_cows)) / len(day_cows)
            if day_cows
            else None
        )
        buckets.append(
            BucketTotals(
                start=cursor,
                end=following - dt.timedelta(days=1),
                total_liters=_round(total),
                days_logged=len(days),
                avg_daily_liters=_round(average) if average is not None else None,
                avg_liters_per_cow=(
                    per_cow(average, avg_cows)
                    if average is not None and avg_cows is not None
                    else None
                ),
                by_destination={
                    destination: _round(liters)
                    for destination, liters in destinations[cursor].items()
                },
                avg_lactating_cows=_round(avg_cows) if avg_cows is not None else None,
                lactating_fallback_days=fallback_days,
                herd_by_destination={
                    destination: _round(value)
                    for destination, value in herd_destinations[cursor].items()
                },
                avg_daily_by_destination=(
                    {
                        destination: _round(value / len(days))
                        for destination, value in herd_destinations[cursor].items()
                    }
                    if days
                    else {}
                ),
            )
        )
        cursor = following

    latest = await session.scalar(
        select(MilkHerdLog)
        .where(MilkHerdLog.ranch_id == ranch_id, MilkHerdLog.date <= end)
        .order_by(MilkHerdLog.date.desc())
        .limit(1)
    )
    latest_cows = None
    if latest is not None:
        latest_cows = (
            cows
            if latest.date == today
            else (await lactating_by_day(session, ranch_id, latest.date, latest.date)).get(
                latest.date
            )
        )
    latest_fallback = latest is not None and latest_cows is None
    if latest is not None and latest_cows is None:
        latest_cows = cows
    return Summary(
        lactating_cows=cows,
        latest=latest,
        latest_per_cow=(
            per_cow(latest.total_liters, latest_cows)
            if latest is not None and latest_cows is not None
            else None
        ),
        buckets=buckets,
        latest_lactating_cows=latest_cows,
        latest_lactating_fallback=latest_fallback,
        latest_tank_per_cow=(
            per_cow(latest.tanque_liters, latest_cows)
            if latest is not None and latest_cows is not None
            else None
        ),
    )


# --- Price per litre ---------------------------------------------------------------------------


class MilkPriceNotFound(Exception):
    pass


def _price_day(day: dt.date, today: dt.date) -> dt.date:
    if day > today:
        raise _invalid(("body", "effective_on"), "date_in_future", "La fecha no puede ser futura")
    return day


async def list_prices(session: AsyncSession, ranch_id: uuid.UUID) -> Sequence[MilkPrice]:
    """Every price of the ranch, newest first."""
    return (
        await session.scalars(
            select(MilkPrice)
            .where(MilkPrice.ranch_id == ranch_id)
            .order_by(MilkPrice.effective_on.desc())
        )
    ).all()


async def price_on(session: AsyncSession, ranch_id: uuid.UUID, day: dt.date) -> MilkPrice | None:
    """The price that applies on `day`: the latest one on or before it, None before the first."""
    return (
        await session.scalars(
            select(MilkPrice)
            .where(MilkPrice.ranch_id == ranch_id, MilkPrice.effective_on <= day)
            .order_by(MilkPrice.effective_on.desc())
            .limit(1)
        )
    ).first()


async def put_price(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    day: dt.date | None,
    price: Decimal,
    today: dt.date,
) -> MilkPrice:
    """Records the price from a day on (today by default). A day that already has one is updated
    and keeps its id."""
    day = _price_day(day or today, today)
    statement = dialect_insert(session, MilkPrice).values(
        id=uuid.uuid4(), ranch_id=ranch_id, effective_on=day, price_per_liter=price
    )
    await session.execute(
        statement.on_conflict_do_update(
            index_elements=["ranch_id", "effective_on"], set_={"price_per_liter": price}
        )
    )
    return (
        await session.scalars(
            select(MilkPrice)
            .where(MilkPrice.ranch_id == ranch_id, MilkPrice.effective_on == day)
            .execution_options(populate_existing=True)
        )
    ).one()


async def _get_price(session: AsyncSession, ranch_id: uuid.UUID, price_id: uuid.UUID) -> MilkPrice:
    """The price, locked for the change: one deleted meanwhile is a not-found. So is another
    ranch's, so ids can't be probed."""
    price = await session.get(MilkPrice, price_id, with_for_update=True)
    if price is None or price.ranch_id != ranch_id:
        raise MilkPriceNotFound
    return price


async def edit_price(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    price_id: uuid.UUID,
    day: dt.date | None,
    price: Decimal | None,
    today: dt.date,
) -> MilkPrice:
    """Corrects a price; what is None stays. Moving it to a day that has another price is refused
    (409): unlike adding, it would silently drop one of the two."""
    row = await _get_price(session, ranch_id, price_id)
    if day is not None and day != row.effective_on:
        row.effective_on = _price_day(day, today)
    if price is not None:
        row.price_per_liter = price
    try:
        async with session.begin_nested():
            await session.flush()
    except IntegrityError as error:
        raise FieldError(
            409, ["body", "effective_on"], "price_date_taken", "Ese día ya tiene un precio"
        ) from error
    return row


async def delete_price(session: AsyncSession, ranch_id: uuid.UUID, price_id: uuid.UUID) -> None:
    await session.delete(await _get_price(session, ranch_id, price_id))
    await session.flush()
