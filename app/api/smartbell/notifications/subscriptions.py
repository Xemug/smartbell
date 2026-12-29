"""The devices a person turned push notifications on in (`PushSubscription`).

A device belongs to whoever is signed in on it: subscribing moves its row to them, and signing out
deletes it, so the next person on a shared phone never gets someone else's alerts.
"""

import uuid
from dataclasses import dataclass

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import NotificationChannel
from smartbell.models import Membership, PushSubscription
from smartbell.notifications import preferences

# More than anyone has. Past it the oldest go, so no account can pile up rows or sends.
MAX_DEVICES = 10


@dataclass(frozen=True)
class Device:
    endpoint: str
    p256dh: str
    auth: str
    user_agent: str | None


async def subscribe(session: AsyncSession, user_id: uuid.UUID, device: Device) -> None:
    """Add this device to the person, or take it over from whoever had it. The caller commits."""
    row = await session.scalar(
        select(PushSubscription)
        .where(PushSubscription.endpoint == device.endpoint)
        .with_for_update()
    )
    if row is None:
        row = PushSubscription(endpoint=device.endpoint)
        session.add(row)
    if row.user_id != user_id:
        row.last_ok_at = None
    row.user_id = user_id
    row.p256dh = device.p256dh
    row.auth = device.auth
    row.user_agent = device.user_agent
    await session.flush()
    others = await session.scalars(
        select(PushSubscription.id)
        .where(PushSubscription.user_id == user_id, PushSubscription.id != row.id)
        .order_by(PushSubscription.created_at.desc(), PushSubscription.id)
        .offset(MAX_DEVICES - 1)
    )
    if extra := list(others):
        await session.execute(delete(PushSubscription).where(PushSubscription.id.in_(extra)))


async def unsubscribe(session: AsyncSession, user_id: uuid.UUID, endpoint: str) -> None:
    """Forget this device, if it is the person's. The caller commits."""
    await session.execute(
        delete(PushSubscription).where(
            PushSubscription.user_id == user_id, PushSubscription.endpoint == endpoint
        )
    )


async def turn_on(session: AsyncSession, user_id: uuid.UUID) -> None:
    """Add WEB_PUSH in every ranch of the person, unless some ranch already has it: someone adding
    a second device keeps the ranches they turned off. The caller commits."""
    ranch_ids = list(
        await session.scalars(
            select(Membership.ranch_id)
            .where(Membership.user_id == user_id)
            .order_by(Membership.ranch_id)
        )
    )
    channels = {id_: await preferences.get(session, user_id, id_) for id_ in ranch_ids}
    if any(NotificationChannel.WEB_PUSH in chosen for chosen in channels.values()):
        return
    for ranch_id, chosen in channels.items():
        await preferences.put(session, user_id, ranch_id, [*chosen, NotificationChannel.WEB_PUSH])
