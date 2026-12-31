"""A person's "no" to usage recording
(docs/roadmap/public-privacy-and-terms-pages-with-a-switch-that-stops-clar.md).

`users.usage_recording_off_at`: when they switched it off. NULL: on, as for everyone until they
choose. Downgrading forgets who said no.

Revision ID: 0024
Revises: 0023
Create Date: 2026-12-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0024"
down_revision: str | None = "0023"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "users", sa.Column("usage_recording_off_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("users", "usage_recording_off_at")
