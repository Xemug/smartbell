"""What a history entry points at (docs/domain-model.md §1, HistoryEntry)."""

import datetime as dt
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from smartbell.enums import HistoryCard, HistoryCategory, HistoryKey, Role
from smartbell.schemas.events import NonBlank


class HistoryRefs(BaseModel):
    """Stored as `HistoryEntry.refs`.

    Names are copied in, not looked up, so an entry reads the same after its group or ranch is
    renamed or deleted. `group_id` is the group the card links to: the destination when animals
    move or a group is deleted.
    """

    model_config = ConfigDict(extra="forbid")

    animal_ids: list[UUID] = []
    user_ids: list[UUID] = []
    group_id: UUID | None = None
    group: NonBlank | None = None
    to_group: NonBlank | None = None
    ranch: NonBlank | None = None
    period: NonBlank | None = None  # A report's, as shown: "01/03/2026 a 31/03/2026".


class HistoryUser(BaseModel):
    """Someone on an entry. `role` is the one they hold on the ranch now: null once they left it.
    `name` is null for a deleted account."""

    id: UUID
    name: str | None
    photo_url: str | None
    role: Role | None


class HistoryAnimal(BaseModel):
    """A cow on a type A card. `control_id` is null once the animal is gone from the registry
    (removed by mistake), so the card shows no link."""

    id: UUID
    control_id: str | None


class HistoryGroup(BaseModel):
    """What a type B card links to. `id` is null once the group is deleted: the name stays."""

    id: UUID | None
    name: str


class HistoryItemOut(BaseModel):
    id: UUID
    created_at: dt.datetime
    day: dt.date  # The ranch day it happened, which the feed groups by.
    category: HistoryCategory
    card: HistoryCard
    event_key: HistoryKey
    text: str  # The Spanish description, from the §3.5 templates.
    n: int
    user: HistoryUser | None  # null when nobody did it (the system).
    animals: list[HistoryAnimal]
    group: HistoryGroup | None
    users: list[HistoryUser]
    ranch: str | None


class HistoryList(BaseModel):
    """A page of `GET /history`. Pass `next_cursor` back as `cursor`, with the same filters, for
    the next page; null on the last one."""

    items: list[HistoryItemOut]
    next_cursor: str | None
