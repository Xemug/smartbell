"""Where a new account is in the V4 onboarding: first cow, one-time offer, done.

The step is worked out from what is already stored, so closing the app midway resumes it. Only the
answer to the offer has its own column (`User.offer_seen_at`): it is one per person, not per ranch.
"""

import datetime as dt
from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import OnboardingStep
from smartbell.models import Animal, Ranch, RanchSettings, User
from smartbell.security.ranch import RanchContext
from smartbell.services import plans, ranches


@dataclass(frozen=True)
class Onboarding:
    step: OnboardingStep
    registered_cows: int
    estimated_value_mxn: Decimal  # Registered cows by `value_per_registered_cow_mxn`, a year.


async def _step(session: AsyncSession, ctx: RanchContext) -> OnboardingStep:
    # Any animal, still there or not, and of any kind: a herd may start with a heifer.
    animal = await session.scalar(select(Animal.id).where(Animal.ranch_id == ctx.ranch_id).limit(1))
    if animal is None:
        return OnboardingStep.FIRST_COW
    owner_id = await session.scalar(select(Ranch.owner_user_id).where(Ranch.id == ctx.ranch_id))
    # The owner is who pays, so nobody else is offered the plan, nor an owner who has it.
    if (
        ctx.user.id == owner_id
        and ctx.user.offer_seen_at is None
        and not await plans.has_pro(session, ctx.ranch_id)
    ):
        return OnboardingStep.OFFER
    return OnboardingStep.DONE


async def status(session: AsyncSession, ctx: RanchContext) -> Onboarding:
    cows = await ranches.count_animals(session, ctx.ranch_id)
    value = await session.scalar(
        select(RanchSettings.value_per_registered_cow_mxn).where(
            RanchSettings.ranch_id == ctx.ranch_id
        )
    )
    return Onboarding(
        step=await _step(session, ctx),
        registered_cows=cows,
        estimated_value_mxn=cows * (value or Decimal(0)),
    )


async def mark_offer_seen(session: AsyncSession, user: User) -> None:
    """Skipped or taken, the offer is over for this person. Repeating it keeps the first time."""
    await session.execute(
        update(User)
        .where(User.id == user.id, User.offer_seen_at.is_(None))
        .values(offer_seen_at=dt.datetime.now(dt.UTC))
    )
    await session.commit()
