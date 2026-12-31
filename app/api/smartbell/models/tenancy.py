"""Users, ranches and who belongs to what (docs/domain-model.md §1 Tenancy and access)."""

import datetime as dt
import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    DateTime,
    Float,
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from smartbell.db import Base
from smartbell.enums import (
    HerdType,
    NotificationChannel,
    NotificationStatus,
    Role,
    VaccinationPlanStatus,
)
from smartbell.models.columns import Json, UuidPk, created_at, str_enum

DEFAULT_PREG_RECHECK_DAYS = [90, 180]


class User(Base):
    """No password here: identity is Firebase Auth, so `auth` upserts on `firebase_uid`."""

    __tablename__ = "users"

    id: Mapped[UuidPk]
    firebase_uid: Mapped[str | None] = mapped_column(String(128), unique=True)
    first_name: Mapped[str] = mapped_column(String(100))
    last_name: Mapped[str | None] = mapped_column(String(100))
    phone: Mapped[str | None] = mapped_column(String(20))  # E.164
    email: Mapped[str] = mapped_column(String(320), unique=True)
    # When a session first showed Firebase had confirmed the address. Email is only ever sent
    # to a confirmed one: anyone can sign up with someone else's address.
    email_verified_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    photo_url: Mapped[str | None] = mapped_column(String(2048))
    created_at: Mapped[dt.datetime] = created_at()
    last_active_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    # When they answered the one-time offer after their first cow (`onboarding-hub`).
    offer_seen_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    # When they first opened the demo ranch: the only thing recorded about its use. It outlives
    # the ranch, which they may delete.
    tutorial_used_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    # When they said no to recording how they use the app. NULL: on, which is the default.
    usage_recording_off_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    # When they accepted the terms, and the date printed on those terms (`services.terms`).
    terms_accepted_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    terms_version: Mapped[str | None] = mapped_column(String(60))
    # From when only the demo ranch is open to them without accepting. NULL: not counting yet.
    terms_due_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))

    @property
    def usage_recording(self) -> bool:
        return self.usage_recording_off_at is None


class Ranch(Base):
    __tablename__ = "ranches"
    # One demo ranch per person, however many requests arrive at once.
    __table_args__ = (
        Index(
            "uq_ranches_owner_user_id_demo",
            "owner_user_id",
            unique=True,
            postgresql_where=text("is_demo"),
            sqlite_where=text("is_demo"),
        ),
    )

    id: Mapped[UuidPk]
    name: Mapped[str] = mapped_column(String(120))
    address: Mapped[str | None] = mapped_column(String(300))
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    # RESTRICT: ownership moves before the owner's user row can go.
    owner_user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    plan_id: Mapped[str | None] = mapped_column(String(100))  # RevenueCat entitlement, no table.
    vaccination_plan_status: Mapped[VaccinationPlanStatus] = mapped_column(
        str_enum(VaccinationPlanStatus, "vaccination_plan_status"),
        default=VaccinationPlanStatus.PENDIENTE,
        server_default=VaccinationPlanStatus.PENDIENTE,
    )
    # The onboarding question "I have my cows' SINIIGA numbers" (§7.7). NULL: not asked yet.
    has_siniiga_numbers: Mapped[bool | None]
    # "Rancho de ejemplo" (`services.demo`): made-up animals to practise on. Never counted as a real
    # ranch: a query across ranches leaves it out, and tests/test_cross_ranch_queries.py checks.
    is_demo: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
    created_at: Mapped[dt.datetime] = created_at()


class Membership(Base):
    __tablename__ = "memberships"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    ranch_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("ranches.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    role: Mapped[Role] = mapped_column(str_enum(Role, "role"))
    # Codes and role presets belong to `ranch-tenancy-permissions`.
    permissions: Mapped[list[str]] = mapped_column(Json, default=list, server_default="[]")


class NotificationPreference(Base):
    __tablename__ = "notification_preferences"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    ranch_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("ranches.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    channels: Mapped[list[str]] = mapped_column(
        Json,
        default=lambda: [NotificationChannel.IN_APP.value],
        server_default=f'["{NotificationChannel.IN_APP.value}"]',
    )


class RanchSettings(Base):
    """One row per ranch; the column defaults are the confirmed values of §1, §7.5 and §7.6."""

    __tablename__ = "ranch_settings"

    ranch_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("ranches.id", ondelete="CASCADE"), primary_key=True
    )
    gestation_days: Mapped[int] = mapped_column(default=283, server_default="283")
    heat_cycle_days: Mapped[int] = mapped_column(default=21, server_default="21")
    # Total width of the window (§7.6), not the ± of §3.3: 7 means 3 days either side.
    heat_window_days: Mapped[int] = mapped_column(default=7, server_default="7")
    vwp_days: Mapped[int] = mapped_column(default=45, server_default="45")
    preg_check_min_days: Mapped[int] = mapped_column(default=35, server_default="35")
    preg_check_max_days: Mapped[int] = mapped_column(default=45, server_default="45")
    preg_recheck_days: Mapped[list[int]] = mapped_column(
        Json,
        default=lambda: list(DEFAULT_PREG_RECHECK_DAYS),
        server_default=str(DEFAULT_PREG_RECHECK_DAYS),
    )
    dry_off_days_before_calving: Mapped[int] = mapped_column(default=60, server_default="60")
    close_up_days_before_calving: Mapped[int] = mapped_column(default=21, server_default="21")
    fresh_cow_dim: Mapped[int] = mapped_column(default=45, server_default="45")
    diet_change_dim: Mapped[int] = mapped_column(default=120, server_default="120")
    abortion_min_days: Mapped[int] = mapped_column(default=42, server_default="42")
    abortion_max_days: Mapped[int] = mapped_column(default=260, server_default="260")
    heifer_heat_alert_from_months: Mapped[int] = mapped_column(default=13, server_default="13")
    heifer_heat_alert_until_months: Mapped[int] = mapped_column(default=18, server_default="18")
    heifer_breeding_unlock_months: Mapped[int] = mapped_column(default=12, server_default="12")
    herd_type: Mapped[HerdType] = mapped_column(
        str_enum(HerdType, "herd_type"), default=HerdType.DAIRY, server_default=HerdType.DAIRY
    )
    value_per_registered_cow_mxn: Mapped[Decimal] = mapped_column(
        Numeric(10, 2), default=Decimal(2100), server_default="2100"
    )
    target_cow_count: Mapped[int | None]  # The declared herd of the home banner (§7.5).
    # The whole herd's litres a day as the owner put it at onboarding. An estimate, never a milk
    # log: reports must not read it.
    declared_liters_per_day: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))


class Notification(Base):
    __tablename__ = "notifications"
    # One message per key: a daily digest is keyed by its day, so a second run of the job (or a
    # second instance) can't send it twice. Messages without a key are never deduplicated.
    __table_args__ = (UniqueConstraint("user_id", "channel", "dedupe_key"),)

    id: Mapped[UuidPk]
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    channel: Mapped[NotificationChannel] = mapped_column(str_enum(NotificationChannel, "channel"))
    template: Mapped[str] = mapped_column(String(100))
    vars: Mapped[dict[str, Any]] = mapped_column(Json, default=dict, server_default="{}")
    deep_link: Mapped[str | None] = mapped_column(String(2048))
    status: Mapped[NotificationStatus] = mapped_column(
        str_enum(NotificationStatus, "status"),
        default=NotificationStatus.PENDING,
        server_default=NotificationStatus.PENDING,
    )
    sent_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    dedupe_key: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[dt.datetime] = created_at()


class PushSubscription(Base):
    """A browser where someone turned notifications on (web push): what the push service needs to
    reach it. One row per device; signing out there, or a 404/410 from the service, deletes it."""

    __tablename__ = "push_subscriptions"

    id: Mapped[UuidPk]
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    # The push service's address for the device. Whoever holds it can be sent to, so never log it.
    endpoint: Mapped[str] = mapped_column(String(1024), unique=True)
    p256dh: Mapped[str] = mapped_column(String(100))
    auth: Mapped[str] = mapped_column(String(32))
    user_agent: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[dt.datetime] = created_at()
    last_ok_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


class Invitation(Base):
    """An invite to join a ranch (`user-admin`). Only a hash of its link token is stored."""

    __tablename__ = "invitations"
    # One open invite per person and ranch: a second request at the same moment can't leave two.
    __table_args__ = (
        Index(
            "uq_invitations_ranch_id_email_open",
            "ranch_id",
            "email",
            unique=True,
            postgresql_where=text("accepted_at IS NULL"),
            sqlite_where=text("accepted_at IS NULL"),
        ),
    )

    id: Mapped[UuidPk]
    ranch_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("ranches.id", ondelete="CASCADE"), index=True
    )
    email: Mapped[str] = mapped_column(String(320))  # Lowercased; the invitee must sign in with it.
    first_name: Mapped[str] = mapped_column(String(100))
    last_name: Mapped[str | None] = mapped_column(String(100))
    phone: Mapped[str | None] = mapped_column(String(20))  # E.164
    role: Mapped[Role] = mapped_column(str_enum(Role, "role"))
    permissions: Mapped[list[str]] = mapped_column(Json, default=list, server_default="[]")
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)  # sha256 hex of the token
    # SET NULL: an invite outlives the account of whoever sent it.
    invited_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[dt.datetime] = created_at()
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    accepted_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
