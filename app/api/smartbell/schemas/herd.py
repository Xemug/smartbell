"""Response bodies of the herd counts API (`track-cows-in-production-over-time`)."""

import datetime as dt
from decimal import Decimal

from pydantic import BaseModel

from smartbell.enums import MilkGranularity


class HerdCountValues(BaseModel):
    lactating: int
    dry: int
    sick: int
    in_withdrawal: int
    active_cows: int
    heifers: int
    bulls_on_ranch: int


class HerdCountAverages(BaseModel):
    lactating: Decimal
    dry: Decimal
    sick: Decimal
    in_withdrawal: Decimal
    active_cows: Decimal
    heifers: Decimal
    bulls_on_ranch: Decimal


class HerdCountBucket(BaseModel):
    start: dt.date
    end: dt.date  # Inclusive.
    days_recorded: int  # Days of the bucket with a count; the others are left out, not guessed.
    average: HerdCountAverages | None  # Each count averaged over the recorded days.
    last_date: dt.date | None  # The bucket's last recorded day…
    last: HerdCountValues | None  # …and its counts.


class HerdCounts(BaseModel):
    granularity: MilkGranularity
    start: dt.date
    end: dt.date
    buckets: list[HerdCountBucket]
