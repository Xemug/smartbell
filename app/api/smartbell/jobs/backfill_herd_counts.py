"""Rebuild past days of `herd_daily_counts` from the events (`track-cows-in-production-over-time`).

    python -m smartbell.jobs.backfill_herd_counts [--ranch ID] [--start D] [--end D] [--today D]

For each ranch (or the one given), every day from its first registration (or `--start`) to
yesterday (or `--end`) that has no row yet gets one: each animal's events are folded up to that
day by the same repro engine the daily job runs, so calvings start lactations, dry-off dates end
them, treatments open withdrawals and removals take animals off the herd.

It is safe to run again: a day that already has a row keeps it, so a second run writes nothing.
(The daily job itself re-folds the last 35 days every night, the same way, to pick up events
entered late; older days keep what was written.)

Limits: what it can't know it leaves empty rather than guess.
- A day is left empty when any animal already born that day was registered after it. Before her
  registration an animal's whereabouts and state are unknown (she may have been bought later,
  and the state declared at registration may be newer than that day). Registering the whole herd
  late therefore leaves every earlier day empty.
- Nothing is written before the ranch's first registration.
- A bull's availability (semen only or on the ranch) has no history: today's is used.
- An animal removed as a registration error is left out of every day.
- Edits to registration data (birth date, declared stage) are read as they are today.
"""

import argparse
import asyncio
import datetime as dt
import logging
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from smartbell.jobs.daily import ranch_today
from smartbell.models import Ranch
from smartbell.services.herd_counts import BackfillResult, backfill

log = logging.getLogger(__name__)


async def run(
    sessionmaker: async_sessionmaker[AsyncSession],
    today: dt.date,
    ranch_id: uuid.UUID | None = None,
    start: dt.date | None = None,
    end: dt.date | None = None,
) -> list[BackfillResult]:
    """Backfill every ranch (or one), each in its own transaction."""
    async with sessionmaker() as session:
        query = select(Ranch.id).order_by(Ranch.created_at)
        if ranch_id is not None:
            query = query.where(Ranch.id == ranch_id)
        ranch_ids = list(await session.scalars(query))
    results: list[BackfillResult] = []
    for ranch in ranch_ids:
        async with sessionmaker() as session:
            try:
                results.append(await backfill(session, ranch, today, start, end))
                await session.commit()
            except Exception:
                await session.rollback()
                log.exception("herd count backfill failed for ranch %s", ranch)
    return results


async def _main(args: argparse.Namespace) -> None:
    from smartbell.db import make_engine, make_sessionmaker
    from smartbell.settings import get_settings

    engine = make_engine(get_settings().database_url)
    try:
        today = args.today or ranch_today()
        for result in await run(make_sessionmaker(engine), today, args.ranch, args.start, args.end):
            span = f"{result.start}..{result.end}" if result.start else "nothing to rebuild"
            print(
                f"{result.ranch_id} {span}: {result.written} written, {result.kept} kept, "
                f"{result.unknown} left empty"
            )
    finally:
        await engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--ranch", type=uuid.UUID, default=None)
    parser.add_argument("--start", type=dt.date.fromisoformat, default=None)
    parser.add_argument("--end", type=dt.date.fromisoformat, default=None)
    parser.add_argument("--today", type=dt.date.fromisoformat, default=None)
    asyncio.run(_main(parser.parse_args()))
