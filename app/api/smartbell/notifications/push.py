"""The daily push notification (docs/roadmap/web-push-pwa.md), sent by the 06:00 job.

Beside the email digest and from the same list (`digest.pending`): each person with WEB_PUSH on
for at least one ranch, and a device subscribed, gets one push a day counting what is pending
across those ranches. Tapping it opens Tareas in the ranch with the most. Nobody gets an empty
one, and the day's dedupe key stops a second.
"""

import datetime as dt
import logging
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import Any

from sqlalchemy import exists
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from smartbell.enums import AnimalKind, NotificationChannel
from smartbell.models import PushSubscription, User
from smartbell.notifications.channels import Channel
from smartbell.notifications.channels.webpush import web_push_channel
from smartbell.notifications.digest import OTHER, Pending, pending, ranch_link, ranches_wanting
from smartbell.notifications.service import deliver
from smartbell.notifications.templates import daily_push
from smartbell.settings import Settings

log = logging.getLogger(__name__)

TASKS_PATH = "/tareas"
NOUNS: dict[AnimalKind, tuple[str, str]] = {
    AnimalKind.VACA: ("vaca", "vacas"),
    AnimalKind.VAQUILLA: ("vaquilla", "vaquillas"),
    AnimalKind.TORO: ("toro", "toros"),
    AnimalKind.BECERRO: ("becerro", "becerros"),
    AnimalKind.NOVILLO: ("novillo", "novillos"),
}
ANY_ANIMAL = ("animal", "animales")


@dataclass(frozen=True)
class PushConfig:
    channel: Channel
    base_url: str


def push_config(
    settings: Settings, sessionmaker: async_sessionmaker[AsyncSession]
) -> PushConfig | None:
    """None while the VAPID keys are unset or unusable: the job then sends no push."""
    channel = web_push_channel(settings, sessionmaker)
    return None if channel is None else PushConfig(channel, settings.app_base_url)


@dataclass(frozen=True)
class PushRun:
    sent: int = 0
    empty: int = 0
    skipped: int = 0  # Already sent today.
    failed: int = 0


def dedupe_key(today: dt.date) -> str:
    return f"{daily_push.NAME}:{today.isoformat()}"


def push_vars(items: list[Pending], today: dt.date) -> dict[str, Any]:
    """The template's variables for a day's list, which must not be empty."""
    keys = {item.key for item in items}
    kinds = {item.animal.kind for item in items}
    ranches = Counter(item.task.ranch_id for item in items)
    names = {item.task.ranch_id: item.ranch_name for item in items}
    return {
        "date": today.isoformat(),
        "count": len(items),
        "key": keys.pop() if len(keys) == 1 else OTHER,
        "noun": list(NOUNS[kinds.pop()] if len(kinds) == 1 else ANY_ANIMAL),
        # `items` come by ranch name, and most_common keeps that order between equals.
        "ranches": [{"name": names[id_], "count": n} for id_, n in ranches.most_common()],
    }


def tasks_link(base_url: str, items: list[Pending], today: dt.date) -> str:
    """Tareas in the ranch with the most pending. On its past-due list when that is all there is:
    the default list starts today and would say there is nothing to do."""
    [(ranch_id, _)] = Counter(item.task.ranch_id for item in items).most_common(1)
    link = ranch_link(base_url, ranch_id, TASKS_PATH)
    overdue = all(item.task.due_date < today for item in items if item.task.ranch_id == ranch_id)
    return f"{link}&vista=vencidas" if overdue else link


async def send_one(
    session: AsyncSession,
    user_id: uuid.UUID,
    ranch_ids: list[uuid.UUID],
    today: dt.date,
    config: PushConfig,
) -> str:
    """Send `user_id` their push. Returns "sent", "empty", "skipped" or "failed"."""
    user = await session.get(User, user_id)
    if user is None:
        return "empty"
    items = await pending(session, ranch_ids, today)
    if not items:
        return "empty"
    row = await deliver(
        session,
        user,
        config.channel,
        daily_push.NAME,
        push_vars(items, today),
        deep_link=tasks_link(config.base_url, items, today),
        dedupe_key=dedupe_key(today),
    )
    if row is None:
        return "skipped"
    return "failed" if row.sent_at is None else "sent"


async def send_all(
    sessionmaker: async_sessionmaker[AsyncSession], today: dt.date, config: PushConfig
) -> PushRun:
    """Every subscribed person's push for `today`, each in its own session."""
    async with sessionmaker() as session:
        wanted = await ranches_wanting(
            session,
            NotificationChannel.WEB_PUSH,
            exists().where(PushSubscription.user_id == User.id),
        )
    counts: dict[str, int] = defaultdict(int)
    for user_id, ranch_ids in wanted.items():
        async with sessionmaker() as session:
            try:
                outcome = await send_one(session, user_id, ranch_ids, today, config)
            except Exception:
                await session.rollback()
                log.exception("daily push failed for user %s", user_id)
                outcome = "failed"
        counts[outcome] += 1
    run = PushRun(**counts)
    log.info("daily push for %s: %s", today, run)
    return run
