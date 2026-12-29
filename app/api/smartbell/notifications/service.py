"""Send one message to one user on one channel, logged as a `Notification` row.

The row is written PENDING and committed before anything is sent, then marked SENT or FAILED,
so the log shows every attempt. A message with a `dedupe_key` is sent at most once per user and
channel: the unique key is claimed first, and only a FAILED attempt can be claimed again. A row
left PENDING (the process died mid-send) is not retried, since the email may have gone out.

An email to an address EMAIL_ALLOWLIST does not admit (`notifications.allowlist`) is skipped
before anything is written: no row, no send.

`deliver` commits: give it a session of its own.
"""

import datetime as dt
import logging
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import NotificationChannel, NotificationStatus
from smartbell.models import Notification, User
from smartbell.notifications.allowlist import Allowlisted
from smartbell.notifications.channels import Channel, Message
from smartbell.notifications.templates import render

log = logging.getLogger(__name__)


async def _claim(
    session: AsyncSession,
    user: User,
    kind: NotificationChannel,
    template: str,
    variables: dict[str, Any],
    deep_link: str | None,
    dedupe_key: str | None,
) -> Notification | None:
    """The PENDING row this attempt owns, committed; None if the key is already taken."""
    existing = None
    if dedupe_key is not None:
        existing = await session.scalar(
            select(Notification).where(
                Notification.user_id == user.id,
                Notification.channel == kind,
                Notification.dedupe_key == dedupe_key,
            )
        )
    if existing is None:
        row = Notification(
            user_id=user.id,
            channel=kind,
            template=template,
            vars=variables,
            deep_link=deep_link,
            status=NotificationStatus.PENDING,
            dedupe_key=dedupe_key,
        )
        session.add(row)
        try:
            await session.commit()
        except IntegrityError:  # Another run claimed it between the read and the insert.
            await session.rollback()
            return None
        return row
    if existing.status is not NotificationStatus.FAILED:
        return None
    retried = await session.execute(
        update(Notification)
        .where(Notification.id == existing.id, Notification.status == NotificationStatus.FAILED)
        .values(
            status=NotificationStatus.PENDING,
            template=template,
            vars=variables,
            deep_link=deep_link,
        )
        .execution_options(synchronize_session=False)
    )
    await session.commit()
    if getattr(retried, "rowcount", 0) != 1:
        return None
    await session.refresh(existing)
    return existing


async def deliver(
    session: AsyncSession,
    user: User,
    channel: Channel,
    template: str,
    variables: dict[str, Any],
    *,
    deep_link: str | None = None,
    dedupe_key: str | None = None,
    headers: dict[str, str] | None = None,
) -> Notification | None:
    """Render `template` for `user`, send it on `channel` and log it. None if already sent, or
    if the address is not on EMAIL_ALLOWLIST."""
    rendered = render(template, variables)
    to = user.email if channel.kind is NotificationChannel.EMAIL else str(user.id)
    if isinstance(channel, Allowlisted) and not channel.allows(to):
        log.info(
            "%s %s to user %s skipped: not on EMAIL_ALLOWLIST", channel.kind, template, user.id
        )
        return None
    row = await _claim(session, user, channel.kind, template, variables, deep_link, dedupe_key)
    if row is None:
        return None
    try:
        message = Message(
            to,
            rendered.subject,
            rendered.html,
            rendered.text,
            headers=headers or {},
            idempotency_key=f"notification-{row.id}",
            link=deep_link,
        )
        await channel.send(message)
    except Exception:
        log.exception("%s %s to user %s failed", channel.kind, template, user.id)
        row.status = NotificationStatus.FAILED
    else:
        row.status = NotificationStatus.SENT
        row.sent_at = dt.datetime.now(dt.UTC)
    await session.commit()
    return row
