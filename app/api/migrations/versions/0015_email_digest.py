"""The email digest: a dedupe key on notifications, and when a user's email was confirmed.

`notifications.dedupe_key` keeps the daily digest to one per person and day (unique with user
and channel; NULL keys never collide). `users.email_verified_at` is set on the first session whose
token says the address is confirmed; email goes only to those. Both nullable, no row touched.

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("notifications") as batch:
        batch.add_column(sa.Column("dedupe_key", sa.String(length=200), nullable=True))
        batch.create_unique_constraint(
            op.f("uq_notifications_user_id_channel_dedupe_key"),
            ["user_id", "channel", "dedupe_key"],
        )
    op.add_column(
        "users", sa.Column("email_verified_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.drop_column("email_verified_at")
    with op.batch_alter_table("notifications") as batch:
        batch.drop_constraint(op.f("uq_notifications_user_id_channel_dedupe_key"), type_="unique")
        batch.drop_column("dedupe_key")
