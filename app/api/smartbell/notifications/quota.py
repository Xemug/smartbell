"""The email send-volume guard: emails per UTC day and month, against the provider's limits.

Counted from our own `Notification` rows (EMAIL, SENT or PENDING: an email that may have gone
out), so it needs nothing from the provider. Limits default to Resend's free tier (100 a day,
3000 a month). The digest logs the usage every run, a WARNING once 80% of either limit is used,
and an ERROR when the cap stops it; the rest of that day is skipped, not queued.
"""

import datetime as dt
import logging
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import NotificationChannel, NotificationStatus
from smartbell.models import Notification

log = logging.getLogger(__name__)

WARN_RATIO = 0.8


@dataclass(frozen=True)
class Limits:
    daily: int = 100
    monthly: int = 3000


DEFAULT_LIMITS = Limits()


async def _count_since(session: AsyncSession, since: dt.datetime) -> int:
    count = await session.scalar(
        select(func.count())
        .select_from(Notification)
        .where(
            Notification.channel == NotificationChannel.EMAIL,
            Notification.status.in_([NotificationStatus.SENT, NotificationStatus.PENDING]),
            Notification.created_at >= since,
        )
    )
    return int(count or 0)


class Quota:
    """Today's and this month's email counts, kept up to date as the run sends."""

    def __init__(self, limits: Limits, day: int, month: int) -> None:
        self.limits = limits
        self.day = day
        self.month = month
        self._warned = self._near()

    @classmethod
    async def load(
        cls, session: AsyncSession, limits: Limits, now: dt.datetime | None = None
    ) -> "Quota":
        now = (now or dt.datetime.now(dt.UTC)).astimezone(dt.UTC)
        day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        month_start = day_start.replace(day=1)
        return cls(
            limits,
            await _count_since(session, day_start),
            await _count_since(session, month_start),
        )

    def _near(self) -> bool:
        return (
            self.day >= WARN_RATIO * self.limits.daily
            or self.month >= WARN_RATIO * self.limits.monthly
        )

    def line(self) -> str:
        return (
            f"email usage: {self.day}/{self.limits.daily} today, "
            f"{self.month}/{self.limits.monthly} this month (UTC)"
        )

    def report(self) -> None:
        """The line the founder watches to know when to change tiers."""
        if self._near():
            log.warning("%s: 80%% of a limit reached", self.line())
        else:
            log.info(self.line())

    def allows(self) -> bool:
        return self.day < self.limits.daily and self.month < self.limits.monthly

    def record(self) -> None:
        self.day += 1
        self.month += 1
        if not self._warned and self._near():
            self._warned = True
            log.warning("%s: 80%% of a limit reached", self.line())
