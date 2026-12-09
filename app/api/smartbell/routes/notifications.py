"""The caller's own notification channels in the active ranch (`notifications.preferences`).

Only ever the caller's row for the ranch in `X-Ranch-Id`, which they must belong to: no user or
ranch id is taken from the body or the path. Any member may change their own; no permission code.
"""

from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import NotificationChannel
from smartbell.notifications import preferences
from smartbell.security.ranch import RanchContext, get_ranch_context

router = APIRouter(tags=["notifications"])


class PreferencesOut(BaseModel):
    channels: list[NotificationChannel]
    available: list[NotificationChannel]


class PreferencesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # domain-model §1: at least one channel.
    channels: list[NotificationChannel] = Field(min_length=1, max_length=len(NotificationChannel))

    @field_validator("channels")
    @classmethod
    def _available_only(cls, channels: list[NotificationChannel]) -> list[NotificationChannel]:
        unavailable = [c for c in channels if c not in preferences.AVAILABLE_CHANNELS]
        if unavailable:
            raise ValueError(f"channel not available: {', '.join(unavailable)}")
        return channels


def _out(channels: list[NotificationChannel]) -> PreferencesOut:
    return PreferencesOut(channels=channels, available=list(preferences.AVAILABLE_CHANNELS))


@router.get("/ranch/notification-preferences", operation_id="getNotificationPreferences")
async def get_preferences(
    ctx: Annotated[RanchContext, Depends(get_ranch_context)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> PreferencesOut:
    return _out(await preferences.get(session, ctx.user.id, ctx.ranch_id))


@router.put("/ranch/notification-preferences", operation_id="putNotificationPreferences")
async def put_preferences(
    body: PreferencesIn,
    ctx: Annotated[RanchContext, Depends(get_ranch_context)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> PreferencesOut:
    # Read before the try: a rollback expires `ctx.user`, and reloading it can't happen here.
    user_id, ranch_id = ctx.user.id, ctx.ranch_id
    try:
        channels = await preferences.put(session, user_id, ranch_id, body.channels)
        await session.commit()
    except IntegrityError:  # The same person's other request created the row first.
        await session.rollback()
        channels = await preferences.put(session, user_id, ranch_id, body.channels)
        await session.commit()
    return _out(channels)
