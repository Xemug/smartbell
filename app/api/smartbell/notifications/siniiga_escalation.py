"""Emails Smartbell staff about escalated SINIIGA transfer requests (docs/domain-model.md §7.7).

The daily job escalates them (`services.siniiga_transfers.run_daily`); the digest job, which has
the email channel, calls this. `support_notified_at` is set once a staff member's email is sent,
so with email off, or after a failure, the request is tried again the next day.
"""

import datetime as dt
import logging
import uuid
from collections.abc import Sequence
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from smartbell.enums import NotificationStatus, SiniigaTransferStatus
from smartbell.models import Ranch, SiniigaTransferRequest, User
from smartbell.notifications.digest import DigestConfig
from smartbell.notifications.quota import Quota
from smartbell.notifications.service import deliver
from smartbell.notifications.templates import siniiga_escalated

log = logging.getLogger(__name__)


async def notify_support(
    sessionmaker: async_sessionmaker[AsyncSession],
    email: DigestConfig | None,
    support_emails: Sequence[str],
) -> int:
    """Returns how many requests support was told about. Never raises: the digest follows it."""
    told = 0
    try:
        async with sessionmaker() as session:
            waiting = list(
                await session.scalars(
                    select(SiniigaTransferRequest.id).where(
                        SiniigaTransferRequest.status == SiniigaTransferStatus.ESCALATED,
                        SiniigaTransferRequest.support_notified_at.is_(None),
                    )
                )
            )
            if not waiting:
                return 0
            staff = list(
                await session.scalars(
                    select(User.id).where(
                        func.lower(User.email).in_(support_emails),
                        User.email_verified_at.is_not(None),
                    )
                )
            )
        if email is None or not staff:
            log.error(
                "%d escalated SINIIGA transfers and no one to tell: %s",
                len(waiting),
                "email is off" if email is None else "no ADMIN_EMAILS address has an account",
            )
            return 0
        for request_id in waiting:
            async with sessionmaker() as session:
                told += await _tell(session, request_id, staff, email)
    except Exception:
        log.exception("telling support about escalated SINIIGA transfers failed")
    return told


async def _tell(
    session: AsyncSession, request_id: uuid.UUID, staff: list[uuid.UUID], email: DigestConfig
) -> bool:
    request = await session.get_one(SiniigaTransferRequest, request_id)
    variables = {
        "siniiga": request.siniiga,
        "sale_date": request.sale_date.isoformat(),
        "asked_on": request.created_at.date().isoformat(),
        "note": request.note,
        "buyer": await _party(session, request.ranch_id),
        "seller": await _party(session, request.holder_ranch_id),
    }
    quota = await Quota.load(session, email.limits)
    sent = False
    for user_id in staff:
        if not quota.allows():
            log.error("escalated SINIIGA transfer %s not emailed: %s", request_id, quota.line())
            break
        row = await deliver(
            session,
            await session.get_one(User, user_id),
            email.channel,
            siniiga_escalated.NAME,
            variables,
            dedupe_key=f"{siniiga_escalated.NAME}:{request_id}",
        )
        if row is not None and row.status is NotificationStatus.SENT:
            quota.record()
            sent = True
    if sent:
        request.support_notified_at = dt.datetime.now(dt.UTC)
        await session.commit()
    return sent


async def _party(session: AsyncSession, ranch_id: uuid.UUID | None) -> dict[str, Any]:
    ranch = await session.get(Ranch, ranch_id) if ranch_id is not None else None
    owner = await session.get(User, ranch.owner_user_id) if ranch is not None else None
    return {
        "ranch": ranch.name if ranch else None,
        "owner": owner.first_name if owner else None,
        "email": owner.email if owner else None,
        "phone": owner.phone if owner else None,
    }
