"""Herd counts per day (docs/roadmap/track-cows-in-production-over-time.md).

The animals table only holds today's projection, so the daily job snapshots how many cows are
lactating, dry, sick and in withdrawal, and the rest of the herd, once a day per ranch. Milk
summaries divide by a day's `lactating`, and the herd diet overview reads cows per day from here,
so keep the shape stable.
"""

import datetime as dt
import uuid

from sqlalchemy import CheckConstraint, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from smartbell.db import Base
from smartbell.models.columns import UuidPk, created_at

COUNT_COLUMNS = (
    "lactating",
    "dry",
    "sick",
    "in_withdrawal",
    "active_cows",
    "heifers",
    "bulls_on_ranch",
)


class HerdDailyCount(Base):
    """One row per ranch per day. The daily job overwrites today's; the backfill never
    overwrites a row that exists."""

    __tablename__ = "herd_daily_counts"
    __table_args__ = (
        UniqueConstraint("ranch_id", "day"),
        *(
            CheckConstraint(f"{column} >= 0", name=f"{column}_not_negative")
            for column in COUNT_COLUMNS
        ),
    )

    id: Mapped[UuidPk]
    ranch_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ranches.id", ondelete="CASCADE"))
    day: Mapped[dt.date]
    lactating: Mapped[int]  # Active cows with lactation_state LACTANDO.
    dry: Mapped[int]  # Active cows with lactation_state SECA.
    sick: Mapped[int]  # Active cows flagged sick.
    in_withdrawal: Mapped[int]  # Active cows whose milk is withheld that day.
    active_cows: Mapped[int]  # kind VACA, status ACTIVE.
    heifers: Mapped[int]  # kind VAQUILLA, status ACTIVE.
    bulls_on_ranch: Mapped[int]  # kind TORO, status ACTIVE, not SEMEN only.
    created_at: Mapped[dt.datetime] = created_at()
