"""The daily alert digest (docs/roadmap/email-digest.md; alerts-dashboard-reports.md 1.6).

After the daily job has refreshed every ranch, each person with EMAIL among their channels for at
least one of their ranches (`notifications.preferences`; on unless they turned it off) gets one
email listing, across those ranches,
the day's open automatic tasks: the alerts in their V4 costume (reconciliation-v4). Tasks due
today or earlier count, as on the home list. Nobody gets an empty email.

Sections, by task kind: sick or in withdrawal, in heat, pregnancy to confirm, about to calve, and
every other automatic task by its title.
"""

import datetime as dt
import logging
import uuid
from collections import defaultdict
from dataclasses import dataclass
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from smartbell.enums import AnimalStatus, NotificationChannel, TaskKind, TaskSource, TaskStatus
from smartbell.models import Animal, Membership, NotificationPreference, Ranch, Task, User
from smartbell.notifications import preferences
from smartbell.notifications.channels import Channel
from smartbell.notifications.channels.email import email_channel
from smartbell.notifications.service import deliver
from smartbell.notifications.templates import daily_digest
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
SETTINGS_PATH = "/config/mensajes"
# Rows per section; the rest are counted ("y 12 más en Smartbell"), so the email stays readable.
MAX_ROWS = 15


@dataclass(frozen=True)
class DigestConfig:
    """How the daily job sends digests: the email channel, and the web app links point to."""

    channel: Channel
    base_url: str


def digest_config(settings: Settings) -> DigestConfig | None:
    """None while EMAIL_PROVIDER is unset: the job then skips the digest and logs it."""
    channel = email_channel(settings)
    return None if channel is None else DigestConfig(channel, settings.app_base_url)


@dataclass(frozen=True)
class DigestRun:
    sent: int = 0
    empty: int = 0
    skipped: int = 0  # Already sent today.
    failed: int = 0


def ranch_link(base_url: str, ranch_id: uuid.UUID, path: str = "/") -> str:
    """A link into the web app that opens `ranch_id` (the app reads `?rancho=`)."""
    return f"{base_url}{path}?rancho={ranch_id}"


async def email_ranches(session: AsyncSession) -> dict[uuid.UUID, list[uuid.UUID]]:
    """Who gets the digest, and for which ranches: every membership whose channels (stored, or
    the default when there is no row) include EMAIL."""
    rows = await session.execute(
        select(Membership.user_id, Membership.ranch_id, NotificationPreference)
        .join(Ranch, Ranch.id == Membership.ranch_id)
        .outerjoin(
            NotificationPreference,
            (NotificationPreference.user_id == Membership.user_id)
            & (NotificationPreference.ranch_id == Membership.ranch_id),
        )
        .order_by(Ranch.name, Ranch.id)
    )
    wanted: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    for user_id, ranch_id, pref in rows:
        if NotificationChannel.EMAIL in preferences.effective(pref):
            wanted[user_id].append(ranch_id)
    return dict(wanted)


async def sections(
    session: AsyncSession, ranch_ids: list[uuid.UUID], today: dt.date, base_url: str
) -> list[dict[str, Any]]:
    """The digest's sections for these ranches, in template order, empty ones left out."""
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
    found: dict[str, list[dict[str, str]]] = defaultdict(list)
    seen: set[tuple[str, uuid.UUID]] = set()
    for task, animal, ranch_name in rows:
        key = SECTION_OF.get(task.kind, OTHER)
        if key != OTHER:
            if (key, animal.id) in seen:  # A cow sick twice is listed once.
                continue
            seen.add((key, animal.id))
        found[key].append(
            {
                "label": animal_label(animal) if key != OTHER else task.title,
                "ranch": ranch_name,
                "link": ranch_link(base_url, task.ranch_id, f"/vacas/{animal.id}"),
            }
        )
    return [
        {"key": key, "rows": found[key][:MAX_ROWS], "more": max(0, len(found[key]) - MAX_ROWS)}
        for key in daily_digest.SECTIONS
        if found[key]
    ]


async def send_one(
    session: AsyncSession,
    user_id: uuid.UUID,
    ranch_ids: list[uuid.UUID],
    today: dt.date,
    channel: Channel,
    base_url: str,
) -> str:
    """Send `user_id` their digest. Returns "sent", "empty", "skipped" or "failed"."""
    user = await session.get(User, user_id)
    if user is None:
        return "empty"
    found = await sections(session, ranch_ids, today, base_url)
    if not found:
        return "empty"
    variables = {
        "user_name": user.first_name,
        "date": today.isoformat(),
        "app_url": f"{base_url}/",
        "settings_url": f"{base_url}{SETTINGS_PATH}",
        "sections": found,
    }
    row = await deliver(
        session,
        user,
        channel,
        daily_digest.NAME,
        variables,
        deep_link=f"{base_url}/",
        dedupe_key=f"{daily_digest.NAME}:{today.isoformat()}",
    )
    if row is None:
        return "skipped"
    return "sent" if row.sent_at is not None else "failed"


async def send_all(
    sessionmaker: async_sessionmaker[AsyncSession],
    today: dt.date,
    channel: Channel,
    base_url: str,
) -> DigestRun:
    """Every opted-in person's digest for `today`, each in its own session."""
    async with sessionmaker() as session:
        wanted = await email_ranches(session)
    counts: dict[str, int] = defaultdict(int)
    for user_id, ranch_ids in wanted.items():
        async with sessionmaker() as session:
            try:
                outcome = await send_one(session, user_id, ranch_ids, today, channel, base_url)
            except Exception:
                await session.rollback()
                log.exception("daily digest failed for user %s", user_id)
                outcome = "failed"
        counts[outcome] += 1
    run = DigestRun(**counts)
    log.info("daily digest for %s: %s", today, run)
    return run
