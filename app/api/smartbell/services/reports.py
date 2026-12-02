"""Loads a ranch's herd for the report KPIs (`domain.kpis`), which do the counting."""

import datetime as dt
import uuid
from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.domain.kpis import AlertWindow, BasicReport, HerdAnimal, Period, basic_report
from smartbell.enums import AlertKind, AnimalKind, BullAvailability, EventType
from smartbell.models import Alert, Animal, Event, RanchSettings
from smartbell.services.projection import animal_facts, event_fact, repro_settings

# The alerts behind the "Esperados" counts.
EXPECTED_KINDS = (AlertKind.HEAT, AlertKind.PREGNANCY_CHECK, AlertKind.CALVING)


async def basic(
    session: AsyncSession, ranch_id: uuid.UUID, period: Period, category: AnimalKind
) -> BasicReport:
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
    windows = [
        AlertWindow(animal_id, kind, start)
        for animal_id, kind, start in await session.execute(
            select(Alert.animal_id, Alert.kind, Alert.window_start).where(
                Alert.ranch_id == ranch_id, Alert.kind.in_(EXPECTED_KINDS)
            )
        )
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
    return basic_report(herd, windows, repro_settings(settings), period, category)


def _registered_on(animal: Animal, events: list[Event]) -> dt.date:
    alta = next((event for event in events if event.type is EventType.ALTA), None)
    return alta.occurred_on if alta is not None else animal.created_at.date()
