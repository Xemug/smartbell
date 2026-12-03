"""The herd's diets and feed cost over time, for the active ranch (`X-Ranch-Id`).

    GET /diet/overview   diets in use, feed cost and kg, litres and cost per litre, by bucket

Reading takes REPORTS_VIEW, like the milk summary. Field refusals use FastAPI's validation shape.
"""

import datetime as dt
import uuid
from dataclasses import asdict
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import MilkGranularity
from smartbell.routes.animals import Today
from smartbell.schemas.diet import DietBucket, DietOverview
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.services import diet_overview, milk
from smartbell.services.animals import FieldError

router = APIRouter(prefix="/diet", tags=["diet"])

Session = Annotated[AsyncSession, Depends(get_session)]
Reader = Annotated[RanchContext, Depends(require(Permission.REPORTS_VIEW))]


@router.get("/overview", response_model=DietOverview)
async def overview(
    ctx: Reader,
    session: Session,
    today: Today,
    granularity: MilkGranularity = MilkGranularity.WEEK,
    start: dt.date | None = None,
    end: dt.date | None = None,
    group_id: uuid.UUID | None = None,
) -> DietOverview:
    """History ending `end` (today by default), from `start` (twelve weeks before by default).
    `group_id` narrows it to one potrero; another ranch's potrero is a 404."""
    try:
        milk.check_dates(start=start, end=end)
        end = end or today
        start = start or end - dt.timedelta(weeks=12)
        result = await diet_overview.overview(
            session, ctx.ranch_id, granularity, start, end, today, group_id
        )
    except FieldError as error:
        raise HTTPException(
            error.status,
            detail=[{"loc": list(error.loc), "type": error.code, "msg": error.msg}],
        ) from error
    except diet_overview.GroupNotFound as error:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="group_not_found") from error
    return DietOverview(
        granularity=granularity,
        start=start,
        end=end,
        group_id=group_id,
        liters_source=result.liters_source,
        buckets=[DietBucket.model_validate(asdict(bucket)) for bucket in result.buckets],
    )
