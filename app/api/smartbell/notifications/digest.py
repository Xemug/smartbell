"""The daily alert digest (docs/roadmap/email-digest.md; alerts-dashboard-reports.md 1.6).

At 06:00 ranch time (`jobs.digest`, an hour after the daily job has refreshed every ranch), each
person with EMAIL among their channels for at least one of their ranches (`notifications.
preferences`: on unless they turned it off) gets one email listing, across those ranches, the
day's open automatic tasks: the alerts in their V4 costume (reconciliation-v4). Tasks due today or
earlier count, as on the home list, plus every milk withdrawal still running. Nobody gets an empty
email, and the send-volume guard (`notifications.quota`) stops the run at the provider's limit.

Sections, by task kind: sick or in withdrawal, in heat, pregnancy to confirm, about to calve, and
every other automatic task by its title.
"""

import datetime as dt
import hashlib
import logging
import uuid
from collections import defaultdict
from dataclasses import dataclass
from typing import Any

from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from smartbell.enums import (
    AnimalStatus,
    NotificationChannel,
    NotificationStatus,
    TaskKind,
    TaskSource,
    TaskStatus,
)
from smartbell.models import (
    Animal,
    Membership,
    Notification,
    NotificationPreference,
    Ranch,
    Task,
    User,
)
from smartbell.notifications import preferences, unsubscribe
from smartbell.notifications.channels import Channel
from smartbell.notifications.channels.email import email_channel
from smartbell.notifications.quota import DEFAULT_LIMITS, Limits, Quota
from smartbell.notifications.service import deliver
from smartbell.notifications.templates import daily_digest
from smartbell.security.permissions import Permission, effective
from smartbell.services import terms
from smartbell.services.alert_sync import animal_label
from smartbell.settings import Settings

log = logging.getLogger(__name__)

SECTION_OF: dict[TaskKind, str] = {
    TaskKind.HEALTH_FOLLOWUP: "ENFERMOS",
    TaskKind.MILK_WITHDRAWAL: "ENFERMOS",
    TaskKind.HEAT_OBSERVE: "EN_CELO",
    TaskKind.PREG_CONFIRM: "CONFIRMAR_PRENEZ",
    TaskKind.CLOSE_UP: "POR_PARIR",
    TaskKind.CALVING_OBSERVE: "POR_PARIR",
}
OTHER = "OTRAS"
# Rows per section; the rest are counted ("y 12 más en Smartbell"), so the email stays readable.
MAX_ROWS = 15


@dataclass(frozen=True)
class DigestConfig:
    """How the daily job sends digests: the email channel, and the web app links point to."""

    channel: Channel
    base_url: str
    secret: str  # Signs each email's unsubscribe link (SECRET_KEY).
    limits: Limits = DEFAULT_LIMITS


def digest_config(settings: Settings) -> DigestConfig | None:
    """None while EMAIL_PROVIDER is unset: the job then skips the digest and logs it."""
    channel = email_channel(settings)
    if channel is None:
        return None
    limits = Limits(settings.email_daily_limit, settings.email_monthly_limit)
    return DigestConfig(channel, settings.app_base_url, settings.secret_key, limits)


@dataclass(frozen=True)
class DigestRun:
    sent: int = 0
    empty: int = 0
    skipped: int = 0  # Already sent today, or the address is not on EMAIL_ALLOWLIST.
    failed: int = 0
    capped: int = 0  # Not sent: the day's or month's email limit was reached.


def ranch_link(base_url: str, ranch_id: uuid.UUID, path: str = "/") -> str:
    """A link into the web app that opens `ranch_id` (the app reads `?rancho=`)."""
    return f"{base_url}{path}?rancho={ranch_id}"


async def ranches_wanting(
    session: AsyncSession, channel: NotificationChannel, *people: ColumnElement[bool]
) -> dict[uuid.UUID, list[uuid.UUID]]:
    """Who gets the day's tasks on `channel`, and for which ranches: every membership whose
    channels (stored, or the default when there is no row) include it, of a person who meets
    `people` and may see the ranch's animals (the message is about them, as the task list is).
    Never a demo ranch: nobody needs to hear about its made-up cows. Nor to whoever still has to
    accept the terms: the ranch is closed to them."""
    rows = await session.execute(
        select(Membership, NotificationPreference)
        .join(User, User.id == Membership.user_id)
        .join(Ranch, Ranch.id == Membership.ranch_id)
        .outerjoin(
            NotificationPreference,
            (NotificationPreference.user_id == Membership.user_id)
            & (NotificationPreference.ranch_id == Membership.ranch_id),
        )
        .where(Ranch.is_demo.is_(False), terms.not_required(), *people)
        .order_by(Ranch.name, Ranch.id)
    )
    wanted: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    for membership, pref in rows:
        if Permission.ANIMALS_VIEW not in effective(membership.role, membership.permissions):
            continue
        if channel in preferences.effective(pref):
            wanted[membership.user_id].append(membership.ranch_id)
    return dict(wanted)


@dataclass(frozen=True)
class Pending:
    """One line of the day's list: an animal in a section, or a task under OTRAS."""

    key: str
    task: Task
    animal: Animal
    ranch_name: str


async def pending(
    session: AsyncSession, ranch_ids: list[uuid.UUID], today: dt.date
) -> list[Pending]:
    """The day's open automatic tasks in these ranches, for the email and the push alike."""
    rows = await session.execute(
        select(Task, Animal, Ranch.name)
        .join(Animal, Animal.id == Task.animal_id)
        .join(Ranch, Ranch.id == Task.ranch_id)
        .where(
            Task.ranch_id.in_(ranch_ids),
            Task.source == TaskSource.AUTOMATIC,
            Task.status == TaskStatus.OPEN,
            # A withdrawal's task is due the day it ends; the animal is out of production
            # until then, so it is listed every day of it.
            or_(Task.due_date <= today, Task.kind == TaskKind.MILK_WITHDRAWAL),
            Animal.status == AnimalStatus.ACTIVE,
        )
        .order_by(Ranch.name, Ranch.id, Animal.control_id, Task.due_date, Task.id)
    )
    found: list[Pending] = []
    seen: set[tuple[str, uuid.UUID]] = set()
    for task, animal, ranch_name in rows:
        key = SECTION_OF.get(task.kind, OTHER)
        if key != OTHER:
            if (key, animal.id) in seen:  # A cow sick twice is listed once.
                continue
            seen.add((key, animal.id))
        found.append(Pending(key, task, animal, ranch_name))
    return found


async def sections(
    session: AsyncSession, ranch_ids: list[uuid.UUID], today: dt.date, base_url: str
) -> list[dict[str, Any]]:
    """The digest's sections for these ranches, in template order, empty ones left out."""
    found: dict[str, list[dict[str, str]]] = defaultdict(list)
    for item in await pending(session, ranch_ids, today):
        found[item.key].append(
            {
                "label": animal_label(item.animal) if item.key != OTHER else item.task.title,
                "ranch": item.ranch_name,
                "link": ranch_link(base_url, item.task.ranch_id, f"/vacas/{item.animal.id}"),
            }
        )
    return [
        {"key": key, "rows": found[key][:MAX_ROWS], "more": max(0, len(found[key]) - MAX_ROWS)}
        for key in daily_digest.SECTIONS
        if found[key]
    ]


async def digest_vars(
    session: AsyncSession,
    user: User,
    ranch_ids: list[uuid.UUID],
    today: dt.date,
    config: DigestConfig,
) -> dict[str, Any] | None:
    """The digest's template variables for `user`, or None when nothing is pending."""
    found = await sections(session, ranch_ids, today, config.base_url)
    if not found:
        return None
    return {
        "user_name": user.first_name,
        "date": today.isoformat(),
        "app_url": f"{config.base_url}/",
        "unsubscribe_url": unsubscribe.link(config.base_url, user.id, config.secret),
        "sections": found,
    }


def _turn(today: dt.date, user_id: uuid.UUID) -> str:
    """A different order every day, so a send cap never leaves out the same people each day."""
    return hashlib.sha256(f"{today.isoformat()}:{user_id}".encode()).hexdigest()


def dedupe_key(today: dt.date) -> str:
    return f"{daily_digest.NAME}:{today.isoformat()}"


async def already_sent(session: AsyncSession, user_id: uuid.UUID, today: dt.date) -> bool:
    status = await session.scalar(
        select(Notification.status).where(
            Notification.user_id == user_id,
            Notification.channel == NotificationChannel.EMAIL,
            Notification.dedupe_key == dedupe_key(today),
        )
    )
    return status is not None and status is not NotificationStatus.FAILED


async def send_one(
    session: AsyncSession,
    user_id: uuid.UUID,
    ranch_ids: list[uuid.UUID],
    today: dt.date,
    config: DigestConfig,
    quota: Quota,
) -> str:
    """Send `user_id` their digest. Returns "sent", "empty", "skipped", "capped" or "failed"."""
    user = await session.get(User, user_id)
    if user is None:
        return "empty"
    variables = await digest_vars(session, user, ranch_ids, today, config)
    if variables is None:
        return "empty"
    if await already_sent(session, user_id, today):
        return "skipped"
    if not quota.allows():
        return "capped"
    row = await deliver(
        session,
        user,
        config.channel,
        daily_digest.NAME,
        variables,
        deep_link=f"{config.base_url}/",
        dedupe_key=dedupe_key(today),
        headers={
            # RFC 8058: mail clients show their own unsubscribe button, which POSTs to it.
            "List-Unsubscribe": f"<{variables['unsubscribe_url']}>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
    )
    if row is None:
        return "skipped"
    if row.sent_at is None:
        return "failed"
    quota.record()
    return "sent"


async def send_all(
    sessionmaker: async_sessionmaker[AsyncSession],
    today: dt.date,
    config: DigestConfig,
) -> DigestRun:
    """Every opted-in person's digest for `today`, each in its own session, within the quota."""
    async with sessionmaker() as session:
        wanted = await ranches_wanting(
            session, NotificationChannel.EMAIL, User.email_verified_at.is_not(None)
        )
        # The provider counts by its own clock, as our rows are stamped: the real UTC day.
        quota = await Quota.load(session, config.limits)
    quota.report()
    counts: dict[str, int] = defaultdict(int)
    for user_id, ranch_ids in sorted(wanted.items(), key=lambda item: _turn(today, item[0])):
        async with sessionmaker() as session:
            try:
                outcome = await send_one(session, user_id, ranch_ids, today, config, quota)
            except Exception:
                await session.rollback()
                log.exception("daily digest failed for user %s", user_id)
                outcome = "failed"
        counts[outcome] += 1
    run = DigestRun(**counts)
    if run.capped:
        log.error(
            "daily digest for %s: email cap reached (%s), %d digests not sent today",
            today,
            quota.line(),
            run.capped,
        )
    log.info("daily digest for %s: %s; %s", today, run, quota.line())
    return run
