"""Reports of the active ranch (`X-Ranch-Id`), docs/roadmap/kpi-engine.md.

    GET /reports/basic    every Básico KPI for a period and an animal category

Reading takes REPORTS_VIEW, which every role has (domain-model.md §7.8).
"""

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.domain.kpis import BasicReport, Period
from smartbell.enums import AnimalKind
from smartbell.routes.animals import Today
from smartbell.schemas.reports import BasicReportOut, BucketOut, KpiOut, PeriodOut
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.services import reports

router = APIRouter(prefix="/reports", tags=["reports"])

Session = Annotated[AsyncSession, Depends(get_session)]
Reader = Annotated[RanchContext, Depends(require(Permission.REPORTS_VIEW))]

# The report's animal-type counters: Vacas, Vaquillas, Toros.
CATEGORIES = (AnimalKind.VACA, AnimalKind.VAQUILLA, AnimalKind.TORO)
MIN_START = dt.date(2000, 1, 1)
MAX_RANGE_DAYS = 366 * 2


def _invalid(field: str, code: str, msg: str) -> HTTPException:
    return HTTPException(
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail=[{"loc": ["query", field], "type": code, "msg": msg}],
    )


def _period(start: dt.date | None, end: dt.date | None, today: dt.date) -> Period:
    """Default: the month so far, like a monthly account statement (§3.4)."""
    end = end or today
    start = start or end.replace(day=1)
    for field, day in (("end", end), ("start", start)):
        if day > today:
            raise _invalid(field, "date_in_future", "La fecha no puede ser futura")
    if start < MIN_START:
        raise _invalid("start", "date_out_of_range", "Fecha fuera de rango")
    if start > end:
        raise _invalid("start", "start_after_end", "El inicio es posterior al fin")
    if (end - start).days + 1 > MAX_RANGE_DAYS:
        raise _invalid("start", "range_too_long", f"El rango supera {MAX_RANGE_DAYS} días")
    return Period(start, end)


@router.get("/basic", response_model=BasicReportOut, operation_id="getBasicReport")
async def basic(
    ctx: Reader,
    session: Session,
    today: Today,
    start: dt.date | None = None,
    end: dt.date | None = None,
    category: AnimalKind = AnimalKind.VACA,
) -> BasicReportOut:
    if category not in CATEGORIES:
        raise _invalid("category", "category_invalid", "Categoría no válida")
    report = await reports.basic(session, ctx.ranch_id, _period(start, end, today), category)
    return report_out(report)


def report_out(report: BasicReport) -> BasicReportOut:
    return BasicReportOut(
        period=PeriodOut(start=report.period.start, end=report.period.end),
        previous_period=PeriodOut(
            start=report.previous_period.start, end=report.previous_period.end
        ),
        category=report.category,
        category_counts=report.category_counts,
        kpis=[
            KpiOut(
                key=kpi.key,
                value=kpi.current.value,
                unit=kpi.current.unit,
                expected=kpi.current.expected,
                alt_value=kpi.current.alt_value,
                alt_unit=kpi.current.alt_unit,
                band=kpi.band,
                previous=kpi.previous.value,
                previous_expected=kpi.previous.expected,
                delta_pct=kpi.delta_pct,
                better=kpi.better,
                reason=kpi.current.reason,
                animal_ids=list(kpi.current.animal_ids),
                distribution=[
                    BucketOut(label=b.label, count=b.count, animal_ids=list(b.animal_ids))
                    for b in kpi.current.distribution
                ],
            )
            for kpi in report.kpis
        ],
    )
