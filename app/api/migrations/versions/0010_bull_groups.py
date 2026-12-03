"""Bull groups: a group type that holds the bulls on the ranch.

Only the CHECK on `groups.type` changes; no existing row is touched.

On SQLite, batch mode rebuilds `groups` from reflection, which can't see 0009's expression index
on `lower(name)`, so it would be dropped silently; it is re-created after each rebuild. Postgres
alters the table in place and keeps it.

Revision ID: 0010
Revises: 0009
Create Date: 2026-11-27
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _restore_name_index() -> None:
    """Re-create 0009's index, which SQLite's batch rebuild of `groups` loses."""
    if op.get_bind().dialect.name == "sqlite":
        op.create_index(
            "uq_groups_ranch_id_lower_name",
            "groups",
            ["ranch_id", sa.text("lower(name)")],
            unique=True,
        )


def upgrade() -> None:
    with op.batch_alter_table("groups") as batch:
        batch.drop_constraint(op.f("ck_groups_type"), type_="check")
        batch.create_check_constraint(
            op.f("ck_groups_type"), "type IN ('PRESET', 'CUSTOM', 'TORO')"
        )
    _restore_name_index()


def downgrade() -> None:
    op.execute("DELETE FROM groups WHERE type = 'TORO'")
    with op.batch_alter_table("groups") as batch:
        batch.drop_constraint(op.f("ck_groups_type"), type_="check")
        batch.create_check_constraint(op.f("ck_groups_type"), "type IN ('PRESET', 'CUSTOM')")
    _restore_name_index()
