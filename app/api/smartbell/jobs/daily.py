"""The daily alert job (docs/roadmap/alert-engine.md).

Every ranch, once a day at 05:00 ranch time:

1. re-run the repro fold for every animal as of the ranch's today, which applies the date-driven
   transitions (VWP end → ABIERTA, dry-off date → SECA) by writing the projection; no event is
   written for them, the fold derives them from the dates;
2. open and close the projection's alerts and reminder tasks (`alert_sync.sync_animal`, the same
   hook `events-api` calls), and the approved vaccination plan's VACCINE_DUE alerts;
3. move every pending alert one day on: follow-up day, expiry;
4. re-apply every AUTO group's rule (`groups.reevaluate_ranch`): cows age and calve without
   anyone editing them, so membership follows the projection just written;
5. record the day's herd counts (`herd_counts.record_day`): cows lactating, dry, sick and in
   withdrawal, heifers and bulls, from the projection just written; then re-fold the last weeks
   from the events (`herd_counts.refresh_recent`), so a day's row ends up as its end-of-day
   state, including events entered late. Upserts per ranch and day;
6. re-check the onboarding and promo task rules (`tasks.sync_ranch_rules`).

Then, once every ranch is done, it emails the daily digest (`notifications.digest`) to everyone
who turned EMAIL on, listing the day's open automatic tasks across their ranches. Skipped, and
logged, while EMAIL_PROVIDER is unset.

Every step is idempotent, so a second run on the same day changes nothing (a digest is keyed by
its day, so it is not sent again), and a ranch that
fails is logged and skipped without stopping the others.

Ways to run it:
- in the API process, when `DAILY_JOB_ENABLED` is set (`start_scheduler`, APScheduler);
- once, from a shell or a scheduled Cloud Run job: `python -m smartbell.jobs.daily [--today D]`.
"""

import argparse
import asyncio
import datetime as dt
import logging
import uuid
from dataclasses import dataclass

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from smartbell.domain.repro import EventFact, project
from smartbell.models import Animal, Event, Ranch, RanchSettings
from smartbell.notifications import digest
from smartbell.services import alert_sync, alerts, groups, herd_counts, tasks
from smartbell.services.animals import RANCH_TIMEZONE
from smartbell.services.projection import animal_facts, event_fact, repro_settings, write_projection

log = logging.getLogger(__name__)

RUN_AT_HOUR = 5  # 05:00 ranch time.


@dataclass(frozen=True)
class RanchRun:
    ranch_id: uuid.UUID
    today: dt.date
    animals: int
    expired: int
    regrouped: int = 0


def ranch_today(now: dt.datetime | None = None) -> dt.date:
    """The ranch's date. Ranches are all in Mexico and none stores its own zone yet."""
    return (now or dt.datetime.now(dt.UTC)).astimezone(RANCH_TIMEZONE).date()


async def run_ranch(session: AsyncSession, ranch_id: uuid.UUID, today: dt.date) -> RanchRun:
    """The job for one ranch. The caller commits."""
    settings = await session.get_one(RanchSettings, ranch_id)
    engine_settings = repro_settings(settings)
    animal_ids = list(
        await session.scalars(
            select(Animal.id).where(Animal.ranch_id == ranch_id).order_by(Animal.id)
        )
    )
    vaccines = await alerts.approved_vaccines(session, ranch_id)
    for animal_id in animal_ids:
        # The same row lock the events API takes, then her events read under it, so an event
        # recorded meanwhile is either in this projection or waits for it.
        animal = await session.scalar(
            select(Animal)
            .where(Animal.id == animal_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if animal is None:
            continue  # Deleted since the list was read.
        events: list[EventFact] = [
            event_fact(event)
            for event in await session.scalars(select(Event).where(Event.animal_id == animal_id))
        ]
        projection = project(animal_facts(animal), events, engine_settings, today)
        write_projection(animal, projection)
        await alert_sync.sync_animal(session, animal, projection, today)
        await alerts.sync_vaccines(session, animal, projection, vaccines, events, today)
    expired = await alerts.advance(session, ranch_id, today)
    regrouped = await groups.reevaluate_ranch(session, ranch_id, today)
    await session.flush()  # The counts read the projection back with SQL.
    await herd_counts.record_day(session, ranch_id, today)
    await herd_counts.refresh_recent(session, ranch_id, today)
    await tasks.sync_ranch_rules(session, ranch_id, today)
    return RanchRun(
        ranch_id=ranch_id,
        today=today,
        animals=len(animal_ids),
        expired=len(expired),
        regrouped=regrouped,
    )


async def run_all(
    sessionmaker: async_sessionmaker[AsyncSession],
    now: dt.datetime | None = None,
    email: digest.DigestConfig | None = None,
) -> list[RanchRun]:
    """The job for every ranch, each in its own transaction, then the email digest."""
    today = ranch_today(now)
    async with sessionmaker() as session:
        ranch_ids = list(await session.scalars(select(Ranch.id).order_by(Ranch.created_at)))
    runs: list[RanchRun] = []
    for ranch_id in ranch_ids:
        async with sessionmaker() as session:
            try:
                runs.append(await run_ranch(session, ranch_id, today))
                await session.commit()
            except Exception:
                await session.rollback()
                log.exception("daily job failed for ranch %s", ranch_id)
    log.info("daily job for %s: %d of %d ranches", today, len(runs), len(ranch_ids))
    if email is None:
        log.info("daily digest for %s skipped: EMAIL_PROVIDER is not set", today)
    else:
        try:
            await digest.send_all(sessionmaker, today, email.channel, email.base_url)
        except Exception:
            log.exception("daily digest for %s failed", today)
    return runs


def start_scheduler(
    sessionmaker: async_sessionmaker[AsyncSession], email: digest.DigestConfig | None = None
) -> AsyncIOScheduler:
    """Run `run_all` every day at 05:00 ranch time, in the running event loop."""
    scheduler = AsyncIOScheduler(timezone=RANCH_TIMEZONE)
    scheduler.add_job(
        run_all,
        CronTrigger(hour=RUN_AT_HOUR, minute=0, timezone=RANCH_TIMEZONE),
        args=[sessionmaker, None, email],
        id="daily-alerts",
        coalesce=True,  # One run after downtime, not one per missed day.
        max_instances=1,
        misfire_grace_time=6 * 3600,
        replace_existing=True,
    )
    scheduler.start()
    return scheduler


async def _main(today: dt.date | None) -> None:
    from smartbell.db import make_engine, make_sessionmaker
    from smartbell.settings import get_settings

    settings = get_settings()
    engine = make_engine(settings.database_url)
    try:
        now = None
        if today is not None:
            now = dt.datetime.combine(today, dt.time(RUN_AT_HOUR), tzinfo=RANCH_TIMEZONE)
        email = digest.digest_config(settings)
        for run in await run_all(make_sessionmaker(engine), now, email):
            print(f"{run.ranch_id} {run.today}: {run.animals} animals, {run.expired} expired")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--today", type=dt.date.fromisoformat, default=None)
    asyncio.run(_main(parser.parse_args().today))
