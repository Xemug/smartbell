"""`siniiga_transfer_requests`, and the two task kinds that carry them: SINIIGA_TRANSFER for the
seller's owner and SINIIGA_TRANSFER_UPDATE for the buyer.

No existing row is touched. The downgrade drops the table with every request in it, and deletes
the tasks of those two kinds.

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

_TABLE = "siniiga_transfer_requests"
_NEW_KINDS = ("SINIIGA_TRANSFER", "SINIIGA_TRANSFER_UPDATE")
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
    "MISSING_SINIIGA",
)


def _quoted(values: Sequence[str]) -> str:
    return "(" + ", ".join(f"'{value}'" for value in values) + ")"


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
        batch.create_check_constraint(op.f("ck_tasks_kind"), f"kind IN {_quoted(kinds)}")
    _restore_task_index()


def _link(column: str, table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        [column], [f"{table}.id"], name=op.f(f"fk_{_TABLE}_{column}_{table}"), ondelete="SET NULL"
    )


def upgrade() -> None:
    _set_kinds((*_KINDS, *_NEW_KINDS))
    op.create_table(
        _TABLE,
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("siniiga", sa.String(length=24), nullable=False),
        sa.Column("ranch_id", sa.Uuid(), nullable=True),
        sa.Column("animal_id", sa.Uuid(), nullable=True),
        sa.Column("requested_by", sa.Uuid(), nullable=True),
        sa.Column("sale_date", sa.Date(), nullable=False),
        sa.Column("note", sa.String(length=300), nullable=True),
        sa.Column("holder_ranch_id", sa.Uuid(), nullable=True),
        sa.Column("holder_animal_id", sa.Uuid(), nullable=True),
        sa.Column("task_id", sa.Uuid(), nullable=True),
        sa.Column(
            "status",
            sa.Enum(
                "PENDING",
                "ESCALATED",
                "CONFIRMED",
                "DECLINED",
                "CANCELLED",
                name="status",
                native_enum=False,
                create_constraint=True,
                length=32,
            ),
            server_default="PENDING",
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("escalated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("support_notified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("closed_by", sa.Uuid(), nullable=True),
        _link("ranch_id", "ranches"),
        _link("animal_id", "animals"),
        _link("requested_by", "users"),
        _link("holder_ranch_id", "ranches"),
        _link("holder_animal_id", "animals"),
        _link("task_id", "tasks"),
        _link("closed_by", "users"),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{_TABLE}")),
    )
    for column in ("ranch_id", "animal_id", "holder_ranch_id", "holder_animal_id"):
        op.create_index(op.f(f"ix_{_TABLE}_{column}"), _TABLE, [column], unique=False)
    is_open = sa.text("status IN ('PENDING', 'ESCALATED')")
    op.create_index(
        f"uq_{_TABLE}_open",
        _TABLE,
        ["siniiga"],
        unique=True,
        postgresql_where=is_open,
        sqlite_where=is_open,
    )


def downgrade() -> None:
    op.drop_table(_TABLE)
    op.execute(f"DELETE FROM tasks WHERE kind IN {_quoted(_NEW_KINDS)}")  # noqa: S608 - constants
    _set_kinds(_KINDS)
