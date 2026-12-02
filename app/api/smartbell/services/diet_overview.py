"""The herd's diets and feed cost over time (docs/roadmap/herd-diet-and-feed-cost-overview.md).

Everything is rebuilt from the bitácora, day by day:

- **On the ranch** from the animal's first record (her ALTA, or an earlier back-dated event) until
  the day of her removal, which no longer counts. Days before her first record are unknown, so
  she isn't counted on them. Semen-only bulls are never on the ranch.
- **Her diet** on a day is her latest diet change on or before it: a DIET_CHANGE, or one made
  alongside an ILLNESS or ACCIDENT (the profile's diet history reads both). It holds until the
  next one or her removal.
- **Her potrero** on a day comes from her moves (GROUP_CHANGE, or one made alongside an illness):
  the last move on or before the day, else where the first move took her from. An animal never
  moved has no history, so her current potrero is used, and the bucket counts her in
  `avg_animals_group_from_current`. When her current potrero isn't where her last move took her
  (some moves, like back to General from the profile, write no event), the current one holds from
  today. No group and the ranch's General group are one potrero, General.

Free-text diet names are merged by trimmed, case-insensitive name (and type, when present); the
spelling used most often names the group.

A bucket covers its whole calendar period, like `/milk/summary`, but only days up to today count:
averages are per counted day. Feed cost per litre is the feed cost of the days with a milk log
divided by their litres, so a day without milk doesn't make feed look free or milk look dear.
Herd-wide, litres are the herd log's; for one potrero they are her cows' per-cow logs, since the
herd log has no potrero.
"""

import datetime as dt
import uuid
from bisect import bisect_right
from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from enum import StrEnum
from itertools import pairwise
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import AnimalStatus, BullAvailability, EventType, GroupPreset, MilkGranularity
from smartbell.models import Animal, Event, Group, MilkCowLog, MilkHerdLog
from smartbell.services.animals import RANCH_TIMEZONE
from smartbell.services.milk import bucket_start, check_range, next_bucket

CENTS = Decimal("0.01")
ZERO = Decimal(0)

DIET_TYPES = frozenset({EventType.DIET_CHANGE, EventType.ILLNESS, EventType.ACCIDENT})
GROUP_TYPES = frozenset({EventType.GROUP_CHANGE, EventType.ILLNESS, EventType.ACCIDENT})


class GroupNotFound(Exception):
    pass


class LitersSource(StrEnum):
    HERD_LOG = "HERD_LOG"  # The ranch's daily total.
    COW_LOGS = "COW_LOGS"  # The per-cow logs of the potrero's animals.


DietKey = tuple[str, str]  # (name, type) folded; type "" when absent.


@dataclass(frozen=True)
class Diet:
    key: DietKey
    daily_kg: Decimal | None
    daily_cost: Decimal | None


def _fold(text: str | None) -> str:
    return " ".join((text or "").split()).casefold()


def _decimal(value: Any) -> Decimal | None:
    return None if value is None else Decimal(str(value))


def _diet_details(event: Event) -> dict[str, Any] | None:
    if event.type is EventType.DIET_CHANGE:
        return event.payload
    details = event.payload.get("diet_change")
    return details if isinstance(details, dict) else None


def _group_details(event: Event) -> dict[str, Any] | None:
    if event.type is EventType.GROUP_CHANGE:
        return event.payload
    details = event.payload.get("group_change")
    return details if isinstance(details, dict) else None


def _uuid(value: Any) -> uuid.UUID | None:
    return None if value is None else uuid.UUID(str(value))


# --- Per-day series ----------------------------------------------------------------------------


@dataclass
class Totals:
    """Sums over counted days: animal-days, feed cost and kg, and the gaps in them."""

    animal_days: int = 0
    without_diet: int = 0
    without_cost: int = 0
    without_kg: int = 0
    group_from_current: int = 0
    cost: Decimal = ZERO
    kg: Decimal = ZERO

    def add(self, other: "Totals") -> None:
        self.animal_days += other.animal_days
        self.without_diet += other.without_diet
        self.without_cost += other.without_cost
        self.without_kg += other.without_kg
        self.group_from_current += other.group_from_current
        self.cost += other.cost
        self.kg += other.kg


def _count(totals: Totals, diet: Diet | None, from_current: bool, days: int) -> None:
    """Adds `days` days of one animal on `diet` (None: no diet yet)."""
    totals.animal_days += days
    totals.group_from_current += days if from_current else 0
    if diet is None:
        totals.without_diet += days
        return
    if diet.daily_cost is None:
        totals.without_cost += days
    else:
        totals.cost += diet.daily_cost * days
    if diet.daily_kg is None:
        totals.without_kg += days
    else:
        totals.kg += diet.daily_kg * days


class Timeline:
    """A value that changes on given days: the value of a day is the last change on or before it,
    else `before`."""

    def __init__(self, changes: Sequence[tuple[dt.date, Any]], before: Any) -> None:
        self.days = [day for day, _ in changes]
        self.values = [value for _, value in changes]
        self.before = before

    def at(self, day: dt.date) -> Any:
        index = bisect_right(self.days, day)
        return self.values[index - 1] if index else self.before


@dataclass
class AnimalHistory:
    first: dt.date
    gone: dt.date | None  # The removal day: not counted from it on.
    diet: Timeline
    group: Timeline
    group_from_current: bool

    def present(self, day: dt.date) -> bool:
        return self.first <= day and (self.gone is None or day < self.gone)


# --- The overview ------------------------------------------------------------------------------


@dataclass(frozen=True)
class DietRow:
    diet: str
    diet_type: str | None
    avg_animals: Decimal
    avg_daily_cost: Decimal
    avg_daily_kg: Decimal
    avg_animals_without_cost: Decimal
    avg_animals_without_kg: Decimal


@dataclass(frozen=True)
class PotreroRow:
    group_id: uuid.UUID | None  # None: in no potrero (General).
    name: str | None  # None for General, or a deleted potrero whose name was never kept.
    avg_animals: Decimal
    avg_daily_cost: Decimal
    avg_daily_kg: Decimal
    avg_animals_without_diet: Decimal
    avg_animals_without_cost: Decimal


@dataclass(frozen=True)
class OverviewBucket:
    start: dt.date
    end: dt.date
    days_counted: int
    avg_animals: Decimal | None
    avg_animals_without_diet: Decimal | None
    avg_animals_without_cost: Decimal | None
    avg_animals_without_kg: Decimal | None
    avg_animals_group_from_current: Decimal | None
    avg_daily_cost: Decimal | None
    avg_daily_kg: Decimal | None
    total_liters: Decimal
    days_with_milk: int
    avg_daily_liters: Decimal | None
    cost_per_liter: Decimal | None
    diets: list[DietRow]
    potreros: list[PotreroRow]


@dataclass(frozen=True)
class Overview:
    liters_source: LitersSource
    buckets: list[OverviewBucket]


def _avg(total: Decimal | int, days: int) -> Decimal:
    return (Decimal(total) / days).quantize(CENTS)


async def _histories(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    until: dt.date,
    today: dt.date,
    general_id: uuid.UUID | None,
) -> tuple[
    dict[uuid.UUID, AnimalHistory], dict[DietKey, tuple[str, str | None]], dict[uuid.UUID, str]
]:
    """Every animal's days on the ranch, diet and potrero; the display name of each diet; and
    the names of potreros deleted since, as their moves kept them."""
    animals = (
        await session.execute(
            select(
                Animal.id, Animal.group_id, Animal.status, Animal.removed_at, Animal.created_at
            ).where(
                Animal.ranch_id == ranch_id,
                # Semen-only bulls: never on the ranch. NULL availability is every non-bull.
                or_(
                    Animal.bull_availability.is_(None),
                    Animal.bull_availability != BullAvailability.SEMEN,
                ),
            )
        )
    ).all()
    events = (
        await session.scalars(
            select(Event)
            .where(
                Event.ranch_id == ranch_id,
                Event.occurred_on <= until,
                Event.type.in_(DIET_TYPES | GROUP_TYPES | {EventType.REMOVAL}),
            )
            .order_by(Event.animal_id, Event.occurred_on, Event.created_at, Event.id)
        )
    ).all()
    first_record = dict(
        (
            await session.execute(
                select(Event.animal_id, func.min(Event.occurred_on))
                .where(Event.ranch_id == ranch_id)
                .group_by(Event.animal_id)
            )
        ).all()
    )

    def potrero(group: uuid.UUID | None) -> uuid.UUID | None:
        return general_id if group is None else group

    by_animal: dict[uuid.UUID, list[Event]] = defaultdict(list)
    for event in events:
        by_animal[event.animal_id].append(event)

    spellings: dict[DietKey, Counter[tuple[str, str | None]]] = defaultdict(Counter)
    latest_spelling: dict[tuple[DietKey, tuple[str, str | None]], dt.date] = {}
    deleted_names: dict[uuid.UUID, str] = {}
    histories: dict[uuid.UUID, AnimalHistory] = {}
    for animal_id, group_id, status, removed_at, created_at in animals:
        diets: list[tuple[dt.date, Diet]] = []
        moves: list[tuple[dt.date, dict[str, Any]]] = []
        gone: dt.date | None = None
        for event in by_animal.get(animal_id, []):
            if event.type is EventType.REMOVAL:
                gone = event.occurred_on
            if event.type in DIET_TYPES and (details := _diet_details(event)) is not None:
                name = " ".join(str(details["diet"]).split())
                kind = " ".join(str(details.get("diet_type") or "").split()) or None
                key = (_fold(name), _fold(kind))
                spellings[key][(name, kind)] += 1
                latest_spelling[(key, (name, kind))] = event.occurred_on
                diets.append(
                    (
                        event.occurred_on,
                        Diet(
                            key,
                            _decimal(details.get("daily_kg")),
                            _decimal(details.get("daily_cost")),
                        ),
                    )
                )
            if event.type in GROUP_TYPES and (details := _group_details(event)) is not None:
                moves.append((event.occurred_on, details))
                for side in ("from", "to"):
                    named = _uuid(details.get(f"{side}_group_id"))
                    if named is not None and details.get(f"{side}_group_name"):
                        deleted_names[named] = details[f"{side}_group_name"]
        if status is AnimalStatus.REMOVED and gone is None and removed_at is not None:
            gone = removed_at.astimezone(RANCH_TIMEZONE).date()
        first = first_record.get(animal_id) or created_at.astimezone(RANCH_TIMEZONE).date()
        if moves:
            changes = [(day, potrero(_uuid(move.get("to_group_id")))) for day, move in moves]
            current = potrero(group_id)
            if status is AnimalStatus.ACTIVE and changes[-1][1] != current:
                changes.append((max(today, changes[-1][0]), current))
            group = Timeline(changes, potrero(_uuid(moves[0][1].get("from_group_id"))))
        else:
            group = Timeline([], potrero(group_id))
        histories[animal_id] = AnimalHistory(
            first=first,
            gone=gone,
            diet=Timeline(diets, None),
            group=group,
            group_from_current=not moves,
        )

    names: dict[DietKey, tuple[str, str | None]] = {}
    for key, counts in spellings.items():
        # Most used; a tie goes to the spelling used last, then the alphabet, so it's stable.
        names[key] = max(
            counts,
            key=lambda spelling: (
                counts[spelling],
                latest_spelling[(key, spelling)],
                spelling[0],
                spelling[1] or "",
            ),
        )
    return histories, names, deleted_names


async def overview(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    granularity: MilkGranularity,
    start: dt.date,
    end: dt.date,
    today: dt.date,
    group_id: uuid.UUID | None = None,
) -> Overview:
    check_range(start, end, granularity)
    if group_id is not None and (
        await session.scalar(
            select(Group.id).where(Group.id == group_id, Group.ranch_id == ranch_id)
        )
        is None
    ):
        raise GroupNotFound

    first = bucket_start(start, granularity)
    last_end = next_bucket(bucket_start(end, granularity), granularity) - dt.timedelta(days=1)
    counted_end = min(last_end, today)

    general_id = await session.scalar(
        select(Group.id).where(Group.ranch_id == ranch_id, Group.preset == GroupPreset.GENERAL)
    )
    histories, diet_names, deleted_names = await _histories(
        session, ranch_id, counted_end, today, general_id
    )

    # Each animal's days split where her diet or potrero changes, and again at bucket edges: a
    # run of days with one diet and potrero adds to its bucket in one step.
    edges = [first]
    while edges[-1] <= counted_end:
        edges.append(next_bucket(edges[-1], granularity))
    count = len(edges) - 1
    totals = [Totals() for _ in range(count)]
    by_diet: list[dict[DietKey, Totals]] = [defaultdict(Totals) for _ in range(count)]
    by_potrero: list[dict[uuid.UUID | None, Totals]] = [defaultdict(Totals) for _ in range(count)]
    day_cost: dict[dt.date, Decimal] = defaultdict(Decimal)  # A change of the daily cost.
    stop = counted_end + dt.timedelta(days=1)
    for history in histories.values():
        begin = max(history.first, first)
        until = min(history.gone, stop) if history.gone is not None else stop
        if begin >= until:
            continue
        cuts = sorted(
            {begin, until}
            | {d for d in history.diet.days if begin < d < until}
            | {d for d in history.group.days if begin < d < until}
            | {e for e in edges if begin < e < until}
        )
        for a, b in pairwise(cuts):
            potrero = history.group.at(a)
            if group_id is not None and potrero != group_id:
                continue
            diet: Diet | None = history.diet.at(a)
            length = (b - a).days
            index = bisect_right(edges, a) - 1
            from_current = history.group_from_current
            _count(totals[index], diet, from_current, length)
            _count(by_potrero[index][potrero], diet, from_current, length)
            if diet is not None:
                _count(by_diet[index][diet.key], diet, from_current, length)
                if diet.daily_cost:
                    day_cost[a] += diet.daily_cost
                    day_cost[b] -= diet.daily_cost

    liters: dict[dt.date, Decimal] = {}
    if group_id is None:
        source = LitersSource.HERD_LOG
        for log_day, total in (
            await session.execute(
                select(MilkHerdLog.date, MilkHerdLog.total_liters).where(
                    MilkHerdLog.ranch_id == ranch_id, MilkHerdLog.date.between(first, counted_end)
                )
            )
        ).all():
            liters[log_day] = Decimal(total)
    else:
        source = LitersSource.COW_LOGS
        for animal_id, log_day, total in (
            await session.execute(
                select(MilkCowLog.animal_id, MilkCowLog.date, MilkCowLog.liters).where(
                    MilkCowLog.ranch_id == ranch_id, MilkCowLog.date.between(first, counted_end)
                )
            )
        ).all():
            cow = histories.get(animal_id)
            if cow is not None and cow.present(log_day) and cow.group.at(log_day) == group_id:
                liters[log_day] = liters.get(log_day, ZERO) + Decimal(total)

    # The herd's (or potrero's) feed cost on each day with milk, from the running sum of changes.
    milk_cost: dict[dt.date, Decimal] = {}
    running = ZERO
    for change_day in sorted(set(day_cost) | set(liters)):
        running += day_cost.get(change_day, ZERO)
        if change_day in liters:
            milk_cost[change_day] = running

    group_names = dict(
        (
            await session.execute(select(Group.id, Group.name).where(Group.ranch_id == ranch_id))
        ).all()
    )

    names = {**deleted_names, **group_names}
    buckets: list[OverviewBucket] = []
    cursor = first
    index = 0
    while cursor <= end:
        following = next_bucket(cursor, granularity)
        last = following - dt.timedelta(days=1)
        counted = max(0, (min(last, counted_end) - cursor).days + 1)
        logged = sorted(d for d in liters if cursor <= d <= last)
        buckets.append(
            _bucket(
                cursor,
                last,
                counted,
                totals[index] if index < count else Totals(),
                by_diet[index] if index < count else {},
                by_potrero[index] if index < count else {},
                [(liters[d], milk_cost[d]) for d in logged],
                diet_names,
                names,
            )
        )
        cursor = following
        index += 1
    return Overview(liters_source=source, buckets=buckets)


def _bucket(
    start: dt.date,
    end: dt.date,
    n: int,
    total: Totals,
    diets: dict[DietKey, Totals],
    potreros: dict[uuid.UUID | None, Totals],
    milk_days: list[tuple[Decimal, Decimal]],
    diet_names: dict[DietKey, tuple[str, str | None]],
    group_names: dict[uuid.UUID, str],
) -> OverviewBucket:
    """One bucket's averages over its `n` counted days."""
    milk_liters = sum((liters for liters, _ in milk_days), ZERO)
    milk_cost = sum((cost for _, cost in milk_days), ZERO)

    def average(value: Decimal | int) -> Decimal | None:
        return _avg(value, n) if n else None

    return OverviewBucket(
        start=start,
        end=end,
        days_counted=n,
        avg_animals=average(total.animal_days),
        avg_animals_without_diet=average(total.without_diet),
        avg_animals_without_cost=average(total.without_cost),
        avg_animals_without_kg=average(total.without_kg),
        avg_animals_group_from_current=average(total.group_from_current),
        avg_daily_cost=average(total.cost),
        avg_daily_kg=average(total.kg),
        total_liters=milk_liters.quantize(CENTS),
        days_with_milk=len(milk_days),
        avg_daily_liters=_avg(milk_liters, len(milk_days)) if milk_days else None,
        cost_per_liter=(milk_cost / milk_liters).quantize(Decimal("0.0001"))
        if milk_liters
        else None,
        diets=sorted(
            (
                DietRow(
                    diet=diet_names[key][0],
                    diet_type=diet_names[key][1],
                    avg_animals=_avg(totals.animal_days, n),
                    avg_daily_cost=_avg(totals.cost, n),
                    avg_daily_kg=_avg(totals.kg, n),
                    avg_animals_without_cost=_avg(totals.without_cost, n),
                    avg_animals_without_kg=_avg(totals.without_kg, n),
                )
                for key, totals in diets.items()
            ),
            key=lambda row: (
                -row.avg_animals,
                row.diet.casefold(),
                (row.diet_type or "").casefold(),
            ),
        ),
        potreros=sorted(
            (
                PotreroRow(
                    group_id=potrero,
                    name=group_names.get(potrero) if potrero is not None else None,
                    avg_animals=_avg(totals.animal_days, n),
                    avg_daily_cost=_avg(totals.cost, n),
                    avg_daily_kg=_avg(totals.kg, n),
                    avg_animals_without_diet=_avg(totals.without_diet, n),
                    avg_animals_without_cost=_avg(totals.without_cost, n),
                )
                for potrero, totals in potreros.items()
            ),
            key=lambda row: (row.group_id is None, (row.name or "").casefold(), str(row.group_id)),
        ),
    )
