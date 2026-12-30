"""Where a new account is in the onboarding: the ranch, first cow, one-time offer, done.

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
from smartbell.services import milk, plans, ranches
from smartbell.services.ranches import MembershipRefused


@dataclass(frozen=True)
class Onboarding:
    step: OnboardingStep
    registered_cows: int
    declared_cows: int | None  # What the owner answered; None until then.


async def status(session: AsyncSession, ctx: RanchContext) -> Onboarding:
    declared = await session.scalar(
        select(RanchSettings.target_cow_count).where(RanchSettings.ranch_id == ctx.ranch_id)
    )
    return Onboarding(
        step=await _step(session, ctx, declared),
        registered_cows=await ranches.count_animals(session, ctx.ranch_id),
        declared_cows=declared,
    )


async def _step(session: AsyncSession, ctx: RanchContext, declared: int | None) -> OnboardingStep:
    if await ranches.is_demo(session, ctx.ranch_id):
        return OnboardingStep.DONE  # Its cows aren't anyone's first.
    owner_id = await session.scalar(select(Ranch.owner_user_id).where(Ranch.id == ctx.ranch_id))
    is_owner = ctx.user.id == owner_id
    # Any animal, still there or not, and of any kind: a herd may start with a heifer.
    animal = await session.scalar(select(Animal.id).where(Animal.ranch_id == ctx.ranch_id).limit(1))
    if animal is None:
        # Only the owner is asked about the ranch and its money.
        return OnboardingStep.RANCH if is_owner and declared is None else OnboardingStep.FIRST_COW
    # The owner is who pays, so nobody else is offered the plan, nor an owner who has it.
    if (
        is_owner
        and ctx.user.offer_seen_at is None
        and not await plans.has_pro(session, ctx.ranch_id)
    ):
        return OnboardingStep.OFFER
    return OnboardingStep.DONE


async def save_ranch(
    session: AsyncSession,
    ctx: RanchContext,
    *,
    name: str,
    cows: int,
    liters_per_day: Decimal,
    price_per_liter: Decimal,
    today: dt.date,
) -> None:
    """The owner's answers, all saved or none. Answering again corrects them."""
    ranch = await session.get(Ranch, ctx.ranch_id)
    assert ranch is not None  # noqa: S101 - the caller's membership's foreign key holds it.
    if ranch.owner_user_id != ctx.user.id:
        raise MembershipRefused("owner_only", 403)
    ranch.name = name
    await session.execute(
        update(RanchSettings)
        .where(RanchSettings.ranch_id == ranch.id)
        .values(target_cow_count=cows, declared_liters_per_day=liters_per_day)
    )
    await milk.put_price(session, ranch.id, None, price_per_liter, today)
    await session.commit()


async def mark_offer_seen(session: AsyncSession, user: User) -> None:
    """Skipped or taken, the offer is over for this person. Repeating it keeps the first time."""
    await session.execute(
        update(User)
        .where(User.id == user.id, User.offer_seen_at.is_(None))
        .values(offer_seen_at=dt.datetime.now(dt.UTC))
    )
    await session.commit()
