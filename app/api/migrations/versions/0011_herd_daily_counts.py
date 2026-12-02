"""Herd counts per day (`track-cows-in-production-over-time`).

A new table; no existing row is touched. `python -m smartbell.jobs.backfill_herd_counts` fills
past days where the events allow it.

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COUNT_COLUMNS = (
    "lactating",
    "dry",
    "sick",
    "in_withdrawal",
    "active_cows",
    "heifers",
    "bulls_on_ranch",
)


def upgrade() -> None:
    op.create_table(
        "herd_daily_counts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("ranch_id", sa.Uuid(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        *(sa.Column(column, sa.Integer(), nullable=False) for column in COUNT_COLUMNS),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        *(
            sa.CheckConstraint(
                f"{column} >= 0", name=op.f(f"ck_herd_daily_counts_{column}_not_negative")
            )
            for column in COUNT_COLUMNS
        ),
        sa.ForeignKeyConstraint(
            ["ranch_id"],
            ["ranches.id"],
            name=op.f("fk_herd_daily_counts_ranch_id_ranches"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_herd_daily_counts")),
        sa.UniqueConstraint("ranch_id", "day", name=op.f("uq_herd_daily_counts_ranch_id_day")),
    )


def downgrade() -> None:
    op.drop_table("herd_daily_counts")
