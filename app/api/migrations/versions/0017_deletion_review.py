"""Deletion requests can be approved or rejected.

- `deletion_requests.ranch_id`, filled from each request's event, so a request whose event was
  deleted on approval still belongs to its ranch.
- `deletion_requests.event_id` is nullable with ON DELETE SET NULL (was CASCADE): approving deletes
  the event and the decision is kept.
- `reviewed_by` and `reviewed_at`: who approved or rejected it, and when.
- `tasks.kind` takes DELETION_REVIEW, the task that asks the approver to decide.

No existing request changes status. Numbered 0017 because #79 takes 0016; it revises 0015 until
#79 merges, and then must revise 0016 instead (one line, below).

Revision ID: 0017
Revises: 0015
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | None = "0015"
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


def upgrade() -> None:
    with op.batch_alter_table("deletion_requests") as batch:
        batch.add_column(sa.Column("ranch_id", sa.Uuid(), nullable=True))
        batch.add_column(sa.Column("reviewed_by", sa.Uuid(), nullable=True))
        batch.add_column(sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True))
    op.execute(
        "UPDATE deletion_requests SET ranch_id ="
        " (SELECT events.ranch_id FROM events WHERE events.id = deletion_requests.event_id)"
    )
    with op.batch_alter_table("deletion_requests") as batch:
        batch.alter_column("ranch_id", existing_type=sa.Uuid(), nullable=False)
        batch.create_foreign_key(
            op.f("fk_deletion_requests_ranch_id_ranches"),
            "ranches",
            ["ranch_id"],
            ["id"],
            ondelete="CASCADE",
        )
        batch.create_index(op.f("ix_deletion_requests_ranch_id"), ["ranch_id"])
        batch.create_foreign_key(
            op.f("fk_deletion_requests_reviewed_by_users"),
            "users",
            ["reviewed_by"],
            ["id"],
            ondelete="SET NULL",
        )
        batch.drop_constraint(op.f("fk_deletion_requests_event_id_events"), type_="foreignkey")
        batch.alter_column("event_id", existing_type=sa.Uuid(), nullable=True)
        batch.create_foreign_key(
            op.f("fk_deletion_requests_event_id_events"),
            "events",
            ["event_id"],
            ["id"],
            ondelete="SET NULL",
        )
    with op.batch_alter_table("tasks") as batch:
        batch.drop_constraint(op.f("ck_tasks_kind"), type_="check")
        batch.create_check_constraint(
            op.f("ck_tasks_kind"), _kind_check((*_KINDS, "DELETION_REVIEW"))
        )
    _restore_task_index()


def downgrade() -> None:
    op.execute("DELETE FROM tasks WHERE kind = 'DELETION_REVIEW'")
    with op.batch_alter_table("tasks") as batch:
        batch.drop_constraint(op.f("ck_tasks_kind"), type_="check")
        batch.create_check_constraint(op.f("ck_tasks_kind"), _kind_check(_KINDS))
    _restore_task_index()
    # A request whose event is gone can't point at it again under the old NOT NULL.
    op.execute("DELETE FROM deletion_requests WHERE event_id IS NULL")
    with op.batch_alter_table("deletion_requests") as batch:
        batch.drop_constraint(op.f("fk_deletion_requests_event_id_events"), type_="foreignkey")
        batch.alter_column("event_id", existing_type=sa.Uuid(), nullable=False)
        batch.create_foreign_key(
            op.f("fk_deletion_requests_event_id_events"),
            "events",
            ["event_id"],
            ["id"],
            ondelete="CASCADE",
        )
        batch.drop_constraint(op.f("fk_deletion_requests_reviewed_by_users"), type_="foreignkey")
        batch.drop_index(op.f("ix_deletion_requests_ranch_id"))
        batch.drop_constraint(op.f("fk_deletion_requests_ranch_id_ranches"), type_="foreignkey")
        batch.drop_column("reviewed_at")
        batch.drop_column("reviewed_by")
        batch.drop_column("ranch_id")
