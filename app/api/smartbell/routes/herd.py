"""Herd counts of the active ranch (`X-Ranch-Id`), `track-cows-in-production-over-time`.

    GET /herd/counts    cows lactating, dry, sick and in withdrawal, heifers and bulls, over time

Reading takes REPORTS_VIEW, like the milk summary, and the buckets are the summary's.
"""

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import MilkGranularity
from smartbell.routes.animals import Today
from smartbell.schemas.herd import HerdCountAverages, HerdCountBucket, HerdCounts, HerdCountValues
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.services import herd_counts, milk
from smartbell.services.animals import FieldError

router = APIRouter(prefix="/herd", tags=["herd"])

Session = Annotated[AsyncSession, Depends(get_session)]
Reader = Annotated[RanchContext, Depends(require(Permission.REPORTS_VIEW))]


@router.get("/counts", response_model=HerdCounts)
async def counts(
    ctx: Reader,
    session: Session,
    today: Today,
    granularity: MilkGranularity = MilkGranularity.DAY,
    start: dt.date | None = None,
    end: dt.date | None = None,
) -> HerdCounts:
    """Counts ending `end` (today by default), from `start` (a week before)."""
    try:
        milk.check_dates(start=start, end=end)
        end = end or today
        start = start or end - dt.timedelta(days=6)
        result = await herd_counts.buckets(session, ctx.ranch_id, granularity, start, end, today)
    except FieldError as error:
        raise HTTPException(
            error.status, detail=[{"loc": list(error.loc), "type": error.code, "msg": error.msg}]
        ) from error
    return HerdCounts(
        granularity=granularity,
        start=start,
        end=end,
        buckets=[
            HerdCountBucket(
                start=bucket.start,
                end=bucket.end,
                days_recorded=bucket.days_recorded,
                average=HerdCountAverages(**bucket.averages) if bucket.averages else None,
                last_date=bucket.last_day,
                last=HerdCountValues(**bucket.last.values()) if bucket.last else None,
            )
            for bucket in result
        ],
    )
