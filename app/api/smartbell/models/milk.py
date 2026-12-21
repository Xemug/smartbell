"""Milk logs (docs/domain-model.md §7.3)."""

import datetime as dt
import uuid
from decimal import Decimal

from sqlalchemy import CheckConstraint, ForeignKey, Index, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from smartbell.db import Base
from smartbell.enums import MilkDestination
from smartbell.models.columns import RanchId, UuidPk, created_at, str_enum


class MilkHerdLog(Base):
    """One row per ranch per day; re-entering a day overwrites it.

    The herd's litres by destination, typed by the farmer as in the shipped app: tank (milk for
    sale), becerras (fed to young stock; "Vaquillas" on screen) and antibióticos (from treated
    cows). `total_liters` is their sum, the milk produced, kept so production figures read one
    column. Per-cow logs never change these (the founder, 2026-12-20).
    """

    __tablename__ = "milk_herd_logs"
    __table_args__ = (
        UniqueConstraint("ranch_id", "date"),
        CheckConstraint("total_liters >= 0", name="total_liters_not_negative"),
        CheckConstraint("tanque_liters >= 0", name="tanque_liters_not_negative"),
        CheckConstraint("becerras_liters >= 0", name="becerras_liters_not_negative"),
        CheckConstraint("antibioticos_liters >= 0", name="antibioticos_liters_not_negative"),
        CheckConstraint(
            "total_liters = tanque_liters + becerras_liters + antibioticos_liters",
            name="total_is_sum",
        ),
    )

    id: Mapped[UuidPk]
    ranch_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ranches.id", ondelete="CASCADE"))
    date: Mapped[dt.date]
    total_liters: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    tanque_liters: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    becerras_liters: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    antibioticos_liters: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    entered_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[dt.datetime] = created_at()

    def liters(self, destination: MilkDestination) -> Decimal:
        return {
            MilkDestination.TANQUE: self.tanque_liters,
            MilkDestination.BECERRAS: self.becerras_liters,
            MilkDestination.ANTIBIOTICOS: self.antibioticos_liters,
        }[destination]


class MilkCowLog(Base):
    """One row per cow, day and destination; re-entering one overwrites it."""

    __tablename__ = "milk_cow_logs"
    __table_args__ = (
        Index(
            "uq_milk_cow_logs_animal_id_date_destination",
            "animal_id",
            "date",
            "destination",
            unique=True,
        ),
        CheckConstraint("liters >= 0", name="liters_not_negative"),
    )

    id: Mapped[UuidPk]
    ranch_id: Mapped[RanchId]
    animal_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("animals.id", ondelete="CASCADE"))
    date: Mapped[dt.date]
    liters: Mapped[Decimal] = mapped_column(Numeric(7, 2))
    destination: Mapped[MilkDestination] = mapped_column(str_enum(MilkDestination, "destination"))
    created_at: Mapped[dt.datetime] = created_at()


class MilkLogId(Base):
    """Every client id a milk-log create was accepted with (offline queue). A replay of one is
    recognised even after its row was deleted, or kept another device's id when overwritten.
    `animal_id` and `destination` are empty for a herd log."""

    __tablename__ = "milk_log_ids"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    ranch_id: Mapped[RanchId]
    date: Mapped[dt.date]
    animal_id: Mapped[uuid.UUID | None]
    destination: Mapped[str | None] = mapped_column(String(32))
    created_at: Mapped[dt.datetime] = created_at()


class MilkPrice(Base):
    """The ranch's milk price per litre over time: the latest one on or before a day applies."""

    __tablename__ = "milk_prices"
    __table_args__ = (
        UniqueConstraint("ranch_id", "effective_on"),
        CheckConstraint("price_per_liter >= 0", name="price_not_negative"),
    )

    id: Mapped[UuidPk]
    ranch_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("ranches.id", ondelete="CASCADE"))
    effective_on: Mapped[dt.date]
    price_per_liter: Mapped[Decimal] = mapped_column(Numeric(8, 2))
    created_at: Mapped[dt.datetime] = created_at()
