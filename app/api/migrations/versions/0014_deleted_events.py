"""Tombstones of deleted events, so a replayed create with a client id can't recreate one.

Only adds a table. No existing row is touched.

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
    op.create_table(
        "deleted_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("ranch_id", sa.Uuid(), nullable=False),
        sa.Column("animal_id", sa.Uuid(), nullable=False),
        sa.Column(
            "deleted_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["ranch_id"],
            ["ranches.id"],
            name=op.f("fk_deleted_events_ranch_id_ranches"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_deleted_events")),
    )
    op.create_index(
        op.f("ix_deleted_events_ranch_id"), "deleted_events", ["ranch_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_deleted_events_ranch_id"), table_name="deleted_events")
    op.drop_table("deleted_events")
