"""Response body of the herd diet and feed cost overview (`GET /diet/overview`)."""

import datetime as dt
import uuid
from decimal import Decimal

from pydantic import BaseModel

from smartbell.enums import MilkGranularity
from smartbell.services.diet_overview import LitersSource

# Every `avg_` value is a daily average over the bucket's counted days (its days up to today).
# Animal counts are animal-days ÷ days, so they can be fractional when the herd changed.


class DietInUse(BaseModel):
    diet: str  # The spelling used most often among the merged variants.
    diet_type: str | None
    avg_animals: Decimal
    avg_daily_cost: Decimal  # Of the animals on it with a daily cost.
    avg_daily_kg: Decimal  # Of the animals on it with daily kg.
    avg_animals_without_cost: Decimal
    avg_animals_without_kg: Decimal


class PotreroFeed(BaseModel):
    group_id: uuid.UUID | None  # None: in no potrero (General).
    name: str | None  # None for General, or a deleted potrero whose name wasn't kept.
    avg_animals: Decimal
    avg_daily_cost: Decimal
    avg_daily_kg: Decimal
    avg_animals_without_diet: Decimal
    avg_animals_without_cost: Decimal


class DietBucket(BaseModel):
    start: dt.date
    end: dt.date  # Inclusive.
    days_counted: int  # Days of the bucket up to today; the averages divide by it.
    avg_animals: Decimal | None  # None when no day counted (a future bucket).
    avg_animals_without_diet: Decimal | None
    avg_animals_without_cost: Decimal | None  # On a diet with no daily cost.
    avg_animals_without_kg: Decimal | None
    # Potrero taken from today's group: the animal has no move on record.
    avg_animals_group_from_current: Decimal | None
    avg_daily_cost: Decimal | None
    avg_daily_kg: Decimal | None
    total_liters: Decimal
    days_with_milk: int
    avg_daily_liters: Decimal | None  # total ÷ days with milk
    # Feed cost of the days with milk ÷ their litres; None without milk.
    cost_per_liter: Decimal | None
    diets: list[DietInUse]  # Most animals first.
    potreros: list[PotreroFeed]


class DietOverview(BaseModel):
    granularity: MilkGranularity
    start: dt.date
    end: dt.date
    group_id: uuid.UUID | None
    liters_source: LitersSource  # HERD_LOG herd-wide; COW_LOGS for one potrero.
    buckets: list[DietBucket]
