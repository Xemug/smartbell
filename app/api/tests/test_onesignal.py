"""Events to OneSignal (connect-onesignal-to-the-new-app). Nothing here calls OneSignal: `Fake`
answers as its docs say it does, including the refusal that comes inside a 202."""

import asyncio
import datetime as dt
import json
import logging
import uuid
from typing import Any
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from smartbell.db import make_sessionmaker
from smartbell.enums import Role
from smartbell.jobs import daily
from smartbell.jobs import onesignal as job
from smartbell.main import create_app
from smartbell.models import LegacyImportMap, OneSignalOutbox, Ranch, User
from smartbell.notifications.allowlist import EmailAllowlist
from smartbell.routes.animals import get_today
from smartbell.routes.webhooks import get_subscriber_fetcher
from smartbell.services import onesignal as service
from smartbell.services import revenuecat
from smartbell.services.animals import RANCH_TIMEZONE
from smartbell.services.onesignal import (
    NotDelivered,
    OneSignal,
    Outbox,
    ResendRun,
    onesignal_client,
    queue_inactive,
    resend_pending,
)
from smartbell.settings import Settings
from tests.conftest import Account, add_member, sign_up

APP = "app-1"
KEY = "os-secret-key"
TODAY = dt.date(2026, 12, 31)
PRO = {"entitlements": {"Pro": {"expires_date": "2099-01-01T00:00:00Z"}}}
FREE: dict[str, Any] = {"entitlements": {}}


class Fake:
    """OneSignal's users and custom events, in memory."""

    def __init__(self) -> None:
        self.users: dict[str, dict[str, Any]] = {}
        self.events: list[dict[str, Any]] = []
        self.requests: list[httpx.Request] = []
        self.status: int | None = None  # Answer everything with this.
        self.broken_for: str | None = None  # A uid that always gets a 500.
        self.refuse_events = False
        self.refusal = "not found"
        self.hang = False

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        assert request.headers["authorization"] == f"Key {KEY}"
        if self.hang:
            await asyncio.sleep(60)
        if self.status is not None:
            return httpx.Response(self.status, text="owner@example.com")
        if self.broken_for is not None and self.broken_for in str(request.url):
            return httpx.Response(500)
        path = request.url.path.removeprefix(f"/apps/{APP}/")
        if path.startswith("users/by/external_id/"):
            uid = path.rsplit("/", 1)[1]
            if uid not in self.users:
                return httpx.Response(404, json={"errors": []})
            if request.method == "DELETE":
                del self.users[uid]
                return httpx.Response(202, json={})
            return httpx.Response(200, json={"subscriptions": self.users[uid]["subscriptions"]})
        body = json.loads(request.content)
        if path == "users":
            uid = body["identity"]["external_id"]
            user = self.users.setdefault(uid, {"tags": {}, "subscriptions": []})
            user["tags"] |= body["properties"]["tags"]
            for new in body.get("subscriptions", []):
                user["subscriptions"] = [{"enabled": True, **new}]  # Re-subscribes, as they warn.
            return httpx.Response(202, json={})
        assert path == "custom_events"
        [event] = body["events"]
        if self.refuse_events or event["external_id"] not in self.users:
            error = {"event_user_id": event["external_id"], "error": {"code": self.refusal}}
            return httpx.Response(202, json={"errors": [error]})
        if event["idempotency_key"] not in {e["idempotency_key"] for e in self.events}:
            self.events.append(event)
        return httpx.Response(202)

    def sent(self) -> list[tuple[str, str]]:
        return [(event["external_id"], event["name"]) for event in self.events]


@pytest.fixture
def fake() -> Fake:
    return Fake()


@pytest.fixture
def client(fake: Fake) -> OneSignal:
    return OneSignal(APP, KEY, transport=httpx.MockTransport(fake))


@pytest.fixture
def on(tenant_app: FastAPI, client: OneSignal) -> OneSignal:
    tenant_app.state.onesignal = client
    tenant_app.dependency_overrides[get_today] = lambda: TODAY
    return client


async def rows(db: AsyncSession) -> list[OneSignalOutbox]:
    db.expire_all()
    return list(await db.scalars(select(OneSignalOutbox).order_by(OneSignalOutbox.created_at)))


async def register(
    api: AsyncClient, account: Account, control_id: str, ranch: uuid.UUID | None = None, **body: Any
) -> httpx.Response:
    body = {"sex": "HEMBRA", "control_id": control_id, "birth_date": "2022-01-01", **body}
    return await api.post("/api/animals", headers=account.headers(ranch), json=body)


async def log_milk(api: AsyncClient, account: Account, ranch: uuid.UUID | None = None) -> None:
    body = {"date": TODAY.isoformat(), "total_liters": 100}
    response = await api.post("/api/milk/herd-logs", headers=account.headers(ranch), json=body)
    assert response.status_code == 200, response.text


# --- Off -----------------------------------------------------------------------------------------


async def test_off_queues_and_calls_nothing(
    tenant_app: FastAPI, tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine
) -> None:
    assert tenant_app.state.onesignal is None
    tenant_app.dependency_overrides[get_today] = lambda: TODAY
    owner = await sign_up(tenant_api, "owner")
    assert (await register(tenant_api, owner, "V1")).status_code == 201
    await log_milk(tenant_api, owner)
    await daily.run_all(make_sessionmaker(schema))

    assert await rows(tenant_db) == []


def test_the_settings_go_together() -> None:
    def settings(**values: Any) -> Settings:
        return Settings(_env_file=None, env="dev", **values)

    assert onesignal_client(settings()) is None
    made = onesignal_client(
        settings(onesignal_app_id=APP, onesignal_api_key=KEY, email_allowlist="smartbell.farm")
    )
    assert made == OneSignal(APP, KEY, allowlist=EmailAllowlist.parse(["smartbell.farm"]))
    for half in ({"onesignal_app_id": APP}, {"onesignal_api_key": KEY}):
        with pytest.raises(ValidationError, match="must be set together"):
            settings(**half)


# --- Each event ----------------------------------------------------------------------------------


async def test_account_created_goes_out_once_with_the_uid_email_and_tags_only(
    tenant_api: AsyncClient, tenant_db: AsyncSession, on: OneSignal, fake: Fake
) -> None:
    await sign_up(tenant_api, "owner")
    await sign_up(tenant_api, "owner")

    [event] = fake.events
    [row] = await rows(tenant_db)
    assert event.pop("timestamp")
    assert event == {
        "name": "account_created",
        "external_id": "owner",
        "properties": {"from_old_app": False},
        "idempotency_key": str(row.id),
    }
    assert row.sent_at is not None
    assert fake.users == {
        "owner": {
            "tags": {"uses_new_app": "true", "has_plan": "false", "cows_registered": "0"},
            "subscriptions": [{"enabled": True, "type": "Email", "token": "owner@example.com"}],
        }
    }


async def test_someone_from_the_old_app_is_not_welcomed_as_a_stranger(
    tenant_api: AsyncClient, tenant_db: AsyncSession, on: OneSignal, fake: Fake
) -> None:
    user = User(id=uuid.uuid4(), firebase_uid="old", first_name="Ana", email="old@example.com")
    tenant_db.add(user)
    tenant_db.add(LegacyImportMap(collection="Users", doc_id="old", target_id=user.id))
    await tenant_db.flush()
    tenant_db.add(Ranch(name="El Roble", owner_user_id=user.id))
    await tenant_db.commit()

    response = await tenant_api.post("/api/auth/session", headers={"Authorization": "Bearer old"})

    assert response.status_code == 200
    assert [e["properties"] for e in fake.events] == [{"from_old_app": True}]


async def test_an_account_confirmed_before_the_switch_gets_no_welcome(
    tenant_app: FastAPI, tenant_api: AsyncClient, client: OneSignal, fake: Fake
) -> None:
    owner = await sign_up(tenant_api, "owner")
    assert (await register(tenant_api, owner, "V1")).status_code == 201
    tenant_app.state.onesignal = client

    await sign_up(tenant_api, "owner")
    assert (await register(tenant_api, owner, "V2")).status_code == 201

    assert fake.requests == []


async def test_only_the_first_animal_counts_and_the_owner_is_told_whoever_records_it(
    tenant_api: AsyncClient, tenant_db: AsyncSession, on: OneSignal, fake: Fake
) -> None:
    owner = await sign_up(tenant_api, "owner")
    member = await sign_up(tenant_api, "member")
    await add_member(tenant_db, member, owner.ranch_id, Role.ADMINISTRADOR)
    fake.events.clear()

    dam = {"control_id": "M1", "birth_date": "2018-01-01"}
    first = await register(tenant_api, member, "V1", owner.ranch_id, dam=dam)
    second = await register(tenant_api, owner, "V2")

    assert (first.status_code, second.status_code) == (201, 201), first.text
    [event] = fake.events
    assert (event["external_id"], event["name"]) == ("owner", "first_cow_registered")
    assert event["properties"] == {"kind": first.json()["kind"]}
    assert fake.users["owner"]["tags"]["cows_registered"] == "2"


async def test_the_siniiga_route_tells_it_too_and_a_refusal_undoes_it(
    tenant_api: AsyncClient, tenant_db: AsyncSession, on: OneSignal, fake: Fake
) -> None:
    seller, buyer = await sign_up(tenant_api, "seller"), await sign_up(tenant_api, "buyer")
    fake.events.clear()
    number = "1412345678"

    async def ask() -> httpx.Response:
        body = {
            "siniiga": number,
            "sale_date": "2026-12-01",
            "ranch_name": "El Comprador",
            "animal": {"control_id": "N1", "birth_date": "2022-01-01", "sex": "HEMBRA"},
        }
        return await tenant_api.post("/api/siniiga-transfers", headers=buyer.headers(), json=body)

    # Nobody holds the number: refused after the animal, and its event, were written.
    refused = await ask()
    assert refused.json()["detail"][0]["type"] == "siniiga_free", refused.text
    assert fake.events == []
    assert {row.event for row in await rows(tenant_db)} == {"account_created"}

    assert (await register(tenant_api, seller, "S1", siniiga=number)).status_code == 201
    asked = await ask()
    assert asked.status_code == 201, asked.text
    assert fake.sent() == [("seller", "first_cow_registered"), ("buyer", "first_cow_registered")]


async def test_milk_is_told_once_a_day_whatever_the_ranch_or_the_log(
    tenant_app: FastAPI,
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    on: OneSignal,
    fake: Fake,
) -> None:
    owner = await sign_up(tenant_api, "owner")
    second = Ranch(id=uuid.uuid4(), name="Dos", owner_user_id=owner.user_id)
    tenant_db.add(second)
    await tenant_db.commit()
    await add_member(tenant_db, owner, second.id, Role.DUENO)
    cow = (await register(tenant_api, owner, "V1")).json()
    fake.events.clear()

    await log_milk(tenant_api, owner)
    await log_milk(tenant_api, owner, second.id)
    entry = {"animal_id": cow["id"], "destination": "TANQUE", "liters": 10}
    body = {"date": TODAY.isoformat(), "entries": [entry]}
    logged = await tenant_api.post("/api/milk/cow-logs", headers=owner.headers(), json=body)
    assert logged.status_code == 200, logged.text
    assert fake.sent() == [("owner", "milk_logged")]

    tomorrow = TODAY + dt.timedelta(days=1)
    tenant_app.dependency_overrides[get_today] = lambda: tomorrow
    logged = await tenant_api.post("/api/milk/cow-logs", headers=owner.headers(), json=body)
    assert logged.status_code == 200, logged.text
    assert fake.sent() == [("owner", "milk_logged")] * 2


async def test_the_demo_ranch_tells_nothing(
    tenant_api: AsyncClient, tenant_db: AsyncSession, on: OneSignal, fake: Fake
) -> None:
    owner = await sign_up(tenant_api, "owner")
    opened = await tenant_api.post("/api/ranches/demo", headers=owner.headers())
    assert opened.is_success, opened.text
    demo = await tenant_db.scalar(select(Ranch.id).where(Ranch.is_demo.is_(True)))
    fake.events.clear()

    assert (await register(tenant_api, owner, "DEMO-X", demo)).status_code == 201
    await log_milk(tenant_api, owner, demo)
    assert fake.events == []

    # And its cows count for nothing: the real ranch's first is still the first.
    assert (await register(tenant_api, owner, "V1")).status_code == 201
    assert fake.sent() == [("owner", "first_cow_registered")]
    assert fake.users["owner"]["tags"]["cows_registered"] == "1"


async def test_membership_is_told_only_when_it_changes(
    tenant_app: FastAPI, tenant_api: AsyncClient, on: OneSignal, fake: Fake
) -> None:
    await sign_up(tenant_api, "owner")
    fake.events.clear()
    subscriber = PRO

    async def fetch(uid: str) -> dict[str, Any]:
        return subscriber

    tenant_app.dependency_overrides[get_subscriber_fetcher] = lambda: fetch
    tenant_app.state.settings.revenuecat_webhook_auth = "s3cret"
    tenant_app.state.settings.revenuecat_secret_key = "sk"

    async def webhook() -> None:
        response = await tenant_api.post(
            "/api/webhooks/revenuecat",
            headers={"Authorization": "s3cret"},
            json={"event": {"type": "RENEWAL", "app_user_id": "owner"}},
        )
        assert response.json() == {"action": "updated"}

    await webhook()
    await webhook()
    assert fake.sent() == [("owner", "membership_started")]
    assert fake.users["owner"]["tags"]["has_plan"] == "true"
    subscriber = FREE
    await webhook()
    await webhook()
    assert fake.sent()[1:] == [("owner", "membership_ended")]
    assert fake.users["owner"]["tags"]["has_plan"] == "false"


async def test_a_transfer_tells_both_sides_even_while_onesignal_is_down(
    tenant_app: FastAPI,
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    on: OneSignal,
    fake: Fake,
) -> None:
    holder = "ana"

    async def fetch(uid: str) -> dict[str, Any]:
        return PRO if uid == holder else FREE

    tenant_app.dependency_overrides[get_subscriber_fetcher] = lambda: fetch
    tenant_app.state.settings.revenuecat_webhook_auth = "s3cret"
    tenant_app.state.settings.revenuecat_secret_key = "sk"
    await sign_up(tenant_api, "ana")
    await sign_up(tenant_api, "luis")

    async def webhook(event: dict[str, Any]) -> None:
        response = await tenant_api.post(
            "/api/webhooks/revenuecat", headers={"Authorization": "s3cret"}, json={"event": event}
        )
        assert response.status_code == 200, response.text

    await webhook({"type": "INITIAL_PURCHASE", "app_user_id": "ana"})
    holder, fake.status = "luis", 503
    before = len(await rows(tenant_db))
    await webhook({"type": "TRANSFER", "transferred_from": ["ana"], "transferred_to": ["luis"]})

    queued = (await rows(tenant_db))[before:]
    assert sorted(row.event for row in queued) == ["membership_ended", "membership_started"]


async def test_a_slow_revenuecat_holds_up_nobody_s_milk(
    schema: AsyncEngine, tenant_api: AsyncClient, on: OneSignal, db_backend: str
) -> None:
    if db_backend != "postgresql":
        pytest.skip("SQLite has no row locks")
    owner = await sign_up(tenant_api, "owner")
    asked, answer = asyncio.Event(), asyncio.Event()

    async def fetch(uid: str) -> dict[str, Any]:
        asked.set()
        await answer.wait()
        return PRO

    async with make_sessionmaker(schema)() as db:
        event = {"type": "RENEWAL", "app_user_id": "owner"}
        webhook = asyncio.create_task(revenuecat.apply_event(db, event, fetch))
        try:
            await asked.wait()  # Its lock is held from here on.
            async with asyncio.timeout(5):
                await log_milk(tenant_api, owner)
        finally:
            answer.set()
            await webhook


async def test_pro_with_no_ranch_is_not_a_start_on_every_webhook(
    tenant_db: AsyncSession, client: OneSignal
) -> None:
    now = dt.datetime.now(dt.UTC)
    tenant_db.add(User(firebase_uid="u", first_name="A", email="u@x.mx", email_verified_at=now))
    await tenant_db.commit()

    async def fetch(uid: str) -> dict[str, Any]:
        return PRO

    outbox = Outbox(client)
    await revenuecat.apply_event(
        tenant_db, {"type": "RENEWAL", "app_user_id": "u"}, fetch, outbox=outbox
    )

    assert outbox.queued == []


async def test_inactivity_is_told_once_per_absence_and_not_for_old_ones(
    tenant_db: AsyncSession, schema: AsyncEngine, client: OneSignal, fake: Fake
) -> None:
    at_five = dt.datetime.combine(TODAY, dt.time(5), tzinfo=RANCH_TIMEZONE)
    absent = {
        "just-7": dt.timedelta(days=7),
        "almost-7": dt.timedelta(days=6, hours=23),
        "7-and-a-half": dt.timedelta(days=7, hours=12),
        "8": dt.timedelta(days=8),
        "30": dt.timedelta(days=30, hours=1),
        "years": dt.timedelta(days=900),
    }
    for uid, ago in absent.items():
        seen = (at_five - ago).astimezone(dt.UTC)
        tenant_db.add(
            User(
                firebase_uid=uid,
                first_name=uid,
                email=f"{uid}@x.mx",
                email_verified_at=seen,
                last_active_at=seen,
            )
        )
    tenant_db.add(User(firebase_uid="never", first_name="N", email="n@x.mx"))
    await tenant_db.commit()
    sessions = make_sessionmaker(schema)

    await daily.run_all(sessions, at_five, client)
    await daily.run_all(sessions, at_five + dt.timedelta(minutes=20), client)

    assert fake.requests == [], "the 5-minute job sends them"
    assert len(await rows(tenant_db)) == 3
    await resend_pending(sessions, client, dt.datetime.now(dt.UTC) + dt.timedelta(minutes=5))
    assert sorted(fake.sent()) == [
        ("30", "inactive_30_days"),
        ("7-and-a-half", "inactive_7_days"),
        ("just-7", "inactive_7_days"),
    ]

    # Back, and gone again: another absence, another message.
    later = at_five + dt.timedelta(days=20)
    await tenant_db.execute(
        update(User)
        .where(User.firebase_uid == "just-7")
        .values(last_active_at=(later - dt.timedelta(days=7)).astimezone(dt.UTC))
    )
    await tenant_db.commit()
    assert await queue_inactive(tenant_db, client, later) == 1


async def test_someone_who_never_closes_the_app_is_not_away(
    tenant_api: AsyncClient, tenant_db: AsyncSession, on: OneSignal
) -> None:
    owner = await sign_up(tenant_api, "owner")
    now = dt.datetime.now(dt.UTC)
    long_ago = now - dt.timedelta(days=7, hours=1)
    await tenant_db.execute(update(User).values(last_active_at=long_ago))
    await tenant_db.commit()

    await log_milk(tenant_api, owner)

    assert await queue_inactive(tenant_db, on, now) == 0


# --- Who may be reached --------------------------------------------------------------------------


async def test_an_unconfirmed_email_never_reaches_onesignal(
    tenant_api: AsyncClient, tenant_db: AsyncSession, on: OneSignal, fake: Fake
) -> None:
    owner = await sign_up(tenant_api, "unverified-ana")
    assert (await register(tenant_api, owner, "V1")).status_code == 201
    await log_milk(tenant_api, owner)

    assert await rows(tenant_db) == []
    assert fake.requests == []


async def test_the_allowlist_holds_when_queueing_and_when_sending(
    tenant_app: FastAPI,
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    fake: Fake,
) -> None:
    transport = httpx.MockTransport(fake)
    staff = OneSignal(
        APP, KEY, allowlist=EmailAllowlist.parse(["ana@example.com"]), transport=transport
    )
    tenant_app.state.onesignal = staff
    await sign_up(tenant_api, "customer")
    assert await rows(tenant_db) == []
    await sign_up(tenant_api, "ana")
    assert fake.sent() == [("ana", "account_created")]

    # Queued while allowed, then taken off the list.
    await tenant_db.execute(update(OneSignalOutbox).values(sent_at=None))
    await tenant_db.commit()
    fake.requests.clear()
    nobody = OneSignal(APP, KEY, allowlist=EmailAllowlist.parse(["x.mx"]), transport=transport)
    soon = dt.datetime.now(dt.UTC) + dt.timedelta(minutes=5)
    assert await resend_pending(make_sessionmaker(schema), nobody, soon) == ResendRun()
    assert fake.requests == []
    # Closed there and then, not left to be reported as OneSignal's failure.
    assert [row.gave_up_at is not None for row in await rows(tenant_db)] == [True]


async def test_someone_who_unsubscribed_stays_so(
    tenant_api: AsyncClient, on: OneSignal, fake: Fake
) -> None:
    # The old app's user, already there under the same uid.
    old = {"type": "Email", "token": "owner@example.com", "enabled": False}
    fake.users["owner"] = {"tags": {}, "subscriptions": [old]}
    owner = await sign_up(tenant_api, "owner")
    # And a new one, who unsubscribes after the first message.
    ana = await sign_up(tenant_api, "ana")
    fake.users["ana"]["subscriptions"][0]["enabled"] = False

    for account in (owner, ana):
        assert (await register(tenant_api, account, "V1")).status_code == 201

    assert len(fake.events) == 4
    enabled = [s["enabled"] for user in fake.users.values() for s in user["subscriptions"]]
    assert enabled == [False, False]


# --- When OneSignal fails ------------------------------------------------------------------------


@pytest.mark.parametrize("how", ["down", "refuses", "hangs", "bad request"])
async def test_a_failure_never_reaches_the_farmer_and_the_job_delivers_later(
    how: str,
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    on: OneSignal,
    fake: Fake,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(service, "REQUEST_BUDGET_SECONDS", 0.05)
    fake.status = {"down": 503, "bad request": 400}.get(how)
    fake.refuse_events = how == "refuses"
    fake.hang = how == "hangs"
    with caplog.at_level(logging.DEBUG, logger="smartbell"):
        owner = await sign_up(tenant_api, "owner")
        assert (await register(tenant_api, owner, "V1")).status_code == 201
        await log_milk(tenant_api, owner)
    assert fake.events == []
    pending = await rows(tenant_db)
    assert [row.sent_at for row in pending] == [None] * 3

    sessions = make_sessionmaker(schema)
    assert await resend_pending(sessions, on) == ResendRun(), "too new: may still be in flight"
    fake.status, fake.refuse_events, fake.hang = None, False, False
    soon = dt.datetime.now(dt.UTC) + dt.timedelta(minutes=5)
    assert await resend_pending(sessions, on, soon) == ResendRun(sent=3)
    assert await resend_pending(sessions, on, soon) == ResendRun()

    assert fake.sent() == [
        ("owner", "account_created"),
        ("owner", "first_cow_registered"),
        ("owner", "milk_logged"),
    ]
    assert [e["idempotency_key"] for e in fake.events] == [str(row.id) for row in pending]
    assert "onesignal" in caplog.text
    for secret in ("owner", KEY):
        assert secret not in caplog.text


async def test_an_error_of_our_own_doesn_t_reach_the_farmer_either(
    tenant_api: AsyncClient,
    on: OneSignal,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def breaks(*_: Any) -> bool:
        raise RuntimeError("owner@example.com")

    monkeypatch.setattr(service, "deliver", breaks)
    owner = await sign_up(tenant_api, "owner")

    assert (await register(tenant_api, owner, "V1")).status_code == 201
    assert "sending failed (RuntimeError)" in caplog.text
    assert "owner@example.com" not in caplog.text


async def test_the_job_gives_up_after_three_hours_and_says_so_once(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    on: OneSignal,
    fake: Fake,
    caplog: pytest.LogCaptureFixture,
) -> None:
    fake.status = 503
    await sign_up(tenant_api, "owner")
    fake.status = None
    sessions = make_sessionmaker(schema)
    late = dt.datetime.now(dt.UTC) + dt.timedelta(hours=3, minutes=1)

    assert await resend_pending(sessions, on, late) == ResendRun(gave_up=1)
    assert await resend_pending(sessions, on, late) == ResendRun()

    assert fake.events == []
    assert caplog.text.count("gave up on {'account_created': 1}") == 1
    assert (await rows(tenant_db))[0].gave_up_at is not None


async def test_the_job_stops_at_the_first_sign_that_onesignal_is_down(
    tenant_api: AsyncClient, schema: AsyncEngine, on: OneSignal, fake: Fake
) -> None:
    fake.status = 429
    await sign_up(tenant_api, "ana")
    await sign_up(tenant_api, "luis")
    fake.requests.clear()
    soon = dt.datetime.now(dt.UTC) + dt.timedelta(minutes=5)

    assert await resend_pending(make_sessionmaker(schema), on, soon) == ResendRun(failed=1)
    assert len(fake.requests) == 1


async def test_one_person_s_bad_event_does_not_hold_up_the_others(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    on: OneSignal,
    fake: Fake,
) -> None:
    fake.status = 503
    for uid in ("bad", "ana", "luis"):  # The bad one is the oldest.
        await sign_up(tenant_api, uid)
    fake.status, fake.broken_for = None, "bad"
    soon = dt.datetime.now(dt.UTC) + dt.timedelta(minutes=5)

    assert await resend_pending(make_sessionmaker(schema), on, soon) == ResendRun(sent=2, failed=1)

    assert sorted(uid for uid, _ in fake.sent()) == ["ana", "luis"]


async def test_the_job_stops_after_three_people_in_a_row_fail(
    tenant_api: AsyncClient, schema: AsyncEngine, on: OneSignal, fake: Fake
) -> None:
    fake.status = 503
    for n in range(5):
        await sign_up(tenant_api, f"user-{n}")
    soon = dt.datetime.now(dt.UTC) + dt.timedelta(minutes=5)

    assert await resend_pending(make_sessionmaker(schema), on, soon) == ResendRun(failed=3)


async def test_a_refused_key_stops_the_job_and_says_what_to_check(
    tenant_api: AsyncClient,
    schema: AsyncEngine,
    on: OneSignal,
    fake: Fake,
    caplog: pytest.LogCaptureFixture,
) -> None:
    fake.status = 401
    await sign_up(tenant_api, "ana")
    await sign_up(tenant_api, "luis")
    soon = dt.datetime.now(dt.UTC) + dt.timedelta(minutes=5)
    caplog.clear()

    run = await resend_pending(make_sessionmaker(schema), on, soon)

    assert run == ResendRun(failed=1, stuck=True)
    [error] = [r.message for r in caplog.records if r.levelno == logging.ERROR]
    assert "check ONESIGNAL_API_KEY" in error


@pytest.mark.parametrize(
    ("done", "fails"),
    [
        (ResendRun(sent=2), False),
        (ResendRun(failed=1), False),  # Tried again in 5 minutes.
        (ResendRun(gave_up=1), True),
        (ResendRun(failed=1, stuck=True), True),
    ],
)
async def test_the_cloud_run_job_shows_as_failed_when_messages_are_lost(
    done: ResendRun, fails: bool, monkeypatch: pytest.MonkeyPatch, settings: Settings
) -> None:
    settings.onesignal_app_id, settings.onesignal_api_key = APP, KEY

    async def ran(*_: Any) -> ResendRun:
        return done

    monkeypatch.setattr("smartbell.settings.get_settings", lambda: settings)
    monkeypatch.setattr(job, "run", ran)
    if fails:
        with pytest.raises(SystemExit, match="not getting through"):
            await job._main()
    else:
        await job._main()


async def test_a_run_that_hangs_ends_and_says_it_is_stuck(
    schema: AsyncEngine, client: OneSignal, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def hangs(*_: Any) -> ResendRun:
        await asyncio.sleep(60)
        return ResendRun()

    monkeypatch.setattr(job, "resend_pending", hangs)
    monkeypatch.setattr(job, "LIMIT_SECONDS", 0.01)

    assert await job.run(make_sessionmaker(schema), client) == ResendRun(stuck=True)


async def test_the_daily_job_fails_when_inactivity_can_t_be_queued(
    schema: AsyncEngine, client: OneSignal, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def breaks(*_: Any) -> int:
        raise ValueError("ana@example.com")

    monkeypatch.setattr(daily, "queue_inactive", breaks)

    with pytest.raises(RuntimeError, match=r"failed \(ValueError\)"):
        await daily.run_all(make_sessionmaker(schema), None, client)


async def test_the_settings_turn_on_the_api_and_the_daily_job(
    settings: Settings,
    schema: AsyncEngine,
    tenant_db: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings.onesignal_app_id, settings.onesignal_api_key = APP, KEY
    assert create_app(settings).state.onesignal == OneSignal(APP, KEY)

    five = dt.datetime.combine(daily.ranch_today(), dt.time(5), tzinfo=RANCH_TIMEZONE)
    seen = (five - dt.timedelta(days=7, hours=1)).astimezone(dt.UTC)
    ana = User(
        firebase_uid="ana",
        first_name="Ana",
        email="ana@x.mx",
        email_verified_at=seen,
        last_active_at=seen,
    )
    tenant_db.add(ana)
    await tenant_db.commit()
    monkeypatch.setattr("smartbell.settings.get_settings", lambda: settings)
    monkeypatch.setattr("smartbell.db.make_engine", lambda _: AsyncMock())
    monkeypatch.setattr("smartbell.db.make_sessionmaker", lambda _: make_sessionmaker(schema))
    await daily._main(None)
    assert [row.event for row in await rows(tenant_db)] == ["inactive_7_days"]


async def test_an_unknown_refusal_is_not_quoted(client: OneSignal, fake: Fake) -> None:
    fake.refusal = "user ana@example.com is odd"
    fake.refuse_events = True
    with pytest.raises(NotDelivered, match=r"milk_logged refused \(other\)"):
        now = dt.datetime.now(dt.UTC)
        await client.send_event("ana", "milk_logged", {}, uuid.uuid4(), now)


async def test_a_202_that_names_the_event_is_a_failure(client: OneSignal, fake: Fake) -> None:
    now = dt.datetime.now(dt.UTC)
    with pytest.raises(NotDelivered, match="refused"):
        await client.send_event("nobody", "milk_logged", {}, uuid.uuid4(), now)


async def test_two_requests_at_once_queue_it_once(
    tenant_api: AsyncClient, tenant_db: AsyncSession, on: OneSignal, fake: Fake, db_backend: str
) -> None:
    if db_backend != "postgresql":
        pytest.skip("SQLite's one connection can't race")
    owner = await sign_up(tenant_api, "owner")
    fake.events.clear()

    answers = await asyncio.gather(*(register(tenant_api, owner, f"V{n}") for n in range(4)))

    assert [a.status_code for a in answers] == [201] * 4
    assert fake.sent() == [("owner", "first_cow_registered")]


# --- The rest ------------------------------------------------------------------------------------


async def test_delete_user_forgets_them_and_is_fine_with_a_stranger(
    client: OneSignal, fake: Fake
) -> None:
    fake.users["ana"] = {"tags": {}, "subscriptions": []}
    await client.delete_user("ana")
    await client.delete_user("ana")
    assert fake.users == {}
    fake.status = 500
    with pytest.raises(NotDelivered):
        await client.delete_user("ana")


async def test_no_request_url_is_logged(
    client: OneSignal, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO):  # As the jobs' basicConfig sets it.
        await client.delete_user("some-uid")
    assert "some-uid" not in caplog.text


async def test_in_the_api_process_the_job_runs_every_five_minutes(
    schema: AsyncEngine, client: OneSignal
) -> None:
    sessions = make_sessionmaker(schema)
    for onesignal in (client, None):
        scheduler = daily.start_scheduler(sessions, onesignal=onesignal)
        try:
            assert scheduler.get_job("daily-alerts").args == (sessions, None, onesignal)
            found = scheduler.get_job("onesignal-resend")
            assert (found is not None) == (onesignal is not None)
            if found is not None:
                assert found.trigger.interval == dt.timedelta(minutes=5)
                assert await job.run(*found.args) == ResendRun()
        finally:
            scheduler.shutdown(wait=False)
