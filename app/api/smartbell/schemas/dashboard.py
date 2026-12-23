"""Response bodies of the General dashboard (docs/roadmap/dashboard.md)."""

import datetime as dt
import uuid

from pydantic import BaseModel

from smartbell.enums import AnimalKind, ReproState
from smartbell.schemas.animals import WindowOut


class HeatWatchOut(BaseModel):
    """An unserved female whose expected-heat window includes today."""

    id: uuid.UUID
    control_id: str
    group_id: uuid.UUID | None
    window: WindowOut


class HeatOut(BaseModel):
    """Every unserved female due in heat today, split in two: a count is its list's length."""

    first: list[
        HeatWatchOut
    ]  # "A revisar hoy": her first expected heat since calving, or ever for a heifer.
    later: list[HeatWatchOut]  # "Para seguimiento": a second or later cycle.


class PregnancyOut(BaseModel):
    """A confirmed pregnancy, followed toward calving. The dates are None when her service has no
    known date (declared at registration)."""

    id: uuid.UUID
    control_id: str
    repro_state: ReproState
    expected_calving_date: dt.date | None
    days_to_calving: int | None  # Negative once the date has passed.
    calving_window: WindowOut | None
    due_now: bool  # Today is inside her calving window.


class DistributionOut(BaseModel):
    """The category by reproductive state: `pregnant + served + open == total`."""

    total: int
    pregnant: int
    served: int
    open: int


class DashboardOut(BaseModel):
    date: dt.date
    category: AnimalKind
    counts: dict[AnimalKind, int]  # Vacas / Vaquillas / Toros, as the animal lists count them.
    heat: HeatOut
    sick: int
    pregnancies: list[PregnancyOut]  # Soonest calving first; those with no date last.
    distribution: DistributionOut
