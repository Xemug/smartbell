"""Two nullable columns for the onboarding (docs/roadmap/onboarding-hub.md).

`users.offer_seen_at`: when the person answered the one-time offer that follows their first cow.
NULL until they skip it or choose a plan; once set, it is never shown again.

`ranch_settings.declared_liters_per_day`: the litres a day the owner said the ranch produces.

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("users", sa.Column("offer_seen_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column(
        "ranch_settings", sa.Column("declared_liters_per_day", sa.Numeric(10, 2), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("ranch_settings", "declared_liters_per_day")
    op.drop_column("users", "offer_seen_at")
