"""Who accepted the terms, when, and which version
(docs/roadmap/accept-the-terms-before-entering-a-real-ranch.md).

`users.terms_accepted_at` and `users.terms_version`: NULL until they accept. `users.terms_due_at`:
from when they can't enter a real ranch without accepting. NULL for everyone who has an account
now: their 30 days start when they first put it off. Downgrading forgets who accepted.

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-31
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    for name in ("terms_accepted_at", "terms_due_at"):
        op.add_column("users", sa.Column(name, sa.DateTime(timezone=True), nullable=True))
    op.add_column("users", sa.Column("terms_version", sa.String(60), nullable=True))


def downgrade() -> None:
    for name in ("terms_version", "terms_due_at", "terms_accepted_at"):
        op.drop_column("users", name)
