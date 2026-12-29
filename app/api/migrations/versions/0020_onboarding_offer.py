"""`users.offer_seen_at`: when the person answered the one-time 50% offer that follows their first
cow. NULL until they skip it or go on to the membership; once set, it is never shown again.

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("users", sa.Column("offer_seen_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "offer_seen_at")
