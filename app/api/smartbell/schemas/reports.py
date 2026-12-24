"""Response bodies of the reports API (docs/roadmap/kpi-engine.md)."""

import datetime as dt
import uuid

from pydantic import BaseModel

from smartbell.domain.bands import Band, Better, KpiKey
from smartbell.domain.kpis import Step, Unit
from smartbell.enums import AnimalKind, Breed, LactationState, ReproState


class PeriodOut(BaseModel):
    start: dt.date
    end: dt.date


class MeasureOut(BaseModel):
    """One animal's own number: her services to conceive, her days to first service, her DEL. `on`
    is the service it counts, since a cow can have several in a long period."""

    animal_id: uuid.UUID
    value: float
    on: dt.date | None


class BucketOut(BaseModel):
    label: str
    count: int
    animal_ids: list[uuid.UUID]
    measures: list[MeasureOut]


class ReportAnimalOut(BaseModel):
    """An animal named in a `distribution`, as she is today (not on the period's last day)."""

    id: uuid.UUID
    control_id: str
    breed: Breed
    repro_state: ReproState | None
    lactation_state: LactationState | None
    group_id: uuid.UUID | None
    removed: bool


class ScaleOut(BaseModel):
    """A gauge's three edges between Malo, Aceptable, Bueno and Excelente, in that order, in `unit`
    and in `alt_unit`. Descending when lower is better."""

    edges: tuple[float, float, float]
    alt_edges: tuple[float, float, float] | None


class KpiOut(BaseModel):
    """One Básico KPI. `expected` is the second number of a pair ("004 Confirmados / 005
    Esperados"); `alt_value` is `value` in `alt_unit`, for the Meses/Días and Meses/Años toggles.
    `value` is None when there is nothing to measure, or, with `reason`, no data to measure it.
    `delta_pct` compares `value` with `previous`; `better` says which way is an improvement."""

    key: KpiKey
    value: float | None
    unit: Unit
    expected: float | None
    alt_value: float | None
    alt_unit: Unit | None
    band: Band | None
    scale: ScaleOut | None
    previous: float | None
    previous_expected: float | None
    delta_pct: float | None
    better: Better | None
    reason: str | None
    animal_ids: list[uuid.UUID]
    distribution: list[BucketOut]


class BasicReportOut(BaseModel):
    period: PeriodOut
    previous_period: PeriodOut
    category: AnimalKind
    category_counts: dict[AnimalKind, int]  # Vacas / Vaquillas / Toros on the period's last day.
    kpis: list[KpiOut]
    animals: list[ReportAnimalOut]


class SeriesPointOut(BaseModel):
    """A KPI in one point of the trend. `value` is None when that stretch had nothing to measure."""

    value: float | None
    alt_value: float | None
    expected: float | None


class KpiSeriesOut(BaseModel):
    key: KpiKey
    values: list[SeriesPointOut]  # One per `points`, in order.


class BasicSeriesOut(BaseModel):
    period: PeriodOut
    category: AnimalKind
    step: Step
    points: list[PeriodOut]
    kpis: list[KpiSeriesOut]
