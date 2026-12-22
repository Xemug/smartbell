"""Técnicos de campo can register animals ("Altas vacas", docs/domain-model.md §7.8).

A membership stores its own codes, so the new role preset reaches existing members only by adding
ANIMALS_CREATE to their lists. Until now the role could not hold it, so nobody has switched it off
on purpose. Invitations still open get it too, because accepting one copies its codes. The
exception is an invitation whose sender can't grant the code: accepting it would then be refused.

Only data changes, and only for this role.

Revision ID: 0018
Revises: 0016
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0018"
# 0017 belongs to a pull request not merged yet; whichever lands second is chained onto the other.
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ROLE = "TECNICO_CAMPO"
_CODE = "ANIMALS_CREATE"

_json = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")
_memberships = sa.table(
    "memberships",
    sa.column("user_id", sa.Uuid()),
    sa.column("ranch_id", sa.Uuid()),
    sa.column("role", sa.String()),
    sa.column("permissions", _json),
)
_invitations = sa.table(
    "invitations",
    sa.column("id", sa.Uuid()),
    sa.column("ranch_id", sa.Uuid()),
    sa.column("role", sa.String()),
    sa.column("permissions", _json),
    sa.column("invited_by_user_id", sa.Uuid()),
    sa.column("accepted_at", sa.DateTime(timezone=True)),
)


def upgrade() -> None:
    bind = op.get_bind()
    m, i = _memberships.c, _invitations.c
    for row in bind.execute(sa.select(_memberships).where(m.role == _ROLE)).all():
        if _CODE not in row.permissions:
            bind.execute(
                _memberships.update()
                .where(m.user_id == row.user_id, m.ranch_id == row.ranch_id)
                .values(permissions=[_CODE, *row.permissions])  # First in the table's order.
            )

    pending = sa.select(_invitations).where(i.role == _ROLE, i.accepted_at.is_(None))
    for row in bind.execute(pending).all():
        sender = bind.execute(
            sa.select(m.role, m.permissions).where(
                m.user_id == row.invited_by_user_id, m.ranch_id == row.ranch_id
            )
        ).one_or_none()
        grantable = sender is not None and (sender.role == "DUENO" or _CODE in sender.permissions)
        if grantable and _CODE not in row.permissions:
            bind.execute(
                _invitations.update()
                .where(i.id == row.id)
                .values(permissions=[_CODE, *row.permissions])
            )


def downgrade() -> None:
    """The role couldn't hold the code before, so every copy of it goes."""
    bind = op.get_bind()
    m, i = _memberships.c, _invitations.c
    for row in bind.execute(sa.select(_memberships).where(m.role == _ROLE)).all():
        bind.execute(
            _memberships.update()
            .where(m.user_id == row.user_id, m.ranch_id == row.ranch_id)
            .values(permissions=[code for code in row.permissions if code != _CODE])
        )
    for row in bind.execute(sa.select(_invitations).where(i.role == _ROLE)).all():
        bind.execute(
            _invitations.update()
            .where(i.id == row.id)
            .values(permissions=[code for code in row.permissions if code != _CODE])
        )
