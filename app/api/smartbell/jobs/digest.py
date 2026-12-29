"""The daily email digest job (docs/roadmap/email-digest.md), at 06:00 ranch time.

An hour after the daily alert job (`jobs.daily`, 05:00), so the tasks it lists are that day's.
Before the digests it emails Smartbell staff (ADMIN_EMAILS) the SINIIGA transfer requests the daily
job escalated: this is the job that has an email channel when deployed.

Sends nothing, and logs so, while EMAIL_PROVIDER is unset. A second run on the same day sends
nothing new: each digest is keyed by its day.

Ways to run it:
- in the API process, when `DAILY_JOB_ENABLED` is set (`jobs.daily.start_scheduler`);
- once, from a shell or a scheduled Cloud Run job: `python -m smartbell.jobs.digest`. It always
  sends for the ranches' real today: a digest for another day would take that day's key, so the
  real one would then be skipped.
"""

import argparse
import asyncio
import datetime as dt
import logging
from collections.abc import Sequence

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from smartbell.jobs.daily import ranch_today
from smartbell.notifications.digest import DigestConfig, DigestRun, digest_config, send_all
from smartbell.notifications.siniiga_escalation import notify_support

log = logging.getLogger(__name__)

DIGEST_AT_HOUR = 6  # 06:00 ranch time.


async def run_digest(
    sessionmaker: async_sessionmaker[AsyncSession],
    email: DigestConfig | None,
    now: dt.datetime | None = None,
    *,
    support_emails: Sequence[str] = (),
) -> DigestRun | None:
    today = ranch_today(now)
    await notify_support(sessionmaker, email, support_emails)
    if email is None:
        log.info("daily digest for %s skipped: EMAIL_PROVIDER is not set", today)
        return None
    return await send_all(sessionmaker, today, email)


async def _main() -> None:
    from smartbell.db import make_engine, make_sessionmaker
    from smartbell.settings import get_settings

    settings = get_settings()
    engine = make_engine(settings.database_url)
    try:
        run = await run_digest(
            make_sessionmaker(engine),
            digest_config(settings),
            support_emails=settings.admin_emails,
        )
        print(run or "email off: EMAIL_PROVIDER is not set")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    argparse.ArgumentParser(description=__doc__.splitlines()[0]).parse_args()
    asyncio.run(_main())
