"""The General dashboard: what needs attention today in one animal category.

Whatever opens an animal list is counted from the projection columns the lists filter on, so a tile
and its list agree. Heat and calving windows aren't stored, so those come from the fold.
"""

import datetime as dt
import uuid
from collections import Counter, defaultdict

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.domain.repro import PREGNANT_STATES, EventFact, Window, is_first_cycle, project
from smartbell.enums import AnimalKind, AnimalStatus, ReproState
from smartbell.models import Animal, Event, RanchSettings
from smartbell.schemas.animals import window_out
from smartbell.schemas.dashboard import (
    DashboardOut,
    DistributionOut,
    HeatOut,
    HeatWatchOut,
    PregnancyOut,
)
from smartbell.services.projection import animal_facts, event_fact, repro_settings

COUNTED = (AnimalKind.VACA, AnimalKind.VAQUILLA, AnimalKind.TORO)


def _includes(window: Window | None, day: dt.date) -> bool:
    return window is not None and window.start <= day <= window.end


async def _counts(session: AsyncSession, ranch_id: uuid.UUID) -> dict[AnimalKind, int]:
    """Not `herd_counts`: that one leaves out semen-only bulls, which the Toros list shows."""
    rows = await session.execute(
        select(Animal.kind, func.count())
        .where(
            Animal.ranch_id == ranch_id,
            Animal.status == AnimalStatus.ACTIVE,
            Animal.kind.in_(COUNTED),
        )
        .group_by(Animal.kind)
    )
    return dict.fromkeys(COUNTED, 0) | {kind: count for kind, count in rows}


async def load(
    session: AsyncSession, ranch_id: uuid.UUID, category: AnimalKind, today: dt.date
) -> DashboardOut:
    settings = repro_settings(await session.get_one(RanchSettings, ranch_id))
    in_category = (
        Animal.ranch_id == ranch_id,
        Animal.status == AnimalStatus.ACTIVE,
        Animal.kind == category,
    )
    animals = (
        await session.scalars(
            select(Animal).where(*in_category).order_by(Animal.control_id, Animal.id)
        )
    ).all()
    events: dict[uuid.UUID, list[EventFact]] = defaultdict(list)
    for event in await session.scalars(
        select(Event).join(Animal, Animal.id == Event.animal_id).where(*in_category)
    ):
        events[event.animal_id].append(event_fact(event))

    heat = HeatOut(first=[], later=[])
    pregnancies: list[PregnancyOut] = []
    states = Counter(animal.repro_state for animal in animals)
    for animal in animals:
        projection = project(animal_facts(animal), events[animal.id], settings, today)
        watch = window_out(projection.next_heat)
        if watch is not None and _includes(projection.next_heat, today):
            first = is_first_cycle(projection, animal.birth_date, settings)
            (heat.first if first else heat.later).append(
                HeatWatchOut(
                    id=animal.id,
                    control_id=animal.control_id,
                    group_id=animal.group_id,
                    window=watch,
                )
            )
        if animal.repro_state in PREGNANT_STATES:
            expected = animal.expected_calving_date
            pregnancies.append(
                PregnancyOut(
                    id=animal.id,
                    control_id=animal.control_id,
                    repro_state=animal.repro_state,
                    expected_calving_date=expected,
                    days_to_calving=None if expected is None else (expected - today).days,
                    calving_window=window_out(projection.calving),
                    due_now=_includes(projection.calving, today),
                )
            )
    # Stable: cows due the same day stay in ID order.
    pregnancies.sort(key=lambda row: row.expected_calving_date or dt.date.max)

    served = states[ReproState.SERVIDA]
    return DashboardOut(
        date=today,
        category=category,
        counts=await _counts(session, ranch_id),
        heat=heat,
        sick=sum(animal.is_sick for animal in animals),
        pregnancies=pregnancies,
        distribution=DistributionOut(
            total=len(animals),
            pregnant=len(pregnancies),
            served=served,
            open=len(animals) - len(pregnancies) - served,
        ),
    )
