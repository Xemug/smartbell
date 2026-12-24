"""The General dashboard of the active ranch (`X-Ranch-Id`), docs/roadmap/dashboard.md.

    GET /dashboard    today's counts and to-do lists for cows or heifers

Reading takes REPORTS_VIEW, which every role has: this is the home screen.
"""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import AnimalKind
from smartbell.routes.animals import Today
from smartbell.schemas.dashboard import DashboardOut
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.services import dashboard

router = APIRouter(tags=["dashboard"])


@router.get("/dashboard", operation_id="getDashboard")
async def get_dashboard(
    ctx: Annotated[RanchContext, Depends(require(Permission.REPORTS_VIEW))],
    session: Annotated[AsyncSession, Depends(get_session)],
    today: Today,
    # Bulls have no heats or pregnancies, so no board: their counter opens their list.
    category: Literal[AnimalKind.VACA, AnimalKind.VAQUILLA] = AnimalKind.VACA,
) -> DashboardOut:
    return await dashboard.load(session, ctx.ranch_id, category, today)
