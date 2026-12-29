"""Web push: devices, the daily push and its channel (docs/roadmap/web-push-pwa.md)."""

import asyncio
import base64
import datetime as dt
import json
import logging
import os
import stat
import subprocess
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import http_ece
import pytest
import requests
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from smartbell.db import make_sessionmaker
from smartbell.enums import NotificationChannel, NotificationStatus, Role, TaskKind
from smartbell.jobs import digest as digest_job
from smartbell.jobs.digest import DIGEST_AT_HOUR, run_both
from smartbell.models import Membership, Notification, PushSubscription
from smartbell.notifications import push, vapid
from smartbell.notifications.channels.webpush import (
    PushRefused,
    WebPushChannel,
    is_push_service,
    vapid_post,
    web_push_channel,
)
from smartbell.notifications.digest import DigestConfig
from smartbell.notifications.push import PushConfig, PushRun, push_config
from smartbell.notifications.subscriptions import MAX_DEVICES
from smartbell.notifications.templates import daily_push, render
from smartbell.services.animals import RANCH_TIMEZONE
from smartbell.settings import Settings
from tests.conftest import Account, add_member, sign_up
from tests.test_notifications import (
    BASE,
    PREFS,
    SECRET,
    TODAY,
    Outbox,
    add_task,
    day,
    name_ranch,
    new_cow,
    pinned_today,
    two_ranches,
)

__all__ = ["pinned_today"]  # An autouse fixture: importing it is using it.

SUBS = "/api/push/subscriptions"
PUBLIC, PRIVATE = vapid.generate()


def b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


class Phone:
    """A browser's side of a subscription: its keys, and how it opens a message."""

    def __init__(self, name: str) -> None:
        self.endpoint = f"https://fcm.googleapis.com/fcm/send/{name}"
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.auth = os.urandom(16)
        point = self.key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
        self.keys = {"p256dh": b64(point), "auth": b64(self.auth)}

    def body(self, activate: bool = True) -> dict[str, Any]:
        return {"endpoint": self.endpoint, "keys": self.keys, "activate": activate}

    def open(self, encrypted: bytes) -> dict[str, Any]:
        clear = http_ece.decrypt(
            encrypted, private_key=self.key, auth_secret=self.auth, version="aes128gcm"
        )
        found: dict[str, Any] = json.loads(clear)
        return found


class Service:
    """The push services: what each device was sent, and which ones answer an error."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, dict[str, Any]]] = []
        self.errors: dict[str, Exception] = {}

    def post(self, device: PushSubscription, payload: str) -> None:
        if device.endpoint in self.errors:
            raise self.errors[device.endpoint]
        self.sent.append((device.endpoint, json.loads(payload)))

    def to(self, phone: Phone) -> list[dict[str, Any]]:
        return [payload for endpoint, payload in self.sent if endpoint == phone.endpoint]


@pytest.fixture(autouse=True)
def push_on(tenant_app: FastAPI) -> None:
    tenant_app.state.settings.vapid_public_key = PUBLIC


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


@pytest.fixture
def service() -> Service:
    return Service()


async def subscribe(
    api: AsyncClient, account: Account, name: str = "phone", *, activate: bool = True
) -> Phone:
    phone = Phone(name)
    response = await api.post(SUBS, headers=bearer(account), json=phone.body(activate))
    assert response.status_code == 204, response.text
    return phone


def bearer(account: Account) -> dict[str, str]:
    return {"Authorization": f"Bearer {account.uid}"}


async def channels(api: AsyncClient, account: Account, ranch: uuid.UUID | None = None) -> list[str]:
    response = await api.get(PREFS, headers=account.headers(ranch or account.ranch_id))
    assert response.status_code == 200, response.text
    return list(response.json()["channels"])


async def set_channels(
    api: AsyncClient, account: Account, ranch: uuid.UUID, chosen: list[str]
) -> None:
    response = await api.put(PREFS, headers=account.headers(ranch), json={"channels": chosen})
    assert response.status_code == 200, response.text


async def send(schema: AsyncEngine, service: Service, on: dt.date = TODAY) -> PushRun:
    sessions = make_sessionmaker(schema)
    config = PushConfig(WebPushChannel(sessions, service.post), BASE)
    return await push.send_all(sessions, on, config)


async def devices(db: AsyncSession) -> list[PushSubscription]:
    rows = await db.scalars(
        select(PushSubscription)
        .order_by(PushSubscription.endpoint)
        .execution_options(populate_existing=True)
    )
    return list(rows)


# --- The daily push -------------------------------------------------------------------------


async def test_the_day_s_count_reaches_every_device_and_opens_tareas_in_the_ranch(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
    service: Service,
) -> None:
    await name_ranch(tenant_db, owner.ranch_id, "Rancho Alegre")
    cow = await new_cow(tenant_api, owner, "0100")
    await add_task(tenant_db, owner.ranch_id, cow, TaskKind.HEAT_OBSERVE)
    phone = await subscribe(tenant_api, owner, "phone")
    laptop = await subscribe(tenant_api, owner, "laptop")

    assert await send(schema, service) == PushRun(sent=1)

    [message] = service.to(phone)
    assert message["title"] == "Tienes 1 vaca en celo"
    assert message["body"] == "En Rancho Alegre. Cada celo perdido son 21 días de espera."
    assert message["url"] == f"{BASE}/tareas?rancho={owner.ranch_id}"
    assert service.to(laptop) == [message]  # The same tag, too.
    [row] = (await tenant_db.scalars(select(Notification))).all()
    assert (row.channel, row.template, row.status) == (
        NotificationChannel.WEB_PUSH,
        "daily_push",
        NotificationStatus.SENT,
    )
    assert message["tag"] == f"notification-{row.id}"
    assert all(device.last_ok_at is not None for device in await devices(tenant_db))


async def test_one_push_covers_several_ranches_and_opens_the_one_with_most(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
    service: Service,
) -> None:
    other, _ = await two_ranches(tenant_api, tenant_db, owner)  # Alegre: 1 pending. Bravo: 2.
    phone = await subscribe(tenant_api, owner)

    await send(schema, service)

    [message] = service.to(phone)
    assert message["title"] == "Tienes 3 tareas pendientes"
    assert message["body"] == "En 2 ranchos: Rancho Bravo (2), Rancho Alegre (1)."
    assert message["url"] == f"{BASE}/tareas?rancho={other.ranch_id}"
    assert len(service.sent) == 1  # The other owner has no device.


async def test_only_past_due_tasks_open_the_past_due_list(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
    service: Service,
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    await add_task(tenant_db, owner.ranch_id, cow, TaskKind.PREG_CONFIRM, day(-1))
    phone = await subscribe(tenant_api, owner)

    await send(schema, service)

    [message] = service.to(phone)
    assert message["title"] == "Tienes 1 vaca por confirmar preñez"
    assert message["url"] == f"{BASE}/tareas?rancho={owner.ranch_id}&vista=vencidas"


async def test_nobody_gets_an_empty_push_or_a_second_one_the_same_day(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
    service: Service,
) -> None:
    await subscribe(tenant_api, owner)
    assert await send(schema, service) == PushRun(empty=1)
    assert (await tenant_db.scalars(select(Notification))).all() == []

    cow = await new_cow(tenant_api, owner, "0100")
    await add_task(tenant_db, owner.ranch_id, cow, TaskKind.HEAT_OBSERVE)
    assert await send(schema, service) == PushRun(sent=1)
    assert await send(schema, service) == PushRun(skipped=1)
    assert len(service.sent) == 1

    assert await send(schema, service, day(1)) == PushRun(sent=1)  # A new day, a new push.


async def test_turning_the_channel_off_stops_the_push_ranch_by_ranch(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
    service: Service,
) -> None:
    other, _ = await two_ranches(tenant_api, tenant_db, owner)
    phone = await subscribe(tenant_api, owner)
    await set_channels(tenant_api, owner, other.ranch_id, ["IN_APP", "EMAIL"])

    await send(schema, service)
    [message] = service.to(phone)
    assert message["title"] == "Tienes 1 vaca en celo"  # Only Alegre's.

    await set_channels(tenant_api, owner, owner.ranch_id, ["IN_APP"])
    assert await send(schema, service, day(1)) == PushRun()
    assert len(service.sent) == 1


async def test_a_member_who_left_or_can_t_see_animals_gets_none(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
    service: Service,
) -> None:
    vet = await sign_up(tenant_api, "vet")
    await add_member(tenant_db, vet, owner.ranch_id, Role.MEDICO)
    cow = await new_cow(tenant_api, owner, "0100")
    await add_task(tenant_db, owner.ranch_id, cow, TaskKind.HEAT_OBSERVE)
    await subscribe(tenant_api, vet)
    membership = await tenant_db.get_one(Membership, (vet.user_id, owner.ranch_id))
    membership.permissions = [code for code in membership.permissions if code != "ANIMALS_VIEW"]
    await tenant_db.commit()
    assert await send(schema, service) == PushRun(empty=1)  # Their own ranch has nothing.

    await tenant_db.delete(membership)
    await tenant_db.commit()
    assert await send(schema, service, day(1)) == PushRun(empty=1)
    assert service.sent == []


async def test_an_expired_device_is_deleted_and_the_rest_still_get_it(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
    service: Service,
    caplog: pytest.LogCaptureFixture,
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    await add_task(tenant_db, owner.ranch_id, cow, TaskKind.HEAT_OBSERVE)
    gone, missing, busy, broken, good = [
        await subscribe(tenant_api, owner, name) for name in ("a", "b", "c", "d", "e")
    ]
    service.errors = {
        gone.endpoint: PushRefused(410),
        missing.endpoint: PushRefused(404),
        busy.endpoint: PushRefused(503),
        broken.endpoint: requests.ConnectionError(f"no route to {broken.endpoint}"),
    }
    caplog.set_level(logging.INFO)

    assert await send(schema, service) == PushRun(sent=1)

    assert len(service.to(good)) == 1
    left = await devices(tenant_db)
    assert [device.endpoint for device in left] == [busy.endpoint, broken.endpoint, good.endpoint]
    assert [device.last_ok_at is not None for device in left] == [False, False, True]
    assert "fcm.googleapis.com" not in caplog.text  # An endpoint is a secret.


async def test_a_push_no_device_took_is_failed_and_can_be_tried_again(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
    service: Service,
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    await add_task(tenant_db, owner.ranch_id, cow, TaskKind.HEAT_OBSERVE)
    phone = await subscribe(tenant_api, owner)
    service.errors = {phone.endpoint: PushRefused(500)}
    assert await send(schema, service) == PushRun(failed=1)

    service.errors = {}
    assert await send(schema, service) == PushRun(sent=1)
    assert len(service.sent) == 1


async def test_the_6_am_run_sends_the_email_and_the_push_each_on_its_own(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
    service: Service,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    await add_task(tenant_db, owner.ranch_id, cow, TaskKind.HEAT_OBSERVE)
    await subscribe(tenant_api, owner)
    sessions = make_sessionmaker(schema)
    config = PushConfig(WebPushChannel(sessions, service.post), BASE)
    at_six = dt.datetime.combine(TODAY, dt.time(DIGEST_AT_HOUR), tzinfo=RANCH_TIMEZONE)

    assert await run_both(sessions, None, None, at_six) == (None, None)
    emailed, pushed = await run_both(sessions, None, config, at_six)  # Push without email.
    assert (emailed, pushed) == (None, PushRun(sent=1))

    async def broken(*_: Any) -> PushRun:
        raise RuntimeError("push broke")

    monkeypatch.setattr(push, "send_all", broken)
    outbox = Outbox()
    with pytest.raises(RuntimeError, match="push broke"):
        await run_both(sessions, DigestConfig(outbox, BASE, SECRET), config, at_six)
    assert len(outbox.sent) == 1  # The email went out all the same.


async def test_a_push_that_hangs_leaves_the_email_its_time(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
    service: Service,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    await add_task(tenant_db, owner.ranch_id, cow, TaskKind.HEAT_OBSERVE)
    sessions = make_sessionmaker(schema)

    async def hangs(*_: Any) -> PushRun:
        await asyncio.sleep(60)
        return PushRun()

    monkeypatch.setattr(push, "send_all", hangs)
    monkeypatch.setattr(digest_job, "PUSH_LIMIT_SECONDS", 0.05)
    outbox = Outbox()
    at_six = dt.datetime.combine(TODAY, dt.time(DIGEST_AT_HOUR), tzinfo=RANCH_TIMEZONE)
    config = PushConfig(WebPushChannel(sessions, service.post), BASE)
    with pytest.raises(TimeoutError):
        await run_both(sessions, DigestConfig(outbox, BASE, SECRET), config, at_six)
    assert len(outbox.sent) == 1


@pytest.mark.parametrize("subject", ["mailto:hola@smartbell.test", "hola@smartbell.test"])
async def test_the_job_fails_when_push_is_set_up_wrong(
    schema: AsyncEngine, monkeypatch: pytest.MonkeyPatch, subject: str
) -> None:
    settings = settings_with(
        vapid_public_key=PUBLIC, vapid_private_key=PRIVATE, vapid_subject=subject
    )
    ran: list[Any] = []

    async def both(
        _: Any, email: Any, config: PushConfig | None, **kwargs: Any
    ) -> tuple[None, PushRun | None]:
        ran.append(config)
        return None, None if config is None else PushRun()

    monkeypatch.setattr("smartbell.settings.get_settings", lambda: settings)
    monkeypatch.setattr("smartbell.db.make_engine", lambda _: AsyncMock())
    monkeypatch.setattr("smartbell.db.make_sessionmaker", lambda _: make_sessionmaker(schema))
    monkeypatch.setattr(digest_job, "run_both", both)
    if subject.startswith("mailto:"):
        await digest_job._main()
    else:
        with pytest.raises(SystemExit, match="settings are wrong"):
            await digest_job._main()
    assert len(ran) == 1  # Only after the run, so the email is never held up.


# --- The wording ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("count", "key", "noun", "title"),
    [
        (1, "EN_CELO", ["vaca", "vacas"], "Tienes 1 vaca en celo"),
        (3, "EN_CELO", ["vaquilla", "vaquillas"], "Tienes 3 vaquillas en celo"),
        (2, "POR_PARIR", ["animal", "animales"], "Tienes 2 animales por parir"),
        (1, "ENFERMOS", ["toro", "toros"], "Tienes 1 toro por revisar de salud"),
        (1, "OTRAS", ["vaca", "vacas"], "Tienes 1 tarea pendiente"),
        (3, "OTRAS", ["animal", "animales"], "Tienes 3 tareas pendientes"),
    ],
)
def test_the_title_counts_what_is_pending(
    count: int, key: str, noun: list[str], title: str
) -> None:
    ranches = [{"name": "Rancho Alegre", "count": count}]
    variables = {"date": "2026-11-03", "count": count, "key": key, "noun": noun}
    assert render(daily_push.NAME, variables | {"ranches": ranches}).subject == title


def test_the_body_stays_short_with_many_long_ranch_names() -> None:
    ranches = [{"name": f"{n} " + "x" * 118, "count": 9} for n in range(12)]
    variables = {"date": "2026-11-03", "count": 108, "key": "EN_CELO", "noun": ["vaca", "vacas"]}
    rendered = render(daily_push.NAME, variables | {"ranches": ranches})
    assert "En 12 ranchos: 0 x" in rendered.text and "y 9 más." in rendered.text
    assert len(rendered.subject) + len(rendered.text) <= 260


# --- Devices --------------------------------------------------------------------------------


async def test_activating_turns_push_on_in_every_ranch_and_a_second_device_keeps_choices(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    other = await sign_up(tenant_api, "other")
    await add_member(tenant_db, owner, other.ranch_id, Role.MEDICO)
    assert await channels(tenant_api, owner) == ["IN_APP", "EMAIL"]  # Never on by default.
    await set_channels(tenant_api, owner, other.ranch_id, ["IN_APP"])

    await subscribe(tenant_api, owner, "phone")
    assert await channels(tenant_api, owner) == ["IN_APP", "EMAIL", "WEB_PUSH"]
    assert await channels(tenant_api, owner, other.ranch_id) == ["IN_APP", "WEB_PUSH"]
    assert await channels(tenant_api, other) == ["IN_APP", "EMAIL"]  # Only the caller's.

    await set_channels(tenant_api, owner, other.ranch_id, ["IN_APP"])
    await subscribe(tenant_api, owner, "laptop")
    assert await channels(tenant_api, owner, other.ranch_id) == ["IN_APP"]


async def test_renewing_a_device_changes_no_preference(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await subscribe(tenant_api, owner, activate=False)
    await subscribe(tenant_api, owner, activate=False)
    assert len(await devices(tenant_db)) == 1
    assert await channels(tenant_api, owner) == ["IN_APP", "EMAIL"]


async def test_a_device_belongs_to_whoever_signed_in_on_it_last(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    other = await sign_up(tenant_api, "other")
    await subscribe(tenant_api, owner, "shared")
    await subscribe(tenant_api, other, "shared")
    [device] = await devices(tenant_db)
    assert device.user_id == other.user_id


async def test_signing_out_deletes_only_the_caller_s_device(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    other = await sign_up(tenant_api, "other")
    phone = await subscribe(tenant_api, owner, "phone")
    laptop = await subscribe(tenant_api, owner, "laptop")

    for account, target in ((other, laptop), (owner, phone), (owner, phone)):
        response = await tenant_api.request(
            "DELETE", SUBS, headers=bearer(account), json={"endpoint": target.endpoint}
        )
        assert response.status_code == 204
    assert [device.endpoint for device in await devices(tenant_db)] == [laptop.endpoint]


async def test_the_oldest_devices_go_past_the_limit(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    for n in range(MAX_DEVICES):
        await subscribe(tenant_api, owner, f"d{n:02d}")
    for n, device in enumerate(await devices(tenant_db)):
        device.created_at = dt.datetime(2026, 1, 1 + n, tzinfo=dt.UTC)
    await tenant_db.commit()
    await subscribe(tenant_api, owner, "new")
    left = [device.endpoint.rsplit("/", 1)[1] for device in await devices(tenant_db)]
    assert left == [f"d{n:02d}" for n in range(1, MAX_DEVICES)] + ["new"]


@pytest.mark.parametrize(
    "endpoint",
    [
        "http://fcm.googleapis.com/fcm/send/x",
        "https://169.254.169.254/latest/meta-data",
        "https://localhost/x",
        "https://evil.test/x",
        "https://fcm.googleapis.com.evil.test/x",
        "https://fcm.googleapis.com@evil.test/x",
        "https://user:pw@fcm.googleapis.com/x",
        "https://fcm.googleapis.com:8443/x",
        "https://fcm.googleapis.com:bad/x",
        "https://evilpush.apple.com.test/x",
        "https://evil.test#.push.apple.com",
        "https://evil.test\\.push.apple.com/x",
        "https://evil.test/\n.push.apple.com/x",
        "https://web.push.apple.com/x\r\nHost: evil.test",
        "file:///etc/passwd",
        "",
    ],
)
async def test_only_the_browsers_push_services_are_accepted(
    tenant_api: AsyncClient, owner: Account, endpoint: str
) -> None:
    body = Phone("x").body() | {"endpoint": endpoint}
    response = await tenant_api.post(SUBS, headers=bearer(owner), json=body)
    assert response.status_code == 422, response.text


@pytest.mark.parametrize(
    "endpoint",
    [
        "https://fcm.googleapis.com/fcm/send/abc:def",
        "https://updates.push.services.mozilla.com/wpush/v2/abc",
        "https://wns2-by3p.notify.windows.com/w/?token=abc",
        "https://web.push.apple.com/abc",
    ],
)
def test_every_browser_s_push_service_is_known(endpoint: str) -> None:
    assert is_push_service(endpoint)


@pytest.mark.parametrize(
    "change",
    [
        {"keys": {"p256dh": "AAAA", "auth": b64(b"0" * 16)}},
        {"keys": {"p256dh": b64(b"\x04" + b"\x01" * 64), "auth": b64(b"0" * 16)}},  # Off curve.
        {"keys": Phone("k").keys | {"auth": "AAAA"}},
        {"keys": Phone("k").keys | {"auth": "ñ" * 22}},
        {"user_id": str(uuid.uuid4())},
        {"activate": None},
    ],
)
async def test_broken_subscriptions_are_refused(
    tenant_api: AsyncClient, owner: Account, change: dict[str, Any]
) -> None:
    response = await tenant_api.post(SUBS, headers=bearer(owner), json=Phone("x").body() | change)
    assert response.status_code == 422, response.text


async def test_devices_and_the_key_need_a_signed_in_person(tenant_api: AsyncClient) -> None:
    assert (await tenant_api.get("/api/push/key")).status_code in (401, 403)
    for method in ("POST", "DELETE"):
        response = await tenant_api.request(method, SUBS, json=Phone("x").body())
        assert response.status_code in (401, 403)


async def test_without_keys_the_app_is_told_push_is_off(
    tenant_app: FastAPI, tenant_api: AsyncClient, owner: Account
) -> None:
    got = await tenant_api.get("/api/push/key", headers=bearer(owner))
    assert got.json() == {"public_key": PUBLIC}
    tenant_app.state.settings.vapid_public_key = ""
    got = await tenant_api.get("/api/push/key", headers=bearer(owner))
    assert got.json() == {"public_key": None}
    refused = await tenant_api.post(SUBS, headers=bearer(owner), json=Phone("x").body())
    assert (refused.status_code, refused.json()["detail"]) == (409, "push_off")


# --- On the wire ----------------------------------------------------------------------------


@pytest.fixture
def push_server() -> Any:
    """A push service on this machine: keeps each request, answers `status`."""

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            body = self.rfile.read(int(self.headers["Content-Length"]))
            server.requests.append((self.headers, body))
            self.send_response(server.status)
            self.send_header("Location", "/elsewhere")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, *_: Any) -> None:
            return

    server: Any = HTTPServer(("127.0.0.1", 0), Handler)
    server.requests, server.status = [], 201
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    yield server
    server.shutdown()
    thread.join()
    server.server_close()


def test_a_device_can_read_what_is_sent_and_nothing_else_is_followed(push_server: Any) -> None:
    phone = Phone("x")
    device = PushSubscription(
        endpoint=f"http://127.0.0.1:{push_server.server_port}/send/x", **phone.keys
    )
    post = vapid_post(PRIVATE, "mailto:hola@smartbell.test")

    post(device, json.dumps({"title": "Tienes 1 vaca por parir"}))

    [(headers, body)] = push_server.requests
    assert b"vaca" not in body
    assert phone.open(body) == {"title": "Tienes 1 vaca por parir"}
    assert headers["Content-Encoding"] == "aes128gcm"
    assert int(headers["TTL"]) == 12 * 60 * 60
    assert headers["Authorization"].startswith("vapid ") and PUBLIC in headers["Authorization"]
    token = headers["Authorization"].split("t=")[1].split(",")[0]
    claims = json.loads(vapid.decode(token.split(".")[1]))
    assert claims["sub"] == "mailto:hola@smartbell.test"
    assert claims["aud"] == f"http://127.0.0.1:{push_server.server_port}"

    push_server.status = 410
    with pytest.raises(PushRefused) as refused:
        post(device, "{}")
    assert refused.value.status == 410

    push_server.status = 307
    with pytest.raises(requests.TooManyRedirects):
        post(device, "{}")
    assert len(push_server.requests) == 3


# --- Settings and keys ----------------------------------------------------------------------


def settings_with(**values: Any) -> Settings:
    return Settings(_env_file=None, env="dev", **values)


def test_push_is_off_without_a_working_key_pair(
    schema: AsyncEngine, caplog: pytest.LogCaptureFixture
) -> None:
    sessions = make_sessionmaker(schema)
    keys = {
        "vapid_public_key": PUBLIC,
        "vapid_private_key": PRIVATE,
        "vapid_subject": "mailto:hola@smartbell.test",
    }
    assert push_config(settings_with(), sessions) is None
    assert push_config(settings_with(vapid_public_key=PUBLIC), sessions) is None  # The API's.
    config = push_config(settings_with(**keys, app_base_url=f"{BASE}/"), sessions)
    assert config is not None and config.base_url == BASE
    assert isinstance(config.channel, WebPushChannel)
    assert not caplog.records

    for broken in (
        {"vapid_public_key": vapid.generate()[0]},
        {"vapid_public_key": ""},
        {"vapid_private_key": "nope"},
        {"vapid_subject": ""},
        {"vapid_subject": "hola@smartbell.test"},
    ):
        caplog.clear()
        assert web_push_channel(settings_with(**(keys | broken)), sessions) is None
        assert [r.levelno for r in caplog.records] == [logging.ERROR]
        assert PRIVATE not in caplog.text

    prod = keys | {
        "env": "prod",
        "database_url": "postgresql+asyncpg://x/y",
        "secret_key": "s",
        "firebase_project_id": "smartbell-prod",
    }
    with pytest.raises(ValueError, match="APP_BASE_URL"):
        Settings.model_validate(prod)
    assert Settings.model_validate(prod | {"app_base_url": "https://smartbell.app"})


def test_the_key_maker_writes_a_pair_only_its_owner_can_read(tmp_path: Path) -> None:
    folder = tmp_path / "keys"
    command = [sys.executable, "-m", "smartbell.notifications.vapid", str(folder)]
    made = subprocess.run(command, capture_output=True, text=True, check=True)  # noqa: S603
    public = (folder / "vapid-public-key").read_text()
    private = (folder / "vapid-private-key").read_text()
    assert vapid.public_key_of(private) == public
    assert public in made.stdout and private not in made.stdout
    assert stat.S_IMODE((folder / "vapid-private-key").stat().st_mode) == 0o600
    again = subprocess.run(command, capture_output=True, text=True)  # noqa: S603
    assert again.returncode != 0 and (folder / "vapid-private-key").read_text() == private
