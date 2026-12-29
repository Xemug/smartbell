"""Reports of the active ranch (`X-Ranch-Id`), docs/roadmap/kpi-engine.md.

    GET /reports/basic           every Básico KPI for a period and an animal category
    GET /reports/basic/series    the same KPIs along the period, for their trend charts
    GET /reports/basic/export    the same report as a file (`format=pdf|xls`)

Reading takes REPORTS_VIEW, which every role has; downloading takes REPORTS_EXPORT, which Técnicos
de campo lack (domain-model.md §7.8). A download writes a history entry.
"""

import asyncio
import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.domain.bands import SCALES, KpiKey
from smartbell.domain.kpis import BasicReport, Period, alt_edges
from smartbell.enums import AnimalKind, AnimalStatus, HistoryKey
from smartbell.models import Animal, Ranch
from smartbell.routes.animals import Today
from smartbell.schemas.history import HistoryRefs
from smartbell.schemas.reports import (
    BasicReportOut,
    BasicSeriesOut,
    BucketOut,
    KpiOut,
    KpiSeriesOut,
    MeasureOut,
    PeriodOut,
    ReportAnimalOut,
    ScaleOut,
    SeriesPointOut,
)
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.security.rate_limit import limit_user
from smartbell.services import history, report_export, reports
from smartbell.services.report_export import ReportFormat

router = APIRouter(prefix="/reports", tags=["reports"])

Session = Annotated[AsyncSession, Depends(get_session)]
Reader = Annotated[RanchContext, Depends(require(Permission.REPORTS_VIEW))]
Exporter = Annotated[RanchContext, Depends(require(Permission.REPORTS_EXPORT))]

# The report's animal-type counters: Vacas, Vaquillas, Toros.
CATEGORIES = (AnimalKind.VACA, AnimalKind.VAQUILLA, AnimalKind.TORO)
MIN_START = dt.date(2000, 1, 1)
MAX_RANGE_DAYS = 366 * 7  # Seven years (founder, 2026-12-22).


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
    report = await _load(session, ctx, today, start, end, category)
    return report_out(report, await reports.named_animals(session, ctx.ranch_id, report))


@router.get("/basic/series", response_model=BasicSeriesOut, operation_id="getBasicSeries")
async def series(
    ctx: Reader,
    session: Session,
    today: Today,
    start: dt.date | None = None,
    end: dt.date | None = None,
    category: AnimalKind = AnimalKind.VACA,
) -> BasicSeriesOut:
    period = _query(start, end, today, category)
    trend = await reports.series(session, ctx.ranch_id, period, category)
    return BasicSeriesOut(
        period=PeriodOut(start=period.start, end=period.end),
        category=category,
        step=trend.step,
        points=[PeriodOut(start=point.start, end=point.end) for point in trend.points],
        kpis=[
            KpiSeriesOut(
                key=key,
                values=[
                    SeriesPointOut(
                        value=kpis[key].value,
                        alt_value=kpis[key].alt_value,
                        expected=kpis[key].expected,
                    )
                    for kpis in trend.kpis
                ],
            )
            for key in KpiKey
        ],
    )


@router.get(
    "/basic/export",
    operation_id="exportBasicReport",
    dependencies=[Depends(limit_user(lambda limits: limits.report_export))],
    response_class=Response,
    responses={
        200: {
            "description": "The file, named in Content-Disposition",
            "content": {
                fmt.media_type: {"schema": {"type": "string", "format": "binary"}}
                for fmt in ReportFormat
            },
        }
    },
)
async def export(
    ctx: Exporter,
    session: Session,
    today: Today,
    fmt: Annotated[ReportFormat, Query(alias="format")],
    start: dt.date | None = None,
    end: dt.date | None = None,
    category: AnimalKind = AnimalKind.VACA,
) -> Response:
    report = await _load(session, ctx, today, start, end, category)
    ranch = (await session.get_one(Ranch, ctx.ranch_id)).name
    # Drawing is CPU work: off the event loop, so other requests go on.
    content = await asyncio.to_thread(report_export.render, ranch, report, fmt, today)
    await history.record(
        session,
        ctx.ranch_id,
        ctx.user.id,
        HistoryKey.REPORT_DOWNLOADED,
        HistoryRefs(period=report_export.period_text(report)),
    )
    await session.commit()
    name = report_export.filename(ranch, report, fmt)
    return Response(
        content,
        media_type=fmt.media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "Cache-Control": "no-store",
        },
    )


async def _load(
    session: AsyncSession,
    ctx: RanchContext,
    today: dt.date,
    start: dt.date | None,
    end: dt.date | None,
    category: AnimalKind,
) -> BasicReport:
    return await reports.basic(session, ctx.ranch_id, _query(start, end, today, category), category)


def _query(
    start: dt.date | None, end: dt.date | None, today: dt.date, category: AnimalKind
) -> Period:
    if category not in CATEGORIES:
        raise _invalid("category", "category_invalid", "Categoría no válida")
    return _period(start, end, today)


def _scale(key: KpiKey) -> ScaleOut | None:
    scale = SCALES.get(key)
    if scale is None:
        return None
    return ScaleOut(edges=scale.edges, alt_edges=alt_edges(key))


def report_out(report: BasicReport, animals: list[Animal]) -> BasicReportOut:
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
                scale=_scale(kpi.key),
                previous=kpi.previous.value,
                previous_expected=kpi.previous.expected,
                delta_pct=kpi.delta_pct,
                better=kpi.better,
                reason=kpi.current.reason,
                animal_ids=list(kpi.current.animal_ids),
                distribution=[
                    BucketOut(
                        label=b.label,
                        count=b.count,
                        animal_ids=list(b.animal_ids),
                        measures=[
                            MeasureOut(animal_id=m.animal_id, value=m.value, on=m.on)
                            for m in b.measures
                        ],
                    )
                    for b in kpi.current.distribution
                ],
            )
            for kpi in report.kpis
        ],
        animals=[
            ReportAnimalOut(
                id=animal.id,
                control_id=animal.control_id,
                breed=animal.breed,
                repro_state=animal.repro_state,
                lactation_state=animal.lactation_state,
                group_id=animal.group_id,
                removed=animal.status is AnimalStatus.REMOVED,
            )
            for animal in animals
        ],
    )
