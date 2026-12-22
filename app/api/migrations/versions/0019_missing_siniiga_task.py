"""`tasks.kind` takes MISSING_SINIIGA, the task of a ranch that said it has its SINIIGA numbers and
still has animals without one.

Only the check constraint changes: no column is added and no row is touched. The answer itself,
`ranches.has_siniiga_numbers`, has been there since 0002. The downgrade deletes those tasks, which
the rule makes again after an upgrade.

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_KINDS = (
    "MANUAL",
    "ONBOARDING_TUTORIAL",
    "REGISTER_ANIMALS",
    "BUY_PLAN",
    "FIRST_EVENT",
    "HEAT_OBSERVE",
    "INSEMINATE",
    "PREG_CONFIRM",
    "DRY_OFF",
    "CLOSE_UP",
    "CALVING_OBSERVE",
    "LAST_CALVING_CONFIRM",
    "HEALTH_FOLLOWUP",
    "DIET_CHANGE",
    "MILK_WITHDRAWAL",
    "HEIFER_TO_REGISTER",
    "VACCINE_DUE",
    "DELETION_REVIEW",
)


def _kind_check(kinds: Sequence[str]) -> str:
    return "kind IN (" + ", ".join(f"'{kind}'" for kind in kinds) + ")"


def _restore_task_index() -> None:
    """SQLite's batch rebuild of `tasks` may lose the partial unique index on open alert tasks;
    Postgres alters the table in place and keeps it."""
    bind = op.get_bind()
    if bind.dialect.name != "sqlite":
        return
    names = {index["name"] for index in sa.inspect(bind).get_indexes("tasks")}
    if "uq_tasks_open_alert_id" not in names:
        op.create_index(
            "uq_tasks_open_alert_id",
            "tasks",
            ["alert_id"],
            unique=True,
            sqlite_where=sa.text("status = 'OPEN' AND alert_id IS NOT NULL"),
        )


def _set_kinds(kinds: Sequence[str]) -> None:
    with op.batch_alter_table("tasks") as batch:
        batch.drop_constraint(op.f("ck_tasks_kind"), type_="check")
        batch.create_check_constraint(op.f("ck_tasks_kind"), _kind_check(kinds))
    _restore_task_index()


def upgrade() -> None:
    _set_kinds((*_KINDS, "MISSING_SINIIGA"))


def downgrade() -> None:
    op.execute("DELETE FROM tasks WHERE kind = 'MISSING_SINIIGA'")
    _set_kinds(_KINDS)
