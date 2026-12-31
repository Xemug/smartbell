"""Events on their way to OneSignal (`services.onesignal`)."""

import datetime as dt
import uuid
from typing import Any

from sqlalchemy import DateTime, ForeignKey, Index, String, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column

from smartbell.db import Base
from smartbell.models.columns import Json, UuidPk, created_at

_PENDING = text("sent_at IS NULL AND gave_up_at IS NULL")


class OneSignalOutbox(Base):
    """One event for one person, written with the thing it describes. Pending until `sent_at` or
    `gave_up_at` is set (too old, or the person may no longer be reached). Kept afterwards, so the
    key still stops a repeat."""

    __tablename__ = "onesignal_outbox"
    __table_args__ = (
        # The key is the day, the absence or "once", so nothing is queued twice.
        UniqueConstraint("user_id", "event", "dedupe_key"),
        # What the job looks for every 5 minutes, among rows that are nearly all sent.
        Index(
            "ix_onesignal_outbox_pending",
            "created_at",
            postgresql_where=_PENDING,
            sqlite_where=_PENDING,
        ),
    )

    id: Mapped[UuidPk]  # Also OneSignal's idempotency key.
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    event: Mapped[str] = mapped_column(String(50))
    dedupe_key: Mapped[str] = mapped_column(String(50))
    properties: Mapped[dict[str, Any]] = mapped_column(Json, default=dict, server_default="{}")
    created_at: Mapped[dt.datetime] = created_at()
    sent_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    gave_up_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
