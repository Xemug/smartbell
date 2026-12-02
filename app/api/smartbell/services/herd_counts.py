"""How many cows are in production, day by day (`track-cows-in-production-over-time`).

The animals table holds only today's projection, so the daily job writes one `herd_daily_counts`
row per ranch per day (`record_day`) and re-folds the last weeks from the events
(`refresh_recent`). Milk summaries divide a day's litres by that day's
`lactating`, `/herd/counts` returns the counts in the milk screens' buckets, and the backfill
(`backfill`) rebuilds past days from the events where they allow it.

Counting rules, for the day counted:
- an active cow is `kind = VACA` and status ACTIVE; `lactating`, `dry`, `sick` and
  `in_withdrawal` count active cows only;
- lactating is `lactation_state = LACTANDO`, dry is `SECA`;
- sick is `is_sick`; in withdrawal is `milk_withdrawal_until >= day`;
- heifers are `kind = VAQUILLA`, status ACTIVE;
- bulls on the ranch are `kind = TORO`, status ACTIVE, not available as semen only.
"""

import datetime as dt
import uuid
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, fields
from decimal import Decimal

from sqlalchemy import Integer, and_, case, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from smartbell.domain.repro import EventFact, Projection, ReproSettings, project
from smartbell.enums import (
    AnimalKind,
    AnimalStatus,
    BullAvailability,
    EventType,
    LactationState,
    MilkGranularity,
    RemovalReason,
    Sex,
)
from smartbell.models import Animal, Event, HerdDailyCount, RanchSettings, derive_kind
from smartbell.services.animals import RANCH_TIMEZONE
from smartbell.services.milk import bucket_start, check_range, dialect_insert, next_bucket
from smartbell.services.projection import animal_facts, event_fact, repro_settings

AVG = Decimal("0.01")
# How many past days the daily job re-folds each night, to pick up events entered late.
RECENT_DAYS = 35


@dataclass(frozen=True)
class HerdCounts:
    lactating: int = 0
    dry: int = 0
    sick: int = 0
    in_withdrawal: int = 0
    active_cows: int = 0
    heifers: int = 0
    bulls_on_ranch: int = 0

    def values(self) -> dict[str, int]:
        return {field.name: getattr(self, field.name) for field in fields(self)}


COUNT_NAMES = tuple(field.name for field in fields(HerdCounts))


# --- Today, from the projection ----------------------------------------------------------------


def _count(condition: ColumnElement[bool]) -> ColumnElement[int]:
    return func.coalesce(func.sum(case((condition, 1), else_=0)), 0).cast(Integer)


async def count_day(session: AsyncSession, ranch_id: uuid.UUID, day: dt.date) -> HerdCounts:
    """The ranch's counts from the projection as it stands, which is the projection as of `day`
    once the daily job has re-run the fold."""
    cow = Animal.kind == AnimalKind.VACA
    row = (
        await session.execute(
            select(
                _count(and_(cow, Animal.lactation_state == LactationState.LACTANDO)),
                _count(and_(cow, Animal.lactation_state == LactationState.SECA)),
                _count(and_(cow, Animal.is_sick.is_(True))),
                _count(and_(cow, Animal.milk_withdrawal_until >= day)),
                _count(cow),
                _count(Animal.kind == AnimalKind.VAQUILLA),
                _count(
                    and_(
                        Animal.kind == AnimalKind.TORO,
                        Animal.bull_availability != BullAvailability.SEMEN,
                    )
                ),
            ).where(Animal.ranch_id == ranch_id, Animal.status == AnimalStatus.ACTIVE)
        )
    ).one()
    return HerdCounts(*(int(value) for value in row))


async def record_day(session: AsyncSession, ranch_id: uuid.UUID, day: dt.date) -> HerdCounts:
    """Write (or overwrite) the ranch's row for `day`. The daily job calls it after re-running
    the fold, so a second run the same day rewrites the same row. The caller commits."""
    counts = await count_day(session, ranch_id, day)
    values = counts.values()
    statement = dialect_insert(session, HerdDailyCount).values(
        id=uuid.uuid4(), ranch_id=ranch_id, day=day, **values
    )
    await session.execute(
        statement.on_conflict_do_update(index_elements=["ranch_id", "day"], set_=values)
    )
    return counts


# --- Reading ----------------------------------------------------------------------------------


@dataclass(frozen=True)
class CountBucket:
    start: dt.date
    end: dt.date
    days_recorded: int
    # Each count's average over the recorded days of the bucket; None when it has none.
    averages: dict[str, Decimal] | None
    # The counts on the bucket's last recorded day.
    last_day: dt.date | None
    last: HerdCounts | None


async def buckets(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    granularity: MilkGranularity,
    start: dt.date,
    end: dt.date,
    today: dt.date | None = None,
) -> list[CountBucket]:
    """The counts in the same calendar buckets as `/milk/summary`: whole periods, the first and
    last possibly reaching outside the range, every bucket present. Days without a row are left
    out of the averages, never filled in. Today (when given and in range) is counted live from
    the projection, so it includes what was recorded after the morning's snapshot."""
    check_range(start, end, granularity)
    first = bucket_start(start, granularity)
    last_end = next_bucket(bucket_start(end, granularity), granularity) - dt.timedelta(days=1)
    rows = (
        await session.scalars(
            select(HerdDailyCount)
            .where(HerdDailyCount.ranch_id == ranch_id, HerdDailyCount.day.between(first, last_end))
            .order_by(HerdDailyCount.day)
        )
    ).all()
    by_day = {
        row.day: HerdCounts(**{name: getattr(row, name) for name in COUNT_NAMES}) for row in rows
    }
    if today is not None and first <= today <= last_end:
        by_day[today] = await count_day(session, ranch_id, today)
    by_bucket: dict[dt.date, list[tuple[dt.date, HerdCounts]]] = defaultdict(list)
    for day in sorted(by_day):
        by_bucket[bucket_start(day, granularity)].append((day, by_day[day]))

    result: list[CountBucket] = []
    cursor = first
    while cursor <= end:
        following = next_bucket(cursor, granularity)
        days = by_bucket.get(cursor, [])
        averages = None
        last = None
        if days:
            averages = {
                name: (
                    Decimal(sum(getattr(counts, name) for _, counts in days)) / len(days)
                ).quantize(AVG)
                for name in COUNT_NAMES
            }
            last = days[-1][1]
        result.append(
            CountBucket(
                start=cursor,
                end=following - dt.timedelta(days=1),
                days_recorded=len(days),
                averages=averages,
                last_day=days[-1][0] if days else None,
                last=last,
            )
        )
        cursor = following
    return result


# --- Backfill, from the events ------------------------------------------------------------------


@dataclass(frozen=True)
class AnimalHistory:
    """What the backfill knows about one animal: the facts the fold starts from, its events, and
    the dates it can't see past."""

    animal: Animal
    events: list[EventFact]
    registered_on: dt.date
    removed_on: dt.date | None


def _local_date(moment: dt.datetime) -> dt.date:
    if moment.tzinfo is None:  # SQLite hands back naive UTC.
        moment = moment.replace(tzinfo=dt.UTC)
    return moment.astimezone(RANCH_TIMEZONE).date()


def history_of(animal: Animal, events: Iterable[Event]) -> AnimalHistory | None:
    """None for an animal removed as a registration error: it was never on the ranch."""
    if animal.removed_reason is RemovalReason.ERROR_REGISTRO:
        return None
    facts = [event_fact(event) for event in events]
    altas = [fact.occurred_on for fact in facts if fact.type is EventType.ALTA]
    registered_on = min(altas) if altas else _local_date(animal.created_at)
    removals = [fact.occurred_on for fact in facts if fact.type is EventType.REMOVAL]
    removed_on = min(removals) if removals else None
    if removed_on is None and animal.status is AnimalStatus.REMOVED and animal.removed_at:
        removed_on = _local_date(animal.removed_at)
    return AnimalHistory(animal, facts, registered_on, removed_on)


def _kind(animal: Animal, projection: Projection) -> AnimalKind:
    return derive_kind(animal.sex, projection.development_stage, has_calved=projection.has_calved)


def _tally(counts: dict[str, int], animal: Animal, projection: Projection, day: dt.date) -> None:
    kind = _kind(animal, projection)
    if kind is AnimalKind.VACA:
        counts["active_cows"] += 1
        if projection.lactation_state is LactationState.LACTANDO:
            counts["lactating"] += 1
        elif projection.lactation_state is LactationState.SECA:
            counts["dry"] += 1
        if projection.is_sick:
            counts["sick"] += 1
        until = projection.milk_withdrawal_until
        if until is not None and until >= day:
            counts["in_withdrawal"] += 1
    elif kind is AnimalKind.VAQUILLA:
        counts["heifers"] += 1
    elif kind is AnimalKind.TORO and animal.bull_availability is not BullAvailability.SEMEN:
        counts["bulls_on_ranch"] += 1


def rebuild_day(
    herd: Sequence[AnimalHistory], settings: ReproSettings, day: dt.date
) -> HerdCounts | None:
    """The counts at the end of a past `day`, folding each animal's events dated up to it (an
    animal removed that day no longer counts). None when the day can't be known: a female, or a
    male old enough to be a bull, already born that day was registered after it, so where she was
    and what state she was in are unknown (she may have been bought, or her declared state may be
    newer). A calf or steer registered late can't change any count, so he doesn't block the day."""
    counts = dict.fromkeys(COUNT_NAMES, 0)
    for entry in herd:
        animal = entry.animal
        if animal.birth_date > day:
            continue  # Not born yet.
        if entry.removed_on is not None and entry.removed_on <= day:
            continue
        projection = project(animal_facts(animal), entry.events, settings, day)
        if entry.registered_on > day:
            # Unknown, unless it couldn't have counted anyway: a calf or steer.
            if animal.sex is Sex.HEMBRA or _kind(animal, projection) is AnimalKind.TORO:
                return None
            continue
        if projection.removed:
            continue
        _tally(counts, animal, projection, day)
    return HerdCounts(**counts)


@dataclass(frozen=True)
class BackfillResult:
    ranch_id: uuid.UUID
    start: dt.date | None
    end: dt.date | None
    written: int
    kept: int  # Days that already had a row, left as they were.
    unknown: int  # Days left empty: see `rebuild_day`.


async def _load_herd(
    session: AsyncSession, ranch_id: uuid.UUID
) -> tuple[ReproSettings, list[AnimalHistory]]:
    settings = repro_settings(await session.get_one(RanchSettings, ranch_id))
    animals = list(await session.scalars(select(Animal).where(Animal.ranch_id == ranch_id)))
    events: dict[uuid.UUID, list[Event]] = defaultdict(list)
    for event in await session.scalars(select(Event).where(Event.ranch_id == ranch_id)):
        events[event.animal_id].append(event)
    herd = [
        entry
        for animal in animals
        if (entry := history_of(animal, events.get(animal.id, []))) is not None
    ]
    return settings, herd


def _row(ranch_id: uuid.UUID, day: dt.date, counts: HerdCounts) -> dict[str, object]:
    return {"id": uuid.uuid4(), "ranch_id": ranch_id, "day": day, **counts.values()}


async def refresh_recent(
    session: AsyncSession, ranch_id: uuid.UUID, today: dt.date, days: int = RECENT_DAYS
) -> int:
    """Re-fold the last `days` days before today from the events and overwrite their rows, so an
    event entered late (back-dating is allowed) or after the morning's snapshot corrects them. A
    day that can't be rebuilt (see `rebuild_day`) keeps its row. Returns the rows written. The
    daily job calls it; the caller commits."""
    settings, herd = await _load_herd(session, ranch_id)
    rows = []
    for back in range(days, 0, -1):
        day = today - dt.timedelta(days=back)
        counts = rebuild_day(herd, settings, day)
        if counts is not None and any(entry.registered_on <= day for entry in herd):
            rows.append(_row(ranch_id, day, counts))
    if rows:
        statement = dialect_insert(session, HerdDailyCount).values(rows)
        excluded = {name: getattr(statement.excluded, name) for name in COUNT_NAMES}
        await session.execute(
            statement.on_conflict_do_update(index_elements=["ranch_id", "day"], set_=excluded)
        )
    return len(rows)


async def backfill(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    today: dt.date,
    start: dt.date | None = None,
    end: dt.date | None = None,
) -> BackfillResult:
    """Rebuild the ranch's past days, from its first registration (or `start`) to yesterday (or
    `end`). A day that already has a row keeps it, so running it twice writes nothing the second
    time. The caller commits."""
    settings, herd = await _load_herd(session, ranch_id)

    yesterday = today - dt.timedelta(days=1)
    floor = min((entry.registered_on for entry in herd), default=None)
    if floor is None:
        return BackfillResult(ranch_id, None, None, 0, 0, 0)  # No herd yet: nothing to count.
    start = max(start or floor, floor)
    end = min(end or yesterday, yesterday)
    if start > end:
        return BackfillResult(ranch_id, None, None, 0, 0, 0)

    existing = set(
        await session.scalars(
            select(HerdDailyCount.day).where(
                HerdDailyCount.ranch_id == ranch_id, HerdDailyCount.day.between(start, end)
            )
        )
    )
    written = unknown = 0
    rows: list[dict[str, object]] = []
    day = start
    while day <= end:
        if day not in existing:
            counts = rebuild_day(herd, settings, day)
            if counts is None:
                unknown += 1
            else:
                rows.append(_row(ranch_id, day, counts))
        day += dt.timedelta(days=1)
    for chunk in range(0, len(rows), 500):
        statement = dialect_insert(session, HerdDailyCount).values(rows[chunk : chunk + 500])
        await session.execute(statement.on_conflict_do_nothing(index_elements=["ranch_id", "day"]))
        written += len(rows[chunk : chunk + 500])
    return BackfillResult(ranch_id, start, end, written, len(existing), unknown)
