"""Response bodies of the reports API (docs/roadmap/kpi-engine.md)."""

import datetime as dt
import uuid

from pydantic import BaseModel

from smartbell.domain.bands import Band, Better, KpiKey
from smartbell.domain.kpis import Unit
from smartbell.enums import AnimalKind


class PeriodOut(BaseModel):
    start: dt.date
    end: dt.date


class BucketOut(BaseModel):
    label: str
    count: int
    animal_ids: list[uuid.UUID]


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
