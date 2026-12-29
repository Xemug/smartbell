"""The onboarding after sign-up: which step is next, the ranch's numbers and the one-time offer."""

from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import OnboardingStep
from smartbell.models import User
from smartbell.routes.animals import Today
from smartbell.schemas.milk import MAX_HERD_LITERS
from smartbell.security import get_current_user
from smartbell.security.ranch import RanchContext, get_ranch_context
from smartbell.services import onboarding
from smartbell.services.ranches import MAX_DECLARED_COWS, MembershipRefused

router = APIRouter(prefix="/onboarding", tags=["onboarding"])


class OnboardingOut(BaseModel):
    step: OnboardingStep
    registered_cows: int
    declared_cows: int | None  # The herd the owner said they have, for "Llevas 1 de 80".


class OnboardingRanchIn(BaseModel):
    """ "Cuéntanos de tu rancho". Zero is no answer: the result divides by the cows."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=120)
    cows: int = Field(ge=1, le=MAX_DECLARED_COWS)
    # The whole herd's day, not one cow's.
    liters_per_day: Decimal = Field(gt=0, le=MAX_HERD_LITERS, decimal_places=2)
    price_per_liter: Decimal = Field(gt=0, le=Decimal("999999.99"), decimal_places=2)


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
        declared_cows=found.declared_cows,
    )


@router.put("/ranch", operation_id="saveOnboardingRanch", status_code=status.HTTP_204_NO_CONTENT)
async def save_ranch(
    body: OnboardingRanchIn,
    ctx: Annotated[RanchContext, Depends(get_ranch_context)],
    session: Annotated[AsyncSession, Depends(get_session)],
    today: Today,
) -> Response:
    """Owner only: the ranch's name, its cows, its litres a day and today's price per litre."""
    try:
        await onboarding.save_ranch(
            session,
            ctx,
            name=body.name,
            cows=body.cows,
            liters_per_day=body.liters_per_day,
            price_per_liter=body.price_per_liter,
            today=today,
        )
    except MembershipRefused as error:
        raise HTTPException(error.status, detail=error.code) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/offer/seen", operation_id="markOfferSeen", status_code=status.HTTP_204_NO_CONTENT)
async def mark_offer_seen(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> Response:
    """The caller skipped the offer or went on to the membership: it is never shown again."""
    await onboarding.mark_offer_seen(session, user)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
