"""The herd's milk by destination: tank, becerras and antibióticos, as in the shipped app.

`milk_herd_logs` gains a column per destination; `total_liters` stays as their sum (the milk
produced), checked by the database. Every existing log becomes all tank, so history, totals and KPIs
read as before: those typed in this app (one total), and those imported before this revision, which
summed the legacy app's split. Imports after it keep the split.

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-20
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DESTINATIONS = ("tanque", "becerras", "antibioticos")


def upgrade() -> None:
    with op.batch_alter_table("milk_herd_logs") as batch:
        for name in DESTINATIONS:
            batch.add_column(
                sa.Column(f"{name}_liters", sa.Numeric(10, 2), nullable=False, server_default="0")
            )
    op.execute("UPDATE milk_herd_logs SET tanque_liters = total_liters")
    with op.batch_alter_table("milk_herd_logs") as batch:
        for name in DESTINATIONS:
            # Every write sets all three; the default was only for the existing rows.
            batch.alter_column(f"{name}_liters", server_default=None)
            batch.create_check_constraint(
                op.f(f"ck_milk_herd_logs_{name}_liters_not_negative"), f"{name}_liters >= 0"
            )
        batch.create_check_constraint(
            op.f("ck_milk_herd_logs_total_is_sum"),
            "total_liters = tanque_liters + becerras_liters + antibioticos_liters",
        )


def downgrade() -> None:
    with op.batch_alter_table("milk_herd_logs") as batch:
        batch.drop_constraint(op.f("ck_milk_herd_logs_total_is_sum"), type_="check")
        for name in DESTINATIONS:
            batch.drop_constraint(
                op.f(f"ck_milk_herd_logs_{name}_liters_not_negative"), type_="check"
            )
            batch.drop_column(f"{name}_liters")
