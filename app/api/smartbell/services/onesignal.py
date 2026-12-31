"""Tells OneSignal what a farmer just did, so the founder's journeys there can message them
(docs/roadmap/connect-onesignal-to-the-new-app.md).

An event is written to `onesignal_outbox` in the same transaction as the thing it describes
(`Outbox`), sent right after the commit and still inside the request (`Outbox.send`), and resent
by a job every 5 minutes while it is pending (`jobs.onesignal`). Not a background task: the API
scales to zero, so work after the response may stall.

Who is told about what:
- ranch events go to the ranch's owner, whoever recorded them, and never from the demo ranch;
- only a confirmed email that EMAIL_ALLOWLIST admits, checked when queueing and when sending;
- OneSignal gets the Firebase uid, the email, the tags in `_person`, and each event's time and
  properties (the animal's kind, whether they came from the old app): no name, phone or ranch name.

Journeys start from the event names, so don't rename them. Nothing here logs an email, a uid or
a key, nor an error's text, which can quote them.
"""

import asyncio
import datetime as dt
import logging
import random
import uuid
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Any
from urllib.parse import quote

import httpx
from fastapi import Request
from sqlalchemy import ColumnElement, func, select, update
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from smartbell.db import make_sessionmaker
from smartbell.models import Animal, LegacyImportMap, OneSignalOutbox, Ranch, User
from smartbell.notifications.allowlist import EmailAllowlist
from smartbell.services import plans
from smartbell.settings import Settings

log = logging.getLogger(__name__)
# httpx logs every request's URL at INFO, and ours hold a uid.
logging.getLogger("httpx").setLevel(logging.WARNING)

REQUEST_BUDGET_SECONDS = 2.0  # The most a farmer's request waits, for all of its events.
JOB_TIMEOUT_SECONDS = 10.0  # Per event, in the job.
# OneSignal ignores a repeated idempotency key for 4 hours, so stop well before that.
GIVE_UP_AFTER = dt.timedelta(hours=3)
# The job leaves the newest alone: their own request may still be sending them.
SETTLE = dt.timedelta(minutes=1)
ONCE = "once"
# This many people in a row failing means OneSignal is down, not that one event is bad.
DOWN_AFTER = 3
# The refusals its docs list, which hold no personal data. Any other is logged as "other".
REFUSALS = frozenset(
    {"not found", "empty event name", "event name too long", "too many event names"}
)


class Milestone(StrEnum):
    ACCOUNT_CREATED = "account_created"
    FIRST_COW_REGISTERED = "first_cow_registered"
    MILK_LOGGED = "milk_logged"
    MEMBERSHIP_STARTED = "membership_started"
    MEMBERSHIP_ENDED = "membership_ended"
    INACTIVE_7_DAYS = "inactive_7_days"
    INACTIVE_30_DAYS = "inactive_30_days"


INACTIVE = {7: Milestone.INACTIVE_7_DAYS, 30: Milestone.INACTIVE_30_DAYS}


class NotDelivered(Exception):
    """OneSignal didn't take it. The text is safe to log."""


class Unavailable(NotDelivered):
    """OneSignal is down or slow."""


class Busy(NotDelivered):
    """OneSignal asks to slow down, so trying the next event is pointless."""


class KeyRefused(NotDelivered):
    """OneSignal refuses our key: nothing gets through until someone fixes it."""


@dataclass(frozen=True)
class Person:
    """What OneSignal is told about someone."""

    uid: str
    email: str
    tags: dict[str, str]


# --- The client ----------------------------------------------------------------------------------


@dataclass(frozen=True)
class OneSignal:
    app_id: str
    api_key: str
    api_url: str = "https://api.onesignal.com"
    allowlist: EmailAllowlist | None = None
    transport: httpx.AsyncBaseTransport | None = None

    def may_reach(self, user: User) -> bool:
        return (
            user.firebase_uid is not None
            and user.email_verified_at is not None
            and (self.allowlist is None or self.allowlist.allows(user.email))
        )

    async def _call(
        self,
        step: str,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        *,
        missing_ok: bool = False,
    ) -> httpx.Response | None:
        """The answer, or None for a 404 when `missing_ok`. `step` names the call in the log."""
        url = f"{self.api_url.rstrip('/')}/apps/{quote(self.app_id, safe='')}/{path}"
        headers = {"Authorization": f"Key {self.api_key}"}
        try:
            # No timeout of its own: every caller sets one for all of its calls.
            async with httpx.AsyncClient(transport=self.transport, timeout=None) as client:  # noqa: S113
                response = await client.request(method, url, json=body, headers=headers)
        except (httpx.HTTPError, httpx.InvalidURL) as error:
            raise Unavailable(f"{step}: {type(error).__name__}") from None
        code = response.status_code
        if missing_ok and code == 404:
            return None
        if response.is_success:
            return response
        refused = f"{step}: OneSignal returned {code}"
        if code in (401, 403):
            raise KeyRefused(f"{refused}, check ONESIGNAL_API_KEY")
        if code == 429:
            raise Busy(refused)
        raise Unavailable(refused) if code >= 500 else NotDelivered(refused)

    @staticmethod
    def _user_path(uid: str) -> str:
        return f"users/by/external_id/{quote(uid, safe='')}"

    async def _has_email(self, uid: str) -> bool:
        response = await self._call("look up user", "GET", self._user_path(uid), missing_ok=True)
        if response is None:
            return False
        try:
            subscriptions = response.json().get("subscriptions") or []
            return any(str(s.get("type")).lower() == "email" for s in subscriptions)
        except (ValueError, AttributeError, TypeError):
            raise NotDelivered("look up user: unreadable answer") from None

    async def put_user(self, person: Person) -> None:
        """Creates the user or updates their tags. An event for an unknown user is refused.

        A subscription is sent as enabled, so sending an email OneSignal already has could
        re-subscribe someone who unsubscribed. Old-app users are already there with theirs, hence
        the look first, every time: our own record can't say what this OneSignal app holds."""
        body: dict[str, Any] = {
            "identity": {"external_id": person.uid},
            "properties": {"tags": person.tags},
        }
        if not await self._has_email(person.uid):
            body["subscriptions"] = [{"type": "Email", "token": person.email}]
        await self._call("save user", "POST", "users", body)

    async def send_event(
        self, uid: str, name: str, properties: dict[str, Any], key: uuid.UUID, at: dt.datetime
    ) -> None:
        event = {
            "name": name,
            "external_id": uid,
            "properties": properties,
            "idempotency_key": str(key),
            "timestamp": at.isoformat(),
        }
        response = await self._call("send event", "POST", "custom_events", {"events": [event]})
        # A refused event comes inside a 202. No body means it was accepted.
        if response is None or not response.content.strip():
            return
        try:
            errors = response.json().get("errors") or []
            codes = [error["error"]["code"] for error in errors]
        except (ValueError, AttributeError, TypeError, KeyError):
            raise NotDelivered("send event: unreadable answer") from None
        if codes:
            reason = codes[0] if codes[0] in REFUSALS else "other"
            raise NotDelivered(f"send event: {name} refused ({reason})")

    async def delete_user(self, uid: str) -> None:
        """Forgets a person, for `delete-my-account`. Fine if OneSignal never knew them."""
        try:
            async with asyncio.timeout(JOB_TIMEOUT_SECONDS):
                await self._call("delete user", "DELETE", self._user_path(uid), missing_ok=True)
        except TimeoutError:
            raise Unavailable("timed out") from None


def onesignal_client(settings: Settings) -> OneSignal | None:
    """None while the ONESIGNAL_* settings are unset: nothing is queued or sent."""
    if not settings.onesignal_app_id:
        return None
    entries = settings.email_allowlist
    return OneSignal(
        settings.onesignal_app_id,
        settings.onesignal_api_key,
        settings.onesignal_api_url,
        None if entries is None else EmailAllowlist.parse(entries),
    )


# --- Queueing ------------------------------------------------------------------------------------


async def _queue(
    session: AsyncSession,
    onesignal: OneSignal,
    user: User,
    event: Milestone,
    dedupe_key: str,
    properties: dict[str, Any] | None = None,
) -> uuid.UUID | None:
    """Writes the event in the caller's transaction. None if it must not be sent, or was queued
    before: a repeat is ignored by the database, so it can't fail the caller either."""
    if not onesignal.may_reach(user):
        return None
    values = {
        "id": uuid.uuid4(),
        "user_id": user.id,
        "event": event.value,
        "dedupe_key": dedupe_key,
        "properties": properties or {},
        "created_at": dt.datetime.now(dt.UTC),
    }
    await session.flush()  # The user may be new in this transaction.
    on_postgres = session.get_bind().dialect.name == "postgresql"
    insert = postgresql.insert if on_postgres else sqlite.insert
    queued: uuid.UUID | None = await session.scalar(
        insert(OneSignalOutbox)
        .values(**values)
        .on_conflict_do_nothing(index_elements=["user_id", "event", "dedupe_key"])
        .returning(OneSignalOutbox.id)
    )
    return queued


async def _owner(session: AsyncSession, ranch_id: uuid.UUID) -> User | None:
    """Who a ranch's events are about. None for the demo ranch."""
    owner: User | None = await session.scalar(
        select(User)
        .join(Ranch, Ranch.owner_user_id == User.id)
        .where(Ranch.id == ranch_id, Ranch.is_demo.is_(False))
    )
    return owner


def _animals_of(user_id: uuid.UUID) -> ColumnElement[bool]:
    real = select(Ranch.id).where(Ranch.owner_user_id == user_id, Ranch.is_demo.is_(False))
    return Animal.ranch_id.in_(real)


class Outbox:
    """One request's events: queue them in its transaction, then `send` once it is committed.
    With OneSignal off (None), both do nothing."""

    def __init__(self, onesignal: OneSignal | None) -> None:
        self.onesignal = onesignal
        self.queued: list[uuid.UUID] = []

    async def _add(self, session: AsyncSession, user: User, *event: Any) -> None:
        assert self.onesignal is not None  # noqa: S101 - every caller checks it.
        if (row_id := await _queue(session, self.onesignal, user, *event)) is not None:
            self.queued.append(row_id)

    async def account_created(self, session: AsyncSession, user: User) -> None:
        """Their first session with a confirmed email."""
        if self.onesignal is None:
            return
        imported = await session.scalar(
            select(LegacyImportMap.doc_id)
            .where(LegacyImportMap.collection == "Users", LegacyImportMap.target_id == user.id)
            .limit(1)
        )
        properties = {"from_old_app": imported is not None}
        await self._add(session, user, Milestone.ACCOUNT_CREATED, ONCE, properties)

    async def animals_registered(
        self, session: AsyncSession, ranch_id: uuid.UUID, kind: str, created: Sequence[uuid.UUID]
    ) -> None:
        """The first ones in any of the owner's real ranches, `created` being the new ones."""
        if self.onesignal is None or (owner := await _owner(session, ranch_id)) is None:
            return
        earlier = await session.scalar(
            select(Animal.id).where(_animals_of(owner.id), Animal.id.not_in(created)).limit(1)
        )
        if earlier is None:
            await self._add(session, owner, Milestone.FIRST_COW_REGISTERED, ONCE, {"kind": kind})

    async def milk_logged(self, session: AsyncSession, ranch_id: uuid.UUID, today: dt.date) -> None:
        if self.onesignal is None or (owner := await _owner(session, ranch_id)) is None:
            return
        await self._add(session, owner, Milestone.MILK_LOGGED, today.isoformat())

    async def membership_changed(
        self, session: AsyncSession, user: User, pro: bool, today: dt.date
    ) -> None:
        if self.onesignal is None:
            return
        event = Milestone.MEMBERSHIP_STARTED if pro else Milestone.MEMBERSHIP_ENDED
        await self._add(session, user, event, today.isoformat())

    async def send(self, session: AsyncSession) -> None:
        """After the commit. Never raises and takes about 2 seconds at most: what isn't delivered
        stays pending for the job. Uses sessions of its own, so a failure leaves the request's
        rows readable."""
        queued, self.queued = self.queued, []
        if self.onesignal is None or not queued:
            return
        try:
            assert isinstance(session.bind, AsyncEngine)  # noqa: S101 - as `db.get_session` makes it.
            sessions = make_sessionmaker(session.bind)
            deadline = asyncio.get_running_loop().time() + REQUEST_BUDGET_SECONDS
            for row_id in queued:
                await deliver(sessions, self.onesignal, row_id, deadline)
        except NotDelivered as error:
            log.warning("onesignal: %s; the job will try again", error)
        except Exception as error:
            log.error("onesignal: sending failed (%s)", type(error).__name__)


def get_outbox(request: Request) -> Outbox:
    """FastAPI dependency: this request's outbox."""
    return Outbox(request.app.state.onesignal)


async def queue_inactive(session: AsyncSession, onesignal: OneSignal, now: dt.datetime) -> int:
    """Queues `inactive_*` for whoever's absence reached that many days in the 24 hours before
    `now`. Only that day's: switching OneSignal on mustn't message everyone who left long ago.
    `last_active_at` is only set by the new app, so nobody else is counted. The caller commits."""
    queued = 0
    for days, event in INACTIVE.items():
        until = now.astimezone(dt.UTC) - dt.timedelta(days=days)
        people = await session.scalars(
            select(User).where(
                User.last_active_at > until - dt.timedelta(days=1), User.last_active_at <= until
            )
        )
        for user in people.all():
            assert user.last_active_at is not None  # noqa: S101 - filtered above.
            absence = user.last_active_at.date().isoformat()
            queued += await _queue(session, onesignal, user, event, absence) is not None
    return queued


# --- Sending -------------------------------------------------------------------------------------


async def _person(session: AsyncSession, user: User) -> Person:
    """The user as they are now, so a late event still carries today's tags."""
    assert user.firebase_uid is not None  # noqa: S101 - `may_reach` checked it.
    animals = await session.scalar(
        select(func.count()).select_from(Animal).where(_animals_of(user.id))
    )
    has_plan = await plans.owns_pro_ranch(session, user)
    tags = {
        "uses_new_app": "true",
        "has_plan": "true" if has_plan else "false",
        "cows_registered": str(animals or 0),
    }
    return Person(user.firebase_uid, user.email, tags)


def _aware(value: dt.datetime) -> dt.datetime:
    return value if value.tzinfo else value.replace(tzinfo=dt.UTC)  # SQLite's are naive.


async def deliver(
    sessions: async_sessionmaker[AsyncSession],
    onesignal: OneSignal,
    row_id: uuid.UUID,
    deadline: float,
) -> bool:
    """Sends one pending event before `deadline` (the event loop's clock) and marks it sent. Raises
    NotDelivered. False: there was nothing to send, or the person may no longer be reached, which
    closes the event. No database connection is held meanwhile."""
    async with sessions() as session:
        row = await session.get(OneSignalOutbox, row_id)
        if row is None or row.sent_at is not None or row.gave_up_at is not None:
            return False
        user = await session.get(User, row.user_id)
        if user is None or not onesignal.may_reach(user):
            row.gave_up_at = dt.datetime.now(dt.UTC)
            await session.commit()
            log.info("onesignal: event %s dropped: the person may not be reached", row_id)
            return False
        person = await _person(session, user)
    try:
        async with asyncio.timeout_at(deadline):
            await onesignal.put_user(person)
            await onesignal.send_event(
                person.uid, row.event, row.properties, row.id, _aware(row.created_at)
            )
    except TimeoutError:
        raise Unavailable("timed out") from None
    async with sessions() as session:
        await session.execute(
            update(OneSignalOutbox)
            .where(OneSignalOutbox.id == row_id)
            .values(sent_at=dt.datetime.now(dt.UTC))
        )
        await session.commit()
    return True


@dataclass(frozen=True)
class ResendRun:
    sent: int = 0
    failed: int = 0
    gave_up: int = 0
    stuck: bool = False  # Refused key or out of time: someone should look.


async def resend_pending(
    sessions: async_sessionmaker[AsyncSession],
    onesignal: OneSignal,
    now: dt.datetime | None = None,
) -> ResendRun:
    """Gives up on what is older than 3 hours, then sends the rest: each person's in order, up to
    the first that fails, and the people in random order, so nobody's bad event can hold up the
    others run after run. Stops when OneSignal is down: the next run is 5 minutes away."""
    now = now or dt.datetime.now(dt.UTC)
    pending = OneSignalOutbox.sent_at.is_(None) & OneSignalOutbox.gave_up_at.is_(None)
    async with sessions() as session:
        dropped = await session.scalars(
            update(OneSignalOutbox)
            .where(pending, OneSignalOutbox.created_at <= now - GIVE_UP_AFTER)
            .values(gave_up_at=now)
            .returning(OneSignalOutbox.event)
            .execution_options(synchronize_session=False)
        )
        given_up = Counter(dropped.all())
        await session.commit()
        if given_up:
            log.error("onesignal: gave up on %s after 3 hours", dict(given_up))
        rows = await session.execute(
            select(OneSignalOutbox.user_id, OneSignalOutbox.id)
            .where(pending, OneSignalOutbox.created_at <= now - SETTLE)
            .order_by(OneSignalOutbox.created_at, OneSignalOutbox.id)
        )
        by_person: dict[uuid.UUID, list[uuid.UUID]] = {}
        for user_id, row_id in rows:
            by_person.setdefault(user_id, []).append(row_id)
    people = list(by_person.values())
    random.shuffle(people)
    sent = failed = in_a_row = 0
    stuck = False
    for ids in people:
        try:
            for row_id in ids:
                deadline = asyncio.get_running_loop().time() + JOB_TIMEOUT_SECONDS
                sent += await deliver(sessions, onesignal, row_id, deadline)
            in_a_row = 0
            continue
        except KeyRefused as error:
            log.error("onesignal: %s", error)
            stuck = True
        except NotDelivered as error:
            log.warning("onesignal: event %s not delivered: %s", row_id, error)
            in_a_row = in_a_row + 1 if isinstance(error, Unavailable) else 0
            if isinstance(error, Busy):
                in_a_row = DOWN_AFTER
        except Exception as error:  # Its text could hold a uid or an email.
            log.error("onesignal: event %s failed (%s)", row_id, type(error).__name__)
        failed += 1
        if stuck or in_a_row >= DOWN_AFTER:
            log.warning("onesignal: stopping until the next run")
            break
    return ResendRun(sent, failed, given_up.total(), stuck)
