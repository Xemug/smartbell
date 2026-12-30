"""The demo ranch: "Rancho de ejemplo", a herd of made-up animals beside the farmer's own ranch.

For whoever skips their first cow (or opens it from Configuración), to see the app at work. It is an
ordinary ranch, fully editable, with `Ranch.is_demo` set. That flag keeps it out of everything that
counts or contacts real ranches: the plan and its ranch limit, the daily email and push, fake-door
taps, the onboarding and promo tasks. It also holds no SINIIGA and no other members, so nothing done
in it can reach another ranch.
"""

import datetime as dt
import uuid
from dataclasses import dataclass

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.models import Ranch, RanchSettings, User
from smartbell.seed.sample_herd import seed_sample_herd
from smartbell.services import ranches

DEMO_RANCH_NAME = "Rancho de ejemplo"


@dataclass(frozen=True)
class Opened:
    ranch: Ranch
    created: bool


async def _find(session: AsyncSession, user_id: uuid.UUID) -> Ranch | None:
    # The user's row is locked, so of two requests at once the second finds what the first did.
    await session.execute(select(User.id).where(User.id == user_id).with_for_update())
    ranch: Ranch | None = await session.scalar(
        select(Ranch).where(Ranch.owner_user_id == user_id, Ranch.is_demo)
    )
    return ranch


async def open_demo(session: AsyncSession, user: User, today: dt.date) -> Opened:
    """The user's demo ranch, made with its herd the first time and as they left it after that."""
    ranch = await _find(session, user.id)
    created = ranch is None
    if ranch is None:
        ranch = await ranches.create_ranch(session, user, DEMO_RANCH_NAME, demo=True)
        ranch.has_siniiga_numbers = False  # The question is answered.
        await session.flush()
        settings = await session.get_one(RanchSettings, ranch.id)
        await seed_sample_herd(session, settings, user.id, today)
        await session.execute(
            update(User)
            .where(User.id == user.id, User.tutorial_used_at.is_(None))
            .values(tutorial_used_at=dt.datetime.now(dt.UTC))
        )
    await session.commit()
    return Opened(ranch, created)


async def delete_demo(session: AsyncSession, user: User) -> None:
    """The demo ranch and all its data. Without one there is nothing to do."""
    ranch = await _find(session, user.id)
    if ranch is not None:
        await ranches.delete_with_everything(session, ranch)
    await session.commit()
