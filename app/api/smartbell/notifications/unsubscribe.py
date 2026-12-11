"""One-click email unsubscribe: a signed link in every email, and what it does.

The token names the user and is signed with SECRET_KEY (HMAC-SHA256), so nobody can unsubscribe
someone else. It does not expire: an old email's link must keep working. Using it turns EMAIL off
in every ranch of that user, leaving their other channels (IN_APP stays, so at least one remains).
"""

import hashlib
import hmac
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import NotificationChannel
from smartbell.models import Membership, NotificationPreference
from smartbell.notifications import preferences

PATH = "/api/notifications/unsubscribe"
_PURPOSE = b"smartbell.email-unsubscribe.v1:"


def _signature(user_id: uuid.UUID, secret: str) -> str:
    message = _PURPOSE + user_id.hex.encode()
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def make_token(user_id: uuid.UUID, secret: str) -> str:
    return f"{user_id.hex}.{_signature(user_id, secret)}"


def read_token(token: str, secret: str) -> uuid.UUID | None:
    """The user a token was made for, or None if it is malformed or not ours."""
    user_hex, _, signature = token.partition(".")
    try:
        user_id = uuid.UUID(hex=user_hex)
    except ValueError:
        return None
    if not hmac.compare_digest(signature, _signature(user_id, secret)):
        return None
    return user_id


def link(base_url: str, user_id: uuid.UUID, secret: str) -> str:
    return f"{base_url}{PATH}?token={make_token(user_id, secret)}"


async def unsubscribe(session: AsyncSession, user_id: uuid.UUID) -> int:
    """Turn EMAIL off in all of the user's ranches. Returns how many changed. Caller commits."""
    ranch_ids = list(
        await session.scalars(select(Membership.ranch_id).where(Membership.user_id == user_id))
    )
    changed = 0
    for ranch_id in ranch_ids:
        row = await session.get(NotificationPreference, (user_id, ranch_id))
        channels = preferences.effective(row)
        if NotificationChannel.EMAIL not in channels:
            continue
        rest: list[NotificationChannel] = [
            c for c in channels if c is not NotificationChannel.EMAIL
        ]
        await preferences.put(session, user_id, ranch_id, rest or [NotificationChannel.IN_APP])
        changed += 1
    return changed
