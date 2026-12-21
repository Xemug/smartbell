"""The Historial feed of the active ranch (`X-Ranch-Id`): who did what (adr 1.7, web 1.20).

    GET /history?category=&role=&from=&to=&animal=&limit=&cursor=
        newest first. `category` and `role` (the doer's role on the ranch now) narrow it;
        `from`/`to` are ranch days, both included; `animal` is a cow's control ID, matched whole
        and ignoring case, and keeps the entries that list that animal. `limit` pages it with an
        opaque `cursor`.

Reading it takes `USERS_VIEW` ("Consulta listado / actividad usuarios", §7.8).
"""

import base64
import binascii
import datetime as dt
import json
import uuid
from collections.abc import Iterable, Sequence
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import HistoryCategory, HistoryKey, Role
from smartbell.i18n.history_es import TEMPLATES
from smartbell.models import Animal, Group, HistoryEntry, Membership, User
from smartbell.schemas.history import (
    HistoryAnimal,
    HistoryGroup,
    HistoryItemOut,
    HistoryList,
    HistoryUser,
)
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext, require
from smartbell.services import history_feed
from smartbell.services.history import render

router = APIRouter(tags=["history"])

Session = Annotated[AsyncSession, Depends(get_session)]
Viewer = Annotated[RanchContext, Depends(require(Permission.USERS_VIEW))]

DEFAULT_LIMIT = 30


def _query_error(field: str, kind: str, msg: str) -> HTTPException:
    return HTTPException(
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail=[{"loc": ["query", field], "type": kind, "msg": msg}],
    )


# The cursor is the last row's `seq` as base64url JSON. Opaque to clients; the ranch
# always comes from the request, never from the cursor.
def _encode_cursor(position: history_feed.FeedPosition) -> str:
    raw = json.dumps([position], separators=(",", ":"))
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def _decode_cursor(cursor: str) -> history_feed.FeedPosition:
    try:
        [seq] = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
        # seq is a BIGINT: a bigger number would reach Postgres and fail there.
        if type(seq) is not int or not 1 <= seq < 2**63:
            raise ValueError
        return seq
    except (binascii.Error, UnicodeDecodeError, ValueError, TypeError):
        raise _query_error("cursor", "invalid_cursor", "Not a cursor for this list") from None


async def _animal_ids(
    session: AsyncSession, ranch_id: uuid.UUID, control_id: str
) -> frozenset[uuid.UUID]:
    """The ranch's animal with exactly this control ID; failing that, every one that matches
    ignoring case (IDs are unique only with case, so "A12" and "a12" can both exist)."""
    rows = (
        await session.execute(
            select(Animal.id, Animal.control_id).where(
                Animal.ranch_id == ranch_id, func.lower(Animal.control_id) == control_id.lower()
            )
        )
    ).all()
    exact = frozenset(animal_id for animal_id, stored in rows if stored == control_id)
    return exact or frozenset(animal_id for animal_id, _ in rows)


class _Lookups:
    """Names for one page's entries, read in one query per table."""

    def __init__(
        self,
        users: dict[uuid.UUID, User],
        roles: dict[uuid.UUID, Role],
        control_ids: dict[uuid.UUID, str],
        groups: set[uuid.UUID],
    ) -> None:
        self.users, self.roles, self.control_ids, self.groups = users, roles, control_ids, groups

    def user(self, user_id: uuid.UUID) -> HistoryUser:
        found = self.users.get(user_id)
        name = " ".join(filter(None, [found.first_name, found.last_name])) if found else None
        return HistoryUser(
            id=user_id,
            name=name,
            photo_url=found.photo_url if found else None,
            role=self.roles.get(user_id),
        )


def _ids(values: Iterable[str]) -> list[uuid.UUID]:
    return [uuid.UUID(value) for value in values]


async def _lookups(
    session: AsyncSession, ranch_id: uuid.UUID, rows: Sequence[HistoryEntry]
) -> _Lookups:
    user_ids = {row.user_id for row in rows if row.user_id} | {
        user_id for row in rows for user_id in _ids(row.refs.get("user_ids", []))
    }
    animal_ids = {animal_id for row in rows for animal_id in _ids(row.refs.get("animal_ids", []))}
    group_ids = {uuid.UUID(row.refs["group_id"]) for row in rows if row.refs.get("group_id")}
    users = {}
    roles = {}
    control_ids = {}
    groups = set()
    if user_ids:
        users = {u.id: u for u in await session.scalars(select(User).where(User.id.in_(user_ids)))}
        roles = dict(
            (
                await session.execute(
                    select(Membership.user_id, Membership.role).where(
                        Membership.ranch_id == ranch_id, Membership.user_id.in_(user_ids)
                    )
                )
            ).all()
        )
    if animal_ids:
        control_ids = dict(
            (
                await session.execute(
                    select(Animal.id, Animal.control_id).where(
                        Animal.ranch_id == ranch_id, Animal.id.in_(animal_ids)
                    )
                )
            ).all()
        )
    if group_ids:
        groups = set(
            await session.scalars(
                select(Group.id).where(Group.ranch_id == ranch_id, Group.id.in_(group_ids))
            )
        )
    return _Lookups(users, roles, control_ids, groups)


def _out(row: HistoryEntry, names: _Lookups) -> HistoryItemOut:
    refs = row.refs
    key = HistoryKey(row.event_key)
    group_id = uuid.UUID(refs["group_id"]) if refs.get("group_id") else None
    # The card links to the destination when animals move or a group is deleted.
    group_name = refs.get("to_group") or refs.get("group")
    group = (
        HistoryGroup(id=group_id if group_id in names.groups else None, name=group_name)
        if group_name
        else None
    )
    return HistoryItemOut(
        id=row.id,
        created_at=history_feed.utc(row.created_at),
        day=history_feed.ranch_day(row.created_at),
        category=row.category,
        card=TEMPLATES[key].card,
        event_key=key,
        text=render(row),
        n=row.n,
        user=names.user(row.user_id) if row.user_id else None,
        animals=[
            HistoryAnimal(id=animal_id, control_id=names.control_ids.get(animal_id))
            for animal_id in _ids(refs.get("animal_ids", []))
        ],
        group=group,
        users=[names.user(user_id) for user_id in _ids(refs.get("user_ids", []))],
        ranch=refs.get("ranch"),
    )


@router.get("/history", operation_id="listHistory")
async def list_history(
    ctx: Viewer,
    session: Session,
    category: HistoryCategory | None = None,
    role: Role | None = None,
    start: Annotated[dt.date | None, Query(alias="from")] = None,
    end: Annotated[dt.date | None, Query(alias="to")] = None,
    animal: Annotated[str | None, Query(max_length=60)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = DEFAULT_LIMIT,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> HistoryList:
    if start is not None and end is not None and end < start:
        raise _query_error("to", "range", "to is before from")
    after = _decode_cursor(cursor) if cursor is not None else None
    control_id = animal.strip() if animal else ""
    where = history_feed.FeedFilter(
        category=category,
        role=role,
        start=start,
        end=end,
        animal_ids=await _animal_ids(session, ctx.ranch_id, control_id) if control_id else None,
    )
    page = await history_feed.feed(session, ctx.ranch_id, where, after=after, limit=limit)
    names = await _lookups(session, ctx.ranch_id, page.rows)
    next_cursor = _encode_cursor(history_feed.position(page.rows[-1])) if page.more else None
    return HistoryList(items=[_out(row, names) for row in page.rows], next_cursor=next_cursor)
