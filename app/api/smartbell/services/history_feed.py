"""The Historial feed: the ranch's history entries, newest first, filtered and paged.

Separate from `history` (the writer), which the services that import `RANCH_TIMEZONE` from
`animals` depend on.
"""

import datetime as dt
import uuid
from dataclasses import dataclass

from sqlalchemy import String, and_, cast, exists, false, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import HistoryCategory, Role
from smartbell.models import HistoryEntry, Membership
from smartbell.services.animals import RANCH_TIMEZONE


@dataclass(frozen=True)
class FeedFilter:
    """`GET /history`'s filters. Dates are ranch days, both ends included."""

    category: HistoryCategory | None = None
    role: Role | None = None
    start: dt.date | None = None
    end: dt.date | None = None
    # Entries listing any of these animals; empty matches nothing.
    animal_ids: frozenset[uuid.UUID] | None = None


# Where a page stops: the last row's `seq`. Its `created_at` is read back from the row, so both
# sides of the comparison are stored values (SQLite keeps `now()` as whole-second text, which a
# bound datetime would not match).
FeedPosition = int


@dataclass(frozen=True)
class FeedPage:
    rows: list[HistoryEntry]
    more: bool


def _day_start(day: dt.date) -> dt.datetime:
    """The UTC moment a ranch day begins."""
    return dt.datetime.combine(day, dt.time(), RANCH_TIMEZONE).astimezone(dt.UTC)


def utc(moment: dt.datetime) -> dt.datetime:
    """SQLite hands timestamps back naive; they were written in UTC."""
    return moment if moment.tzinfo else moment.replace(tzinfo=dt.UTC)


def ranch_day(moment: dt.datetime) -> dt.date:
    return utc(moment).astimezone(RANCH_TIMEZONE).date()


async def feed(
    session: AsyncSession,
    ranch_id: uuid.UUID,
    where: FeedFilter,
    *,
    after: FeedPosition | None,
    limit: int,
) -> FeedPage:
    """The ranch's entries, newest first, filtered, one page after `after`."""
    query = select(HistoryEntry).where(HistoryEntry.ranch_id == ranch_id)
    if where.category is not None:
        query = query.where(HistoryEntry.category == where.category)
    if where.role is not None:
        # The role they hold on this ranch now; someone who left the ranch matches no role.
        query = query.where(
            exists().where(
                Membership.ranch_id == ranch_id,
                Membership.user_id == HistoryEntry.user_id,
                Membership.role == where.role,
            )
        )
    if where.start is not None:
        query = query.where(HistoryEntry.created_at >= _day_start(where.start))
    if where.end is not None:
        query = query.where(HistoryEntry.created_at < _day_start(where.end + dt.timedelta(days=1)))
    if where.animal_ids is not None:
        # refs keeps IDs as strings. A random UUID can't turn up anywhere else in refs, so a text
        # match is a reference to the animal, on SQLite and Postgres alike.
        text = cast(HistoryEntry.refs, String)
        query = query.where(or_(false(), *(text.contains(str(i)) for i in where.animal_ids)))
    if after is not None:
        last = HistoryEntry.__table__.alias("last")
        moment = (
            select(last.c.created_at)
            .where(last.c.ranch_id == ranch_id, last.c.seq == after)
            .scalar_subquery()
        )
        query = query.where(
            or_(
                HistoryEntry.created_at < moment,
                and_(HistoryEntry.created_at == moment, HistoryEntry.seq < after),
            )
        )
    rows = list(
        await session.scalars(
            query.order_by(HistoryEntry.created_at.desc(), HistoryEntry.seq.desc()).limit(limit + 1)
        )
    )
    return FeedPage(rows[:limit], more=len(rows) > limit)


def position(entry: HistoryEntry) -> FeedPosition:
    return entry.seq
