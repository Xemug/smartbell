"""Request and response bodies of the milk records API (docs/domain-model.md §7.3)."""

import datetime as dt
import uuid
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

from smartbell.enums import MilkDestination, MilkGranularity, MilkWarning
from smartbell.models import MilkHerdLog

# Matches the columns: Numeric(10, 2) for the herd total, Numeric(7, 2) for one cow.
MAX_HERD_LITERS = Decimal(99_999_999)  # Numeric(10, 2), the herd log's columns.
HerdLiters = Annotated[Decimal, Field(ge=0, le=MAX_HERD_LITERS, decimal_places=2)]
CowLiters = Annotated[Decimal, Field(ge=0, le=999, decimal_places=2)]

# One body is one day's milking: a cow per destination, for a herd of up to 1000 milking cows.
MAX_COW_ENTRIES = 3000


class HerdLogIn(BaseModel):
    """The herd's litres for a day by destination; a destination left out is zero.

    `total_liters` alone is the older body (before destinations): all of it is tank. It stays
    accepted so writes queued offline by older clients still replay. Send one or the other.
    """

    model_config = ConfigDict(extra="forbid")

    # The client's id for the log (offline queue): a replay of a stored id answers the stored
    # log and overwrites nothing. A new id for a day already logged overwrites it, as before.
    id: uuid.UUID | None = None
    date: dt.date | None = None  # The ranch's today when omitted.
    # At least one destination: an empty split would silently zero the day.
    by_destination: dict[MilkDestination, HerdLiters] | None = Field(None, min_length=1)
    total_liters: HerdLiters | None = None

    @model_validator(mode="after")
    def _one_shape(self) -> "HerdLogIn":
        if (self.by_destination is None) == (self.total_liters is None):
            raise ValueError("Send by_destination or total_liters, not both or neither")
        # The total is stored too, so the three together must fit its column.
        if sum((self.by_destination or {}).values(), Decimal(0)) > MAX_HERD_LITERS:
            raise ValueError(f"The destinations add up to more than {MAX_HERD_LITERS} litres")
        return self

    def liters(self) -> dict[MilkDestination, Decimal]:
        if self.by_destination is not None:
            return dict(self.by_destination)
        # The validator guarantees total_liters here.
        return {MilkDestination.TANQUE: self.total_liters or Decimal(0)}


class HerdLogOut(BaseModel):
    date: dt.date
    total_liters: Decimal  # The sum of the destinations: the milk produced.
    by_destination: dict[MilkDestination, Decimal]
    entered_by: uuid.UUID | None

    @classmethod
    def from_log(cls, log: "MilkHerdLog") -> "HerdLogOut":
        return cls(
            date=log.date,
            total_liters=log.total_liters,
            by_destination={
                destination: log.liters(destination) for destination in MilkDestination
            },
            entered_by=log.entered_by,
        )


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
    # True: each cow named has her day replaced, a destination left out is cleared. False: only
    # the destinations named are set, so a late replay can't clear what another device logged.
    replace_day: bool = True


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
    # The herd logs by destination (tank / becerras / antibióticos): summed over the bucket, and
    # averaged per logged day (empty with none logged). The chart's three lines.
    herd_by_destination: dict[MilkDestination, Decimal]
    avg_daily_by_destination: dict[MilkDestination, Decimal]


class LatestDay(BaseModel):
    date: dt.date
    total_liters: Decimal
    liters_per_cow: Decimal | None
    lactating_cows: int  # That day's recorded count, or today's when it has none.
    lactating_fallback: bool  # True when the day has no recorded count.
    tank_liters: Decimal  # That day's milk for sale.
    tank_liters_per_cow: Decimal | None  # The "Leche en tanque · lt/día por vaca" KPI.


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


# --- Price per litre ---------------------------------------------------------------------------

# The column: Numeric(8, 2), in MXN.
PricePerLiter = Annotated[Decimal, Field(ge=0, le=Decimal("999999.99"), decimal_places=2)]


class MilkPriceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    effective_on: dt.date | None = None  # The ranch's today when omitted.
    price_per_liter: PricePerLiter


class MilkPriceEdit(BaseModel):
    """What is left out (or null) stays as it is."""

    model_config = ConfigDict(extra="forbid")

    effective_on: dt.date | None = None
    price_per_liter: PricePerLiter | None = None


class MilkPriceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    effective_on: dt.date
    price_per_liter: Decimal
