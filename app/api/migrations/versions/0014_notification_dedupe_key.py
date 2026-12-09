"""Notifications: a dedupe key, so the daily digest goes out at most once per person and day.

Nullable, no row touched; NULL keys never collide, so existing rows are unaffected.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("notifications") as batch:
        batch.add_column(sa.Column("dedupe_key", sa.String(length=200), nullable=True))
        batch.create_unique_constraint(
            op.f("uq_notifications_user_id_channel_dedupe_key"),
            ["user_id", "channel", "dedupe_key"],
        )


def downgrade() -> None:
    with op.batch_alter_table("notifications") as batch:
        batch.drop_constraint(op.f("uq_notifications_user_id_channel_dedupe_key"), type_="unique")
        batch.drop_column("dedupe_key")
