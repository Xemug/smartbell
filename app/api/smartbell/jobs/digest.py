"""The daily digest job, at 06:00 ranch time: the email (docs/roadmap/email-digest.md) and the push
notification (docs/roadmap/web-push-pwa.md).

An hour after the daily alert job (`jobs.daily`, 05:00), so the tasks it lists are that day's.
Before the email digest it emails Smartbell staff (ADMIN_EMAILS) the SINIIGA transfer requests the
daily job escalated: this is the job that has an email channel when deployed.

Email and push are each skipped, and the log says so, while their settings are unset
(EMAIL_PROVIDER, the VAPID_* keys). A second run on the same day sends nothing new: each message is
keyed by its day.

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
from smartbell.notifications import push as daily_push
from smartbell.notifications.digest import DigestConfig, DigestRun, digest_config, send_all
from smartbell.notifications.push import PushConfig, PushRun, push_config
from smartbell.notifications.siniiga_escalation import notify_support

log = logging.getLogger(__name__)

DIGEST_AT_HOUR = 6  # 06:00 ranch time.
# The most the push may take, so a push service that hangs leaves the email its time (the Cloud Run
# job stops at 30 minutes, scripts/deploy.sh).
PUSH_LIMIT_SECONDS = 5 * 60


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


async def run_push(
    sessionmaker: async_sessionmaker[AsyncSession],
    push: PushConfig | None,
    now: dt.datetime | None = None,
) -> PushRun | None:
    today = ranch_today(now)
    if push is None:
        log.info("daily push for %s skipped: web push is off", today)
        return None
    return await daily_push.send_all(sessionmaker, today, push)


async def run_both(
    sessionmaker: async_sessionmaker[AsyncSession],
    email: DigestConfig | None,
    push: PushConfig | None,
    now: dt.datetime | None = None,
    *,
    support_emails: Sequence[str] = (),
) -> tuple[DigestRun | None, PushRun | None]:
    """The 06:00 run. The push goes first, since it is quick and email is paced; if it breaks or
    hangs, the email still goes out, and then the error is raised."""
    try:
        async with asyncio.timeout(PUSH_LIMIT_SECONDS):
            pushed = await run_push(sessionmaker, push, now)
    finally:
        emailed = await run_digest(sessionmaker, email, now, support_emails=support_emails)
    return emailed, pushed


async def _main() -> None:
    from smartbell.db import make_engine, make_sessionmaker
    from smartbell.settings import get_settings

    settings = get_settings()
    engine = make_engine(settings.database_url)
    try:
        sessions = make_sessionmaker(engine)
        emailed, pushed = await run_both(
            sessions,
            digest_config(settings),
            push_config(settings, sessions),
            support_emails=settings.admin_emails,
        )
        print(emailed or "email off: EMAIL_PROVIDER is not set")
        print(pushed or "push off: no usable VAPID settings")
        if settings.vapid_private_key and pushed is None:
            # The app offers push, but none can be sent: the job must show as failed.
            raise SystemExit("push is set up but its settings are wrong (see the error above)")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    argparse.ArgumentParser(description=__doc__.splitlines()[0]).parse_args()
    asyncio.run(_main())
