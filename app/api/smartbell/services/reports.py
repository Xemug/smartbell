"""Loads a ranch's herd for the report KPIs (`domain.kpis`), which do the counting."""

import asyncio
import datetime as dt
import uuid
from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.domain.kpis import (
    AlertWindow,
    BasicReport,
    BasicSeries,
    HerdAnimal,
    Period,
    basic_report,
    basic_series,
)
from smartbell.domain.repro import ReproSettings
from smartbell.enums import AlertKind, AlertStatus, AnimalKind, BullAvailability, EventType
from smartbell.models import Alert, Animal, Event, RanchSettings
from smartbell.services.animals import RANCH_TIMEZONE
from smartbell.services.projection import animal_facts, event_fact, repro_settings

# The alerts behind the "Esperados" counts.
EXPECTED_KINDS = (AlertKind.HEAT, AlertKind.PREGNANCY_CHECK, AlertKind.CALVING)


async def basic(
    session: AsyncSession, ranch_id: uuid.UUID, period: Period, category: AnimalKind
) -> BasicReport:
    herd, windows, settings = await _load(session, ranch_id)
    return basic_report(herd, windows, settings, period, category)


async def series(
    session: AsyncSession, ranch_id: uuid.UUID, period: Period, category: AnimalKind
) -> BasicSeries:
    herd, windows, settings = await _load(session, ranch_id)
    # Up to 30 periods of counting: off the event loop, so other requests go on.
    return await asyncio.to_thread(basic_series, herd, windows, settings, period, category)


async def _load(
    session: AsyncSession, ranch_id: uuid.UUID
) -> tuple[list[HerdAnimal], list[AlertWindow], ReproSettings]:
    settings = await session.get_one(RanchSettings, ranch_id)
    # A semen-only bull isn't an animal of the ranch; removed animals stay for past periods.
    animals = (
        await session.scalars(
            select(Animal).where(
                Animal.ranch_id == ranch_id,
                Animal.bull_availability.is_distinct_from(BullAvailability.SEMEN),
            )
        )
    ).all()
    events = defaultdict(list)
    for event in await session.scalars(select(Event).where(Event.ranch_id == ranch_id)):
        events[event.animal_id].append(event)
    rows = await session.execute(
        select(
            Alert.animal_id, Alert.kind, Alert.window_start, Alert.window_end, Alert.status,
            Alert.resolved_at,
        ).where(Alert.ranch_id == ranch_id, Alert.kind.in_(EXPECTED_KINDS))
    )  # fmt: skip
    windows = [
        AlertWindow(animal_id, kind, start)
        for animal_id, kind, start, end, alert_status, resolved_at in rows
        if not _dropped(alert_status, end, resolved_at)
    ]
    herd = [
        HerdAnimal(
            id=animal.id,
            kind=animal.kind,
            facts=animal_facts(animal),
            events=tuple(event_fact(event) for event in events[animal.id]),
            registered_on=_registered_on(animal, events[animal.id]),
        )
        for animal in animals
    ]
    return herd, windows, repro_settings(settings)


async def named_animals(
    session: AsyncSession, ranch_id: uuid.UUID, report: BasicReport
) -> list[Animal]:
    """The animals in the report's distributions, so its tables can list them without signal."""
    ids = {
        animal_id
        for kpi in report.kpis
        for bucket in kpi.current.distribution
        for animal_id in bucket.animal_ids
    }
    if not ids:
        return []
    # Filtered here, not with IN: a big herd would pass the driver's limit of parameters.
    rows = await session.scalars(
        select(Animal).where(Animal.ranch_id == ranch_id).order_by(Animal.control_id)
    )
    return [animal for animal in rows if animal.id in ids]


def _dropped(status: AlertStatus, window_end: dt.date, resolved_at: dt.datetime | None) -> bool:
    """Expired before its window was over: a later event moved or cancelled it (or the animal
    left), so nothing was ever missed. An alert the engine expires after its window, unanswered,
    is a missed heat (check, calving) and stays expected."""
    if status is not AlertStatus.EXPIRED or resolved_at is None:
        return False
    if resolved_at.tzinfo is None:  # SQLite hands it back naive; it was written in UTC.
        resolved_at = resolved_at.replace(tzinfo=dt.UTC)
    return resolved_at.astimezone(RANCH_TIMEZONE).date() <= window_end


def _registered_on(animal: Animal, events: list[Event]) -> dt.date:
    alta = next((event for event in events if event.type is EventType.ALTA), None)
    if alta is not None:
        return alta.occurred_on
    return animal.created_at.astimezone(RANCH_TIMEZONE).date()
