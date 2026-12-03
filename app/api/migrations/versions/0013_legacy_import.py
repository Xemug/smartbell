"""What the legacy Firestore import needs: the import map, milk prices, SINIIGA leftovers.

Only adds: nullable columns and two new tables. No existing row is touched.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("animals") as batch:
        batch.add_column(sa.Column("legacy_siniiga", sa.String(60), nullable=True))
    with op.batch_alter_table("ranches") as batch:
        batch.add_column(sa.Column("has_siniiga_numbers", sa.Boolean(), nullable=True))
    op.create_table(
        "milk_prices",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("ranch_id", sa.Uuid(), nullable=False),
        sa.Column("effective_on", sa.Date(), nullable=False),
        sa.Column("price_per_liter", sa.Numeric(8, 2), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("price_per_liter >= 0", name=op.f("ck_milk_prices_price_not_negative")),
        sa.ForeignKeyConstraint(
            ["ranch_id"],
            ["ranches.id"],
            name=op.f("fk_milk_prices_ranch_id_ranches"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_milk_prices")),
        sa.UniqueConstraint(
            "ranch_id", "effective_on", name=op.f("uq_milk_prices_ranch_id_effective_on")
        ),
    )
    op.create_table(
        "legacy_import_map",
        sa.Column("collection", sa.String(100), nullable=False),
        sa.Column("doc_id", sa.String(200), nullable=False),
        sa.Column("target_id", sa.Uuid(), nullable=False),
        sa.Column(
            "imported_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("collection", "doc_id", name=op.f("pk_legacy_import_map")),
    )


def downgrade() -> None:
    op.drop_table("legacy_import_map")
    op.drop_table("milk_prices")
    with op.batch_alter_table("ranches") as batch:
        batch.drop_column("has_siniiga_numbers")
    with op.batch_alter_table("animals") as batch:
        batch.drop_column("legacy_siniiga")
