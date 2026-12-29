"""The demo ranch (docs/roadmap/demo-ranch-walkthrough-for-farmers-who-skip-their-first-cow.md).

`ranches.is_demo`: a ranch of made-up animals to practise on, at most one per owner. Every ranch
that exists today is a real one.

`users.tutorial_used_at`: when the person first opened it.

Downgrading deletes the demo ranches: without the flag they would pass for real ones.

Revision ID: 0023
Revises: 0022
Create Date: 2026-12-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0023"
down_revision: str | None = "0022"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "ranches",
        sa.Column("is_demo", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.create_index(
        "uq_ranches_owner_user_id_demo",
        "ranches",
        ["owner_user_id"],
        unique=True,
        postgresql_where=sa.text("is_demo"),
        sqlite_where=sa.text("is_demo"),
    )
    op.add_column("users", sa.Column("tutorial_used_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.execute("DELETE FROM ranches WHERE is_demo")
    op.drop_column("users", "tutorial_used_at")
    op.drop_index("uq_ranches_owner_user_id_demo", table_name="ranches")
    op.drop_column("ranches", "is_demo")
