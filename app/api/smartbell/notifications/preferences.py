"""Which channels a person wants for a ranch (`NotificationPreference`, domain-model §1).

A missing row means `DEFAULT_CHANNELS`: the email digest is on for every member, who can turn it
off. That default is the planner's recommendation, pending the founder's confirmation
(docs/roadmap/email-digest.md, open decisions); it lives only here.
"""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import NotificationChannel
from smartbell.models import NotificationPreference

DEFAULT_CHANNELS: tuple[NotificationChannel, ...] = (
    NotificationChannel.IN_APP,
    NotificationChannel.EMAIL,
)
# What a person may pick today; SMS and WhatsApp join once they are built. Push is never a default:
# it is on only once someone turns it on (`notifications.subscriptions`).
AVAILABLE_CHANNELS: tuple[NotificationChannel, ...] = (
    NotificationChannel.IN_APP,
    NotificationChannel.EMAIL,
    NotificationChannel.WEB_PUSH,
)


def effective(row: NotificationPreference | None) -> list[NotificationChannel]:
    """The channels a stored row (or its absence) stands for, unknown names dropped."""
    if row is None:
        return list(DEFAULT_CHANNELS)
    names = set(row.channels or [])
    return [channel for channel in NotificationChannel if channel.value in names]


async def get(
    session: AsyncSession, user_id: uuid.UUID, ranch_id: uuid.UUID
) -> list[NotificationChannel]:
    return effective(await session.get(NotificationPreference, (user_id, ranch_id)))


async def put(
    session: AsyncSession,
    user_id: uuid.UUID,
    ranch_id: uuid.UUID,
    channels: list[NotificationChannel],
) -> list[NotificationChannel]:
    """Store `channels` for the person and ranch. The caller commits."""
    ordered = [channel.value for channel in NotificationChannel if channel in channels]
    row = await session.scalar(
        select(NotificationPreference)
        .where(
            NotificationPreference.user_id == user_id,
            NotificationPreference.ranch_id == ranch_id,
        )
        .with_for_update()
    )
    if row is None:
        row = NotificationPreference(user_id=user_id, ranch_id=ranch_id, channels=ordered)
        session.add(row)
    else:
        row.channels = ordered
    await session.flush()
    return effective(row)
