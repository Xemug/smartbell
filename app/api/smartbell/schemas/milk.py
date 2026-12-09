"""Request and response bodies of the milk records API (docs/domain-model.md §7.3)."""

import datetime as dt
import uuid
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from smartbell.enums import MilkDestination, MilkGranularity, MilkWarning

# Matches the columns: Numeric(10, 2) for the herd total, Numeric(7, 2) for one cow.
HerdLiters = Annotated[Decimal, Field(ge=0, le=99_999_999, decimal_places=2)]
CowLiters = Annotated[Decimal, Field(ge=0, le=999, decimal_places=2)]

# One body is one day's milking: a cow per destination, for a herd of up to 1000 milking cows.
MAX_COW_ENTRIES = 3000


class HerdLogIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The client's id for the log (offline queue): a replay of a stored id answers the stored
    # log and overwrites nothing. A new id for a day already logged overwrites it, as before.
    id: uuid.UUID | None = None
    date: dt.date | None = None  # The ranch's today when omitted.
    total_liters: HerdLiters


class HerdLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    date: dt.date
    total_liters: Decimal
    entered_by: uuid.UUID | None


class CowLogEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The client's id for this row (offline queue): a body whose entries are all stored already
    # is a replay, answered without writing.
    id: uuid.UUID | None = None
    animal_id: uuid.UUID
    destination: MilkDestination = MilkDestination.TANQUE
    liters: CowLiters


class CowLogsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    date: dt.date | None = None  # The ranch's today when omitted.
    entries: list[CowLogEntry] = Field(min_length=1, max_length=MAX_COW_ENTRIES)


class CowLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    animal_id: uuid.UUID
    date: dt.date
    destination: MilkDestination
    liters: Decimal


class CowLogWarning(BaseModel):
    animal_id: uuid.UUID
    code: MilkWarning


class CowLogsOut(BaseModel):
    logs: list[CowLogOut]
    warnings: list[CowLogWarning]


class Bucket(BaseModel):
    start: dt.date
    end: dt.date  # Inclusive.
    total_liters: Decimal  # Sum of the herd logs in the bucket.
    days_logged: int
    avg_daily_liters: Decimal | None  # total ÷ days logged
    avg_liters_per_cow: Decimal | None  # avg daily ÷ avg_lactating_cows
    by_destination: dict[MilkDestination, Decimal]  # Sum of the per-cow logs.
    # The cows lactating on the logged days, averaged, from the daily herd counts. A logged day
    # with no count uses today's lactating cows instead; this says how many days did.
    avg_lactating_cows: Decimal | None
    lactating_fallback_days: int


class LatestDay(BaseModel):
    date: dt.date
    total_liters: Decimal
    liters_per_cow: Decimal | None
    lactating_cows: int  # That day's recorded count, or today's when it has none.
    lactating_fallback: bool  # True when the day has no recorded count.


class MilkSummary(BaseModel):
    granularity: MilkGranularity
    start: dt.date
    end: dt.date
    lactating_cows: int  # Today's, from the projection.
    latest: LatestDay | None  # The newest herd log on or before `end`: the KPI tile.
    buckets: list[Bucket]


class PeakDay(BaseModel):
    date: dt.date
    liters: Decimal
    dim: int | None  # Days in milk on that day; unknown before her last calving.


class CowMilkStats(BaseModel):
    animal_id: uuid.UUID
    days_logged: int
    total_liters: Decimal
    avg_daily_liters: Decimal | None
    peak: PeakDay | None
