"""The dev and test ranch: the sample herd (`sample_herd`) with a known owner to sign in as.

    uv run python -m smartbell.seed.fixture_herd [--today YYYY-MM-DD]

Seeding twice changes nothing.
"""

import argparse
import asyncio
import datetime as dt
import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import Base, make_engine, make_sessionmaker
from smartbell.enums import (
    Role,
)
from smartbell.models import (
    Animal,
    Event,
    Membership,
    Ranch,
    RanchSettings,
    User,
)
from smartbell.seed.sample_herd import Herd, seed_sample_herd
from smartbell.services import terms
from smartbell.settings import get_settings

OWNER_EMAIL = "dueno@fixture.smartbell.test"
RANCH_NAME = "Rancho Fixture"


def siniiga_numbers(herd: Herd) -> None:
    """Every third animal of each list has no SINIIGA; the numbers use Jalisco's state code, 14."""
    number = 0
    for animals in (herd.bulls, herd.females, herd.calves):
        for index, animal in enumerate(animals):
            number += 1
            if index % 3:
                animal.siniiga = f"MX-00-14-9900-{number:04d}"


async def _untouched(session: AsyncSession, ranch_id: uuid.UUID, owner_id: uuid.UUID) -> bool:
    """True for a ranch as sign-up left it: settings and the owner's membership, nothing else."""
    for table in Base.metadata.sorted_tables:
        if table.name in ("ranches", "ranch_settings") or "ranch_id" not in table.c:
            continue
        rows = select(func.count()).select_from(table).where(table.c.ranch_id == ranch_id)
        if table.name == "memberships":
            rows = rows.where(table.c.user_id != owner_id)
        if await session.scalar(rows):
            return False
    return True


async def seed_fixture_herd(session: AsyncSession, today: dt.date) -> bool:
    """Create the fixture ranch in `session`. Returns False if it was already there."""
    owner = await session.scalar(select(User).where(User.email == OWNER_EMAIL))
    if owner is None:
        owner = User(id=uuid.uuid4(), first_name="Dueño", last_name="Fixture", email=OWNER_EMAIL)
        session.add(owner)
        await session.flush()
    else:
        # The owner's row alone doesn't mean the herd is there: after a database reset an open
        # browser re-posts /api/auth/session, which creates the row with an empty "Mi rancho".
        # Any ranch of the owner's with animals counts as the herd, renamed or not.
        has_animals = select(Animal.id).where(Animal.ranch_id == Ranch.id).exists()
        seeded = await session.scalar(
            select(Ranch.id).where(Ranch.owner_user_id == owner.id, has_animals).limit(1)
        )
        if seeded is not None:
            return False
        # Adopt that owner, keeping its firebase_uid so the open session goes on working, and drop
        # the ranches sign-up left untouched so the app lands on the herd, not an empty one.
        owned = await session.scalars(select(Ranch.id).where(Ranch.owner_user_id == owner.id))
        for ranch_id in owned.all():
            if await _untouched(session, ranch_id, owner.id):
                await session.execute(delete(Ranch).where(Ranch.id == ranch_id))
    terms.accept(owner, "fixture")
    ranch = Ranch(id=uuid.uuid4(), name=RANCH_NAME, owner_user_id=owner.id)
    session.add(ranch)
    await session.flush()
    # Permissions stay empty until `ranch-tenancy-permissions` defines the codes; Dueño has all.
    settings = RanchSettings(ranch_id=ranch.id)
    session.add_all([settings, Membership(user_id=owner.id, ranch_id=ranch.id, role=Role.DUENO)])
    await session.flush()
    siniiga_numbers(await seed_sample_herd(session, settings, owner.id, today))
    await session.flush()
    return True


async def main(today: dt.date) -> None:
    settings = get_settings()
    if settings.env == "prod":
        raise SystemExit("Refusing to seed fixture data with ENV=prod")
    engine = make_engine(settings.database_url)
    try:
        async with make_sessionmaker(engine)() as session, session.begin():
            created = await seed_fixture_herd(session, today)
            animals = await session.scalar(select(func.count()).select_from(Animal))
            events = await session.scalar(select(func.count()).select_from(Event))
    finally:
        await engine.dispose()
    print(f"{'Seeded' if created else 'Already seeded'}: {animals} animals, {events} events")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--today", type=dt.date.fromisoformat, default=dt.date.today())
    asyncio.run(main(parser.parse_args().today))
