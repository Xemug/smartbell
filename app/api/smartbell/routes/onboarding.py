"""The V4 onboarding after sign-up: which step is next, and the answer to the one-time offer."""

from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import OnboardingStep
from smartbell.models import User
from smartbell.security import get_current_user
from smartbell.security.ranch import RanchContext, get_ranch_context
from smartbell.services import onboarding

router = APIRouter(prefix="/onboarding", tags=["onboarding"])


class OnboardingOut(BaseModel):
    step: OnboardingStep
    registered_cows: int
    estimated_value_mxn: float  # What the registered cows are estimated to add in a year.


@router.get("/status", operation_id="getOnboardingStatus")
async def get_status(
    ctx: Annotated[RanchContext, Depends(get_ranch_context)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> OnboardingOut:
    """The caller's next step in the active ranch."""
    found = await onboarding.status(session, ctx)
    return OnboardingOut(
        step=found.step,
        registered_cows=found.registered_cows,
        estimated_value_mxn=float(found.estimated_value_mxn),
    )


@router.post("/offer/seen", operation_id="markOfferSeen", status_code=status.HTTP_204_NO_CONTENT)
async def mark_offer_seen(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> Response:
    """The caller skipped the offer or went on to the membership: it is never shown again."""
    await onboarding.mark_offer_seen(session, user)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
