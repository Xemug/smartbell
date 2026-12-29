"""Requests for a SINIIGA its seller still holds (docs/domain-model.md §7.7)."""

import datetime as dt
import uuid

from sqlalchemy import DateTime, ForeignKey, Index, String, text
from sqlalchemy.orm import Mapped, mapped_column

from smartbell.db import Base
from smartbell.enums import SiniigaTransferStatus
from smartbell.models.columns import UuidPk, created_at, str_enum

_OPEN = "status IN ('PENDING', 'ESCALATED')"


class SiniigaTransferRequest(Base):
    """A buyer asks for the number an ACTIVE animal of another ranch holds.

    Links are SET NULL, not CASCADE: when either ranch or animal is deleted the row stays, so the
    daily job can still settle it and tell whoever is left.
    """

    __tablename__ = "siniiga_transfer_requests"
    __table_args__ = (
        # One open request per number, whoever asks.
        Index(
            "uq_siniiga_transfer_requests_open",
            "siniiga",
            unique=True,
            postgresql_where=text(_OPEN),
            sqlite_where=text(_OPEN),
        ),
    )

    id: Mapped[UuidPk]
    siniiga: Mapped[str] = mapped_column(String(24))
    # The buyer.
    ranch_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("ranches.id", ondelete="SET NULL"), index=True
    )
    animal_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("animals.id", ondelete="SET NULL"), index=True
    )
    requested_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    sale_date: Mapped[dt.date]
    note: Mapped[str | None] = mapped_column(String(300))
    # The seller. Never sent to the buyer.
    holder_ranch_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("ranches.id", ondelete="SET NULL"), index=True
    )
    holder_animal_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("animals.id", ondelete="SET NULL"), index=True
    )
    # The seller's task, closed with the request.
    task_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("tasks.id", ondelete="SET NULL"))
    status: Mapped[SiniigaTransferStatus] = mapped_column(
        str_enum(SiniigaTransferStatus, "status"),
        default=SiniigaTransferStatus.PENDING,
        server_default=SiniigaTransferStatus.PENDING,
    )
    created_at: Mapped[dt.datetime] = created_at()
    escalated_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    support_notified_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    closed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
