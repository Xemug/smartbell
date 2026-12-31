"""`onesignal_outbox`: events waiting to reach OneSignal, and those that did
(docs/roadmap/connect-onesignal-to-the-new-app.md).

One row per person, event and key (a day, an absence or "once"). Goes with its user. A new table
only: no existing row or column is touched.

Revision ID: 0025
Revises: 0024
Create Date: 2026-12-31
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PENDING = sa.text("sent_at IS NULL AND gave_up_at IS NULL")


def upgrade() -> None:
    op.create_table(
        "onesignal_outbox",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("event", sa.String(length=50), nullable=False),
        sa.Column("dedupe_key", sa.String(length=50), nullable=False),
        sa.Column(
            "properties",
            sa.JSON().with_variant(postgresql.JSONB(), "postgresql"),
            server_default="{}",
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("gave_up_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_onesignal_outbox_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_onesignal_outbox")),
        sa.UniqueConstraint(
            "user_id",
            "event",
            "dedupe_key",
            name=op.f("uq_onesignal_outbox_user_id_event_dedupe_key"),
        ),
    )
    op.create_index(
        "ix_onesignal_outbox_pending",
        "onesignal_outbox",
        ["created_at"],
        postgresql_where=PENDING,
        sqlite_where=PENDING,
    )


def downgrade() -> None:
    op.drop_index("ix_onesignal_outbox_pending", table_name="onesignal_outbox")
    op.drop_table("onesignal_outbox")
