"""Every 5 minutes: resend the OneSignal events that didn't go out with their request
(`services.onesignal`), and give up, saying so in the log, on those older than 3 hours.

Ways to run it:
- in the API process, when `DAILY_JOB_ENABLED` is set (`jobs.daily.start_scheduler`);
- once, from a shell or a scheduled Cloud Run job: `python -m smartbell.jobs.onesignal`.
"""

import argparse
import asyncio
import logging

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from smartbell.services.onesignal import OneSignal, ResendRun, resend_pending

log = logging.getLogger(__name__)

EVERY_MINUTES = 5
LIMIT_SECONDS = 4 * 60  # So a run ends before the next one starts.


async def run(sessionmaker: async_sessionmaker[AsyncSession], onesignal: OneSignal) -> ResendRun:
    try:
        async with asyncio.timeout(LIMIT_SECONDS):
            done = await resend_pending(sessionmaker, onesignal)
    except TimeoutError:
        log.error("onesignal: ran out of time; the next run goes on")
        return ResendRun(stuck=True)
    if done != ResendRun():
        log.info("onesignal: %s", done)
    return done


async def _main() -> None:
    from smartbell.db import make_engine, make_sessionmaker
    from smartbell.services.onesignal import onesignal_client
    from smartbell.settings import get_settings

    settings = get_settings()
    onesignal = onesignal_client(settings)
    if onesignal is None:
        print("onesignal off: ONESIGNAL_APP_ID is not set")
        return
    engine = make_engine(settings.database_url)
    try:
        done = await run(make_sessionmaker(engine), onesignal)
        print(done)
        if done.gave_up or done.stuck:  # Messages were lost or will be: show the job as failed.
            raise SystemExit("onesignal: events are not getting through (see the log)")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    argparse.ArgumentParser(description=__doc__.splitlines()[0]).parse_args()
    asyncio.run(_main())
