"""Notifications and the daily email digest (docs/roadmap/email-digest.md)."""

import asyncio
import datetime as dt
import email
import email.policy
import logging
import os
import ssl
import uuid
from email.message import EmailMessage
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from smartbell.db import make_sessionmaker
from smartbell.enums import (
    NotificationChannel,
    NotificationStatus,
    Role,
    TaskKind,
    TaskSource,
    TaskStatus,
)
from smartbell.jobs.daily import RUN_AT_HOUR, run_all, start_scheduler
from smartbell.jobs.digest import DIGEST_AT_HOUR, run_digest
from smartbell.models import (
    Membership,
    Notification,
    NotificationPreference,
    Ranch,
    Task,
    User,
)
from smartbell.notifications import channels as base_channels
from smartbell.notifications import digest as digest_module
from smartbell.notifications import unsubscribe
from smartbell.notifications.allowlist import Allowlisted, EmailAllowlist, NotAllowlisted
from smartbell.notifications.channels import FileChannel, Message, mime
from smartbell.notifications.channels.email import ResendChannel, SmtpChannel, email_channel
from smartbell.notifications.digest import MAX_ROWS, DigestConfig, digest_config, send_all
from smartbell.notifications.quota import DEFAULT_LIMITS, Limits
from smartbell.notifications.templates import daily_digest, render
from smartbell.routes.animals import get_today
from smartbell.services.animals import RANCH_TIMEZONE
from smartbell.settings import Settings
from tests.conftest import Account, add_member, sign_up

TODAY = dt.date(2026, 11, 3)
SECRET = "test-secret"  # The tenant app's SECRET_KEY (conftest), which signs unsubscribe links.
BASE = "https://app.smartbell.test"


def day(n: int) -> dt.date:
    return TODAY + dt.timedelta(days=n)


class Outbox:
    """An email channel that keeps what it is given, or fails."""

    kind = NotificationChannel.EMAIL

    def __init__(self, fail: bool = False) -> None:
        self.sent: list[Message] = []
        self.fail = fail

    async def send(self, message: Message) -> None:
        if self.fail:
            raise ConnectionError("smtp down")
        self.sent.append(message)

    def to(self, address: str) -> list[Message]:
        return [message for message in self.sent if message.to == address]


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def name_ranch(db: AsyncSession, ranch_id: uuid.UUID, name: str) -> None:
    ranch = await db.get_one(Ranch, ranch_id)
    ranch.name = name
    await db.commit()


async def new_cow(api: AsyncClient, account: Account, control_id: str, **fields: Any) -> uuid.UUID:
    body = {
        "control_id": control_id,
        "birth_date": "2022-01-15",
        "last_calving_date": "2026-10-01",  # Fresh: no diet-change task of her own.
        "lactation_number": 2,
    } | fields
    response = await api.post("/api/animals", headers=account.headers(), json=body)
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["id"])


async def add_task(
    db: AsyncSession,
    ranch_id: uuid.UUID,
    animal_id: uuid.UUID,
    kind: TaskKind,
    due: dt.date = TODAY,
    *,
    title: str = "Tarea",
    source: TaskSource = TaskSource.AUTOMATIC,
    status: TaskStatus = TaskStatus.OPEN,
) -> None:
    db.add(
        Task(
            ranch_id=ranch_id,
            animal_id=animal_id,
            kind=kind,
            title=title,
            due_date=due,
            source=source,
            status=status,
        )
    )
    await db.commit()


async def digest(
    schema: AsyncEngine, outbox: Outbox, on: dt.date = TODAY, limits: Limits = DEFAULT_LIMITS
) -> Any:
    return await send_all(make_sessionmaker(schema), on, DigestConfig(outbox, BASE, SECRET, limits))


async def two_ranches(
    api: AsyncClient, db: AsyncSession, owner: Account
) -> tuple[Account, dict[str, uuid.UUID]]:
    """The owner's "Rancho Alegre", plus "Rancho Bravo" of another owner where they're a member.
    One cow in heat in Alegre; in Bravo a pregnancy to confirm (overdue) and a dry-off."""
    other = await sign_up(api, "other")
    await name_ranch(db, owner.ranch_id, "Rancho Alegre")
    await name_ranch(db, other.ranch_id, "Rancho Bravo")
    await add_member(db, owner, other.ranch_id, Role.MEDICO)
    cows = {
        "heat": await new_cow(api, owner, "0100"),
        "preg": await new_cow(api, other, "0200"),
        "dry": await new_cow(api, other, "0300"),
    }
    await add_task(db, owner.ranch_id, cows["heat"], TaskKind.HEAT_OBSERVE)
    await add_task(db, other.ranch_id, cows["preg"], TaskKind.PREG_CONFIRM, day(-1))
    await add_task(
        db, other.ranch_id, cows["dry"], TaskKind.DRY_OFF, title="Separar a seca vaca 0300"
    )
    return other, cows


# --- The digest -----------------------------------------------------------------------------


async def test_one_digest_per_person_lists_each_ranchs_pending_tasks(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine, owner: Account
) -> None:
    other, cows = await two_ranches(tenant_api, tenant_db, owner)
    # Not listed: due tomorrow, already done, or made by hand.
    await add_task(tenant_db, owner.ranch_id, cows["heat"], TaskKind.CALVING_OBSERVE, day(1))
    await add_task(
        tenant_db, owner.ranch_id, cows["heat"], TaskKind.HEAT_OBSERVE, status=TaskStatus.DONE
    )
    await add_task(
        tenant_db, owner.ranch_id, cows["heat"], TaskKind.MANUAL, source=TaskSource.MANUAL
    )
    outbox = Outbox()

    run = await digest(schema, outbox)

    assert (run.sent, run.failed) == (2, 0)
    [mine] = outbox.to("owner@example.com")
    assert mine.subject == daily_digest.SUBJECT
    assert "Qué tal owner" in mine.text
    assert "EN CELO\n" in mine.text and "POR CONFIRMAR PREÑEZ\n" in mine.text
    assert "POR PARIR" not in mine.text
    assert f"- vaca 0100 (Rancho Alegre): {BASE}/vacas/{cows['heat']}?rancho={owner.ranch_id}" in (
        mine.text
    )
    assert f"- vaca 0200 (Rancho Bravo): {BASE}/vacas/{cows['preg']}?rancho={other.ranch_id}" in (
        mine.text
    )
    assert "- Separar a seca vaca 0300 (Rancho Bravo)" in mine.text
    assert mine.text.count("\n- ") == 3
    assert f'href="{BASE}/vacas/{cows["heat"]}?rancho={owner.ranch_id}"' in mine.html
    # The other owner only sees Bravo.
    [theirs] = outbox.to("other@example.com")
    assert "Rancho Alegre" not in theirs.text and "vaca 0200" in theirs.text

    rows = (await tenant_db.scalars(select(Notification).order_by(Notification.user_id))).all()
    assert {(r.user_id, r.channel, r.template, r.status) for r in rows} == {
        (owner.user_id, NotificationChannel.EMAIL, "daily_digest", NotificationStatus.SENT),
        (other.user_id, NotificationChannel.EMAIL, "daily_digest", NotificationStatus.SENT),
    }
    assert all(r.sent_at is not None and r.vars["date"] == "2026-11-03" for r in rows)


async def test_people_without_email_get_none(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine, owner: Account
) -> None:
    other, _ = await two_ranches(tenant_api, tenant_db, owner)
    # The owner turns email off for their own ranch only; the other owner for theirs.
    for account, ranch in ((owner, owner.ranch_id), (other, other.ranch_id)):
        response = await tenant_api.put(
            "/api/ranch/notification-preferences",
            headers=account.headers(ranch),
            json={"channels": ["IN_APP"]},
        )
        assert response.status_code == 200, response.text
    outbox = Outbox()

    await digest(schema, outbox)

    assert outbox.to("other@example.com") == []
    [mine] = outbox.to("owner@example.com")  # Still on for Bravo, so only Bravo is listed.
    assert "Rancho Alegre" not in mine.text and "Rancho Bravo" in mine.text

    # Leaving the ranch stops it too.
    membership = await tenant_db.get_one(Membership, (owner.user_id, other.ranch_id))
    await tenant_db.delete(membership)
    await tenant_db.commit()
    outbox = Outbox()
    await digest(schema, outbox, day(1))
    assert outbox.sent == []
    assert (await tenant_db.scalars(select(Notification.user_id))).all() == [owner.user_id]


async def test_no_email_to_an_unconfirmed_address_or_a_member_who_cant_see_animals(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine, owner: Account
) -> None:
    other, _ = await two_ranches(tenant_api, tenant_db, owner)
    # Anyone can sign up with someone else's address: unconfirmed, it gets nothing.
    stranger = await sign_up(tenant_api, "unverified-stranger")
    cow = await new_cow(tenant_api, stranger, "0100")
    await add_task(tenant_db, stranger.ranch_id, cow, TaskKind.HEAT_OBSERVE)
    # A Médico in Bravo whose owner took away ANIMALS_VIEW.
    membership = await tenant_db.get_one(Membership, (owner.user_id, other.ranch_id))
    membership.permissions = [code for code in membership.permissions if code != "ANIMALS_VIEW"]
    await tenant_db.commit()
    outbox = Outbox()

    await digest(schema, outbox)

    assert sorted(message.to for message in outbox.sent) == [
        "other@example.com",
        "owner@example.com",
    ]
    [mine] = outbox.to("owner@example.com")
    assert "Rancho Bravo" not in mine.text and "Rancho Alegre" in mine.text


async def test_a_confirmed_sign_in_marks_the_address_confirmed(
    tenant_api: AsyncClient, tenant_db: AsyncSession
) -> None:
    unconfirmed = await sign_up(tenant_api, "unverified-ana")
    confirmed = await sign_up(tenant_api, "luis")
    assert (await tenant_db.get_one(User, unconfirmed.user_id)).email_verified_at is None
    assert (await tenant_db.get_one(User, confirmed.user_id)).email_verified_at is not None


async def test_nothing_pending_sends_nothing(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    await add_task(tenant_db, owner.ranch_id, cow, TaskKind.HEAT_OBSERVE, day(2))
    outbox = Outbox()

    run = await digest(schema, outbox)

    assert (run.sent, run.empty) == (0, 1)
    assert outbox.sent == []
    assert (await tenant_db.scalars(select(Notification))).all() == []


async def test_a_running_withdrawal_lists_the_animal_as_out_of_production(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine, owner: Account
) -> None:
    heifer = await new_cow(
        tenant_api, owner, "0150", birth_date="2025-01-10", last_calving_date=None,
        lactation_number=0,
    )  # fmt: skip
    # The withdrawal's task is due the day it ends, but she is out of production until then.
    await add_task(tenant_db, owner.ranch_id, heifer, TaskKind.MILK_WITHDRAWAL, day(10))
    await add_task(tenant_db, owner.ranch_id, heifer, TaskKind.HEALTH_FOLLOWUP)
    outbox = Outbox()

    await digest(schema, outbox)

    [mine] = outbox.sent
    assert "ENFERMOS O FUERA DE PRODUCCIÓN\n" in mine.text
    assert mine.text.count("vaquilla 0150") == 1  # Listed once, by her kind.


async def test_a_long_section_is_cut_and_counted(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine, owner: Account
) -> None:
    for n in range(MAX_ROWS + 3):
        cow = await new_cow(tenant_api, owner, f"{n:04d}")
        await add_task(tenant_db, owner.ranch_id, cow, TaskKind.HEAT_OBSERVE)
    outbox = Outbox()

    await digest(schema, outbox)

    [mine] = outbox.sent
    assert mine.text.count("\n- vaca ") == MAX_ROWS
    assert "y 3 más en Smartbell" in mine.text and "y 3 más en Smartbell" in mine.html


async def test_a_second_run_sends_nothing_new_and_a_failed_send_is_retried(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    await add_task(tenant_db, owner.ranch_id, cow, TaskKind.HEAT_OBSERVE)

    down = await digest(schema, Outbox(fail=True))
    assert (down.sent, down.failed) == (0, 1)
    [row] = (await tenant_db.scalars(select(Notification))).all()
    assert (row.status, row.sent_at) == (NotificationStatus.FAILED, None)

    outbox = Outbox()
    assert (await digest(schema, outbox)).sent == 1
    again = await digest(schema, outbox)
    assert (again.sent, again.skipped) == (0, 1)
    assert len(outbox.sent) == 1
    [row] = (
        await tenant_db.scalars(select(Notification).execution_options(populate_existing=True))
    ).all()
    assert row.status is NotificationStatus.SENT

    # The next day is a new digest.
    assert (await digest(schema, outbox, day(1))).sent == 1


async def test_the_digest_job_runs_at_6_after_the_daily_job_and_only_with_email_on(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine, owner: Account
) -> None:
    served = day(-35)
    await new_cow(
        tenant_api,
        owner,
        "0200",
        repro_stage="SERVIDA",
        repro_stage_date=served.isoformat(),
        last_service_date=served.isoformat(),
    )
    sessions = make_sessionmaker(schema)
    await run_all(sessions, dt.datetime.combine(TODAY, dt.time(RUN_AT_HOUR), tzinfo=RANCH_TIMEZONE))
    at_six = dt.datetime.combine(TODAY, dt.time(DIGEST_AT_HOUR), tzinfo=RANCH_TIMEZONE)

    assert await run_digest(sessions, None, at_six) is None  # Email off: nothing sent or logged.
    assert (await tenant_db.scalars(select(Notification))).all() == []

    outbox = Outbox()
    run = await run_digest(sessions, DigestConfig(outbox, BASE, SECRET), at_six)
    assert run is not None and run.sent == 1
    [mine] = outbox.sent
    assert "POR CONFIRMAR PREÑEZ\n" in mine.text and "- vaca 0200 (Mi rancho)" in mine.text


async def test_the_scheduler_runs_the_digest_an_hour_after_the_daily_job(
    schema: AsyncEngine,
) -> None:
    scheduler = start_scheduler(make_sessionmaker(schema))
    try:
        hours = {
            job_id: scheduler.get_job(job_id).next_run_time.astimezone(RANCH_TIMEZONE).hour
            for job_id in ("daily-alerts", "daily-digest")
        }
        assert hours == {"daily-alerts": RUN_AT_HOUR, "daily-digest": DIGEST_AT_HOUR}
        assert DIGEST_AT_HOUR == 6
    finally:
        scheduler.shutdown(wait=False)


# --- The send-volume guard ------------------------------------------------------------------


async def people_with_pending_tasks(
    api: AsyncClient, db: AsyncSession, count: int, due: dt.date = TODAY
) -> list[Account]:
    accounts = []
    for n in range(count):
        account = await sign_up(api, f"farmer{n}")
        cow = await new_cow(api, account, "0100")
        await add_task(db, account.ranch_id, cow, TaskKind.HEAT_OBSERVE, due)
        accounts.append(account)
    return accounts


async def test_at_the_daily_cap_the_rest_of_the_day_is_skipped_and_reported(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await people_with_pending_tasks(tenant_api, tenant_db, 5)
    outbox = Outbox()
    caplog.set_level(logging.INFO, logger="smartbell.notifications")

    run = await digest(schema, outbox, limits=Limits(daily=3, monthly=3000))

    assert (run.sent, run.capped) == (3, 2)
    assert len(outbox.sent) == 3
    assert len((await tenant_db.scalars(select(Notification))).all()) == 3  # Not queued.
    errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
    assert errors == [
        "daily digest for 2026-11-03: email cap reached (email usage: 3/3 today, "
        "3/3000 this month (UTC)), 2 digests not sent today"
    ]
    warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
    assert warnings == ["email usage: 3/3 today, 3/3000 this month (UTC): 80% of a limit reached"]

    # The same day again: those sent are skipped, the others still capped.
    caplog.clear()
    again = await digest(schema, Outbox(), limits=Limits(daily=3, monthly=3000))
    assert (again.sent, again.skipped, again.capped) == (0, 3, 2)
    assert "email usage: 3/3 today, 3/3000 this month (UTC): 80% of a limit reached" in [
        r.getMessage() for r in caplog.records if r.levelno == logging.WARNING
    ]


async def test_the_monthly_cap_counts_the_whole_month(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine
) -> None:
    await people_with_pending_tasks(tenant_api, tenant_db, 2, day(-1))
    limits = Limits(daily=100, monthly=3)
    assert (await digest(schema, Outbox(), day(-1), limits)).sent == 2
    # An earlier day of the month: older rows count against the month (by the real UTC clock).
    old = dt.datetime.now(dt.UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    for row in (await tenant_db.scalars(select(Notification))).all():
        row.created_at = old
    await tenant_db.commit()

    run = await digest(schema, Outbox(), TODAY, limits)

    assert (run.sent, run.capped) == (1, 1)


async def test_the_usage_line_is_logged_every_run(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await people_with_pending_tasks(tenant_api, tenant_db, 1)
    caplog.set_level(logging.INFO, logger="smartbell.notifications")

    await digest(schema, Outbox())

    messages = [r.getMessage() for r in caplog.records]
    assert "email usage: 0/100 today, 0/3000 this month (UTC)" in messages
    assert any(m.endswith("email usage: 1/100 today, 1/3000 this month (UTC)") for m in messages)
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING]


# --- Preferences ----------------------------------------------------------------------------

PREFS = "/api/ranch/notification-preferences"


async def test_preferences_default_to_email_on_and_are_per_user_and_ranch(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    other = await sign_up(tenant_api, "other")
    await add_member(tenant_db, owner, other.ranch_id, Role.MEDICO)

    got = await tenant_api.get(PREFS, headers=owner.headers())
    assert got.status_code == 200
    assert got.json() == {
        "channels": ["IN_APP", "EMAIL"],
        "available": ["IN_APP", "EMAIL", "WEB_PUSH"],
    }

    put = await tenant_api.put(PREFS, headers=owner.headers(), json={"channels": ["IN_APP"]})
    assert put.json()["channels"] == ["IN_APP"]
    put = await tenant_api.put(
        PREFS, headers=owner.headers(), json={"channels": ["EMAIL", "IN_APP", "EMAIL"]}
    )
    assert put.json()["channels"] == ["IN_APP", "EMAIL"]
    await tenant_api.put(PREFS, headers=owner.headers(), json={"channels": ["EMAIL"]})

    async def channels(account: Account, ranch: uuid.UUID) -> list[str]:
        response = await tenant_api.get(PREFS, headers=account.headers(ranch))
        assert response.status_code == 200
        return list(response.json()["channels"])

    assert await channels(owner, owner.ranch_id) == ["EMAIL"]
    assert await channels(owner, other.ranch_id) == ["IN_APP", "EMAIL"]
    assert await channels(other, other.ranch_id) == ["IN_APP", "EMAIL"]


@pytest.mark.parametrize(
    "body",
    [
        {"channels": []},
        {"channels": ["SMS"]},
        {"channels": ["IN_APP", "WHATSAPP"]},
        {"channels": ["NOPE"]},
        {"channels": ["EMAIL"], "user_id": str(uuid.uuid4())},
        {},
    ],
)
async def test_preferences_refuse_channels_not_offered(
    tenant_api: AsyncClient, owner: Account, body: dict[str, Any]
) -> None:
    response = await tenant_api.put(PREFS, headers=owner.headers(), json=body)
    assert response.status_code == 422, response.text


async def test_preferences_need_a_membership_of_the_ranch(
    tenant_api: AsyncClient, owner: Account
) -> None:
    other = await sign_up(tenant_api, "other")
    for method in ("GET", "PUT"):
        response = await tenant_api.request(
            method, PREFS, headers=owner.headers(other.ranch_id), json={"channels": ["IN_APP"]}
        )
        assert response.status_code == 403
    response = await tenant_api.get(PREFS, headers={"Authorization": f"Bearer {owner.uid}"})
    assert response.status_code == 400
    got = await tenant_api.get(PREFS, headers=other.headers())
    assert got.json()["channels"] == ["IN_APP", "EMAIL"]


# --- The template ---------------------------------------------------------------------------


def sample_vars(name: str = "Ana", ranch: str = "Rancho Alegre") -> dict[str, Any]:
    link = f"{BASE}/vacas/{uuid.UUID(int=1)}?rancho={uuid.UUID(int=2)}"
    rows = {
        "ENFERMOS": [("vaca 0100", ranch), ("vaquilla 0150", "Rancho Bravo")],
        "EN_CELO": [("vaca 0200", ranch)],
        "CONFIRMAR_PRENEZ": [("vaca 0300", "Rancho Bravo")],
        "POR_PARIR": [("vaca 0400", ranch)],
        "OTRAS": [("Separar a seca vaca 0500", ranch)],
    }
    return {
        "user_name": name,
        "date": "2026-11-03",
        "app_url": f"{BASE}/",
        "unsubscribe_url": f"{BASE}/api/notifications/unsubscribe?token=t",
        "sections": [
            {"key": key, "rows": [{"label": a, "ranch": r, "link": link} for a, r in found]}
            for key, found in rows.items()
        ],
    }


def test_the_digest_renders_every_section_and_writes_a_preview(tmp_path: Path) -> None:
    rendered = render("daily_digest", sample_vars())
    titles = [title for title, _, _ in daily_digest.SECTIONS.values()]
    for title in titles:
        assert title in rendered.html and title.upper() in rendered.text
    assert "Te invito a revisar tus ranchos" in rendered.html
    assert "Ir a Smartbell" in rendered.html and f'href="{BASE}/"' in rendered.html
    assert "Dejar de recibir estos correos" in rendered.html
    # The preview the founder compares with Figma W 816-1866 (the one human acceptance item).
    folder = Path(os.environ.get("DIGEST_PREVIEW_DIR") or tmp_path)
    folder.mkdir(parents=True, exist_ok=True)
    preview = folder / "daily_digest.html"
    preview.write_text(rendered.html, encoding="utf-8")
    assert preview.read_text(encoding="utf-8").startswith("<!DOCTYPE html>")


def test_the_digest_escapes_what_people_typed() -> None:
    rendered = render("daily_digest", sample_vars('<img src=x onerror="x()">', "<b>R</b>"))
    assert "<img" not in rendered.html and "<b>R</b>" not in rendered.html
    assert "&lt;img src=x onerror=&quot;x()&quot;&gt;" in rendered.html


# --- Channels -------------------------------------------------------------------------------

MESSAGE = Message(
    "ana@example.com", "Asunto ñ", "<p>Hola</p>", "Hola", idempotency_key="notification-1"
)


def test_a_long_unsubscribe_header_stays_a_plain_url() -> None:
    url = f"{BASE}/api/notifications/unsubscribe?token={'a' * 32}.{'b' * 64}"
    message = Message(
        "ana@example.com", "s", "<p>x</p>", "x", headers={"List-Unsubscribe": f"<{url}>"}
    )
    raw = bytes(mime(message, "Smartbell <alertas@smartbell.farm>"))
    assert f"List-Unsubscribe: <{url}>\r\n".encode() in raw
    assert b"=?utf-8?" not in raw.split(b"\r\n\r\n")[0]


def test_emails_refuse_header_injection() -> None:
    for bad in (
        Message("ana@example.com\r\nBcc: x@evil.test", "s", "", ""),
        Message("ana@example.com", "s\nBcc: x@evil.test", "", ""),
        Message("ana@example.com", "s", "", "", headers={"X-A": "1\r\nBcc: x@evil.test"}),
    ):
        with pytest.raises(ValueError):
            mime(bad, "SmartBell <a@b.test>")


async def test_the_file_channel_writes_an_eml_and_an_html(tmp_path: Path) -> None:
    await FileChannel(tmp_path, "SmartBell <alertas@smartbell.test>").send(MESSAGE)
    [eml, html] = await asyncio.to_thread(lambda: sorted(tmp_path.iterdir()))
    assert (eml.suffix, html.suffix) == (".eml", ".html")
    parsed = email.message_from_bytes(eml.read_bytes(), policy=email.policy.default)
    assert (parsed["To"], parsed["Subject"]) == ("ana@example.com", "Asunto ñ")
    assert html.read_text() == "<p>Hola</p>"


async def test_the_smtp_channel_sends_a_multipart_email(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[Any] = []

    class FakeSmtp:
        def __init__(self, host: str, port: int, timeout: float) -> None:
            calls.append(("connect", host, port))

        def __enter__(self) -> "FakeSmtp":
            return self

        def __exit__(self, *exc: object) -> None:
            calls.append(("quit",))

        def starttls(self, context: ssl.SSLContext) -> None:
            assert context.verify_mode is ssl.CERT_REQUIRED and context.check_hostname
            calls.append(("starttls",))

        def login(self, user: str, password: str) -> None:
            calls.append(("login", user, password))

        def send_message(self, message: EmailMessage) -> None:
            calls.append(("send", message["To"], message.get_content_type()))

    monkeypatch.setattr("smtplib.SMTP", FakeSmtp)
    channel = SmtpChannel("mail.test", 587, "SmartBell <a@b.test>", username="u", password="p")
    await channel.send(MESSAGE)
    assert calls == [
        ("connect", "mail.test", 587),
        ("starttls",),
        ("login", "u", "p"),
        ("send", "ana@example.com", "multipart/alternative"),
        ("quit",),
    ]

    calls.clear()
    await SmtpChannel("localhost", 1025, "a@b.test", starttls=False).send(MESSAGE)
    assert [call[0] for call in calls] == ["connect", "send", "quit"]


async def test_the_resend_channel_posts_the_email_and_raises_on_errors() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200 if len(seen) == 1 else 422, json={"id": "x"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        channel = ResendChannel(
            "re_test", "SmartBell <a@b.test>", api_url=BASE, client=client, sleep=no_sleep
        )
        await channel.send(MESSAGE)
        with pytest.raises(httpx.HTTPStatusError):
            await channel.send(MESSAGE)
    request = seen[0]
    assert str(request.url) == f"{BASE}/emails"
    assert request.headers["Idempotency-Key"] == "notification-1"
    assert request.headers["Authorization"] == "Bearer re_test"
    body = httpx.Response(200, content=request.content).json()
    assert body == {
        "from": "SmartBell <a@b.test>",
        "to": ["ana@example.com"],
        "subject": "Asunto ñ",
        "html": "<p>Hola</p>",
        "text": "Hola",
    }


async def no_sleep(seconds: float) -> None:
    return None


async def test_the_resend_channel_paces_calls_and_retries_rate_limits_and_outages() -> None:
    answers = iter([429, 503, 200, 500, 500, 500, 500])
    waits: list[float] = []

    async def sleep(seconds: float) -> None:
        waits.append(round(seconds, 1))

    def handler(request: httpx.Request) -> httpx.Response:
        status = next(answers)
        headers = {"retry-after": "3"} if status == 429 else {}
        return httpx.Response(status, json={}, headers=headers)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        channel = ResendChannel("re_x", "a@b.test", api_url=BASE, client=client, sleep=sleep)
        await channel.send(MESSAGE)  # 429, 503, then sent.
        retry_waits = [w for w in waits if w >= 1]
        assert retry_waits == [3.0, 2.0]  # Retry-After first, then backoff 2**1.
        with pytest.raises(httpx.HTTPStatusError):
            await channel.send(MESSAGE)  # Four 500s: gives up.
    assert all(w <= ResendChannel.MAX_WAIT for w in waits)


def settings_with(**values: Any) -> Settings:
    return Settings(_env_file=None, env="dev", **values)


def test_email_is_off_until_a_provider_is_set() -> None:
    assert email_channel(settings_with()) is None
    assert digest_config(settings_with()) is None
    assert isinstance(
        email_channel(settings_with(email_provider="console")), base_channels.ConsoleChannel
    )
    assert isinstance(email_channel(settings_with(email_provider="file")), FileChannel)
    smtp = email_channel(settings_with(email_provider="smtp", smtp_host="localhost"))
    assert isinstance(smtp, SmtpChannel)
    resend = email_channel(settings_with(email_provider="resend", resend_api_key="re_x"))
    assert isinstance(resend, ResendChannel)
    config = digest_config(
        settings_with(email_provider="console", app_base_url=f"{BASE}/", email_daily_limit=7)
    )
    assert config is not None and config.base_url == BASE
    assert config.limits == Limits(daily=7, monthly=3000)
    assert config.secret == "dev-only-insecure-secret-key"
    assert settings_with().email_from == "Smartbell <alertas@smartbell.farm>"
    with pytest.raises(ValueError, match="SMTP_HOST"):
        settings_with(email_provider="smtp")
    with pytest.raises(ValueError, match="RESEND_API_KEY"):
        settings_with(email_provider="resend")
    prod: dict[str, Any] = {
        "env": "prod",
        "database_url": "postgresql+asyncpg://x/y",
        "secret_key": "s",
        "firebase_project_id": "smartbell-prod",
        "email_provider": "resend",
        "resend_api_key": "re_x",
    }
    with pytest.raises(ValueError, match="APP_BASE_URL"):
        Settings.model_validate(prod)
    assert Settings.model_validate(prod | {"app_base_url": "https://smartbell.farm"})


# --- EMAIL_ALLOWLIST ------------------------------------------------------------------------


async def test_with_an_allowlist_only_listed_addresses_get_email_and_the_rest_leave_no_row(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine, owner: Account
) -> None:
    other, _ = await two_ranches(tenant_api, tenant_db, owner)
    outbox = Outbox()
    allowlisted = Allowlisted(outbox, EmailAllowlist.parse(["Other@Example.com"]))
    config = DigestConfig(allowlisted, BASE, SECRET)

    run = await send_all(make_sessionmaker(schema), TODAY, config)

    assert (run.sent, run.skipped, run.failed) == (1, 1, 0)
    assert [message.to for message in outbox.sent] == ["other@example.com"]
    rows = (await tenant_db.scalars(select(Notification))).all()
    assert [(row.user_id, row.status) for row in rows] == [(other.user_id, NotificationStatus.SENT)]


@pytest.mark.parametrize(
    ("entries", "address", "allowed"),
    [
        (["ana@gmail.com"], "Ana@Gmail.com", True),
        (["ana@gmail.com"], "luis@gmail.com", False),
        (["smartbell.farm"], "luis@smartbell.farm", True),
        (["@smartbell.farm"], "luis@SMARTBELL.farm", True),
        (["smartbell.farm"], "luis@mail.smartbell.farm", False),
        (["smartbell.farm"], "luis@notsmartbell.farm", False),
        (["smartbell.farm"], "smartbell.farm@gmail.com", False),
        ([], "ana@gmail.com", False),
        # Never a string naming several people, or anything that isn't one plain address.
        (["smartbell.farm"], "cliente@gmail.com, luis@smartbell.farm", False),
        (["smartbell.farm"], "cliente@gmail.com luis@smartbell.farm", False),
        (["smartbell.farm"], "cliente@gmail.com;luis@smartbell.farm", False),
        (["smartbell.farm"], "Cliente <cliente@gmail.com>, <luis@smartbell.farm>", False),
        (["smartbell.farm"], "cliente@gmail.com@smartbell.farm", False),
        (["smartbell.farm"], "smartbell.farm", False),
        (["smartbell.farm"], "@smartbell.farm", False),
    ],
)
def test_the_allowlist_matches_addresses_and_exact_domains(
    entries: list[str], address: str, allowed: bool
) -> None:
    assert EmailAllowlist.parse(entries).allows(address) is allowed


@pytest.mark.parametrize("entry", ["@", "ana@", "a@b@c.com", "ana @gmail.com"])
def test_the_allowlist_refuses_an_entry_that_is_no_address_or_domain(entry: str) -> None:
    with pytest.raises(ValueError, match="EMAIL_ALLOWLIST"):
        settings_with(email_allowlist=entry)


async def test_the_email_channel_is_held_to_the_allowlist_when_one_is_set() -> None:
    assert isinstance(
        email_channel(settings_with(email_provider="console")), base_channels.ConsoleChannel
    )
    held = email_channel(
        settings_with(email_provider="console", email_allowlist=" smartbell.farm, ana@gmail.com")
    )
    assert isinstance(held, Allowlisted)
    assert held.kind is NotificationChannel.EMAIL
    assert held.allows("ana@gmail.com") and held.allows("luis@smartbell.farm")
    assert not held.allows("cliente@gmail.com")

    outbox = Outbox()
    direct = Allowlisted(outbox, EmailAllowlist.parse(["smartbell.farm"]))
    await direct.send(Message("luis@smartbell.farm", "s", "<p>h</p>", "t"))
    with pytest.raises(NotAllowlisted):
        await direct.send(Message("cliente@gmail.com", "s", "<p>h</p>", "t"))
    assert [message.to for message in outbox.sent] == ["luis@smartbell.farm"]


# --- Unsubscribe -----------------------------------------------------------------------------

UNSUBSCRIBE = "/api/notifications/unsubscribe"


async def test_every_digest_carries_a_signed_one_click_unsubscribe(
    tenant_api: AsyncClient, tenant_db: AsyncSession, schema: AsyncEngine, owner: Account
) -> None:
    other, _ = await two_ranches(tenant_api, tenant_db, owner)
    outbox = Outbox()
    await digest(schema, outbox)
    [mine] = outbox.to("owner@example.com")
    link = unsubscribe.link(BASE, owner.user_id, SECRET)
    assert mine.headers == {
        "List-Unsubscribe": f"<{link}>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    }
    assert link in mine.text and f'href="{link}"' in mine.html
    assert mine.idempotency_key and mine.idempotency_key.startswith("notification-")
    token = link.split("token=")[1]

    # Opening the link (or a mail scanner doing so) only shows the button.
    page = await tenant_api.get(UNSUBSCRIBE, params={"token": token})
    assert page.status_code == 200 and 'method="post"' in page.text
    assert (await tenant_db.scalars(select(NotificationPreference))).all() == []

    # The button, or a mail client's one-click POST: email off in both ranches, in-app kept.
    done = await tenant_api.post(
        UNSUBSCRIBE, params={"token": token}, data={"List-Unsubscribe": "One-Click"}
    )
    assert done.status_code == 200 and "Listo" in done.text
    for ranch in (owner.ranch_id, other.ranch_id):
        got = await tenant_api.get(PREFS, headers=owner.headers(ranch))
        assert got.json()["channels"] == ["IN_APP"]
    assert (await tenant_api.post(UNSUBSCRIBE, params={"token": token})).status_code == 200

    outbox = Outbox()
    await digest(schema, outbox, day(1))
    assert outbox.to("owner@example.com") == []
    assert len(outbox.to("other@example.com")) == 1  # Only the owner left.


@pytest.mark.parametrize("method", ["GET", "POST"])
async def test_unsubscribe_refuses_forged_or_broken_tokens(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, method: str
) -> None:
    victim = owner.user_id
    forged = [
        "",
        "nope",
        f"{victim.hex}",
        f"{victim.hex}.{'0' * 64}",
        unsubscribe.make_token(victim, "another-secret"),
        f"{uuid.uuid4().hex}.{unsubscribe.make_token(victim, SECRET).split('.')[1]}",
    ]
    for token in forged:
        response = await tenant_api.request(method, UNSUBSCRIBE, params={"token": token})
        assert response.status_code == 400, token
        assert "Enlace no válido" in response.text
    assert (await tenant_db.scalars(select(NotificationPreference))).all() == []


def test_the_send_order_changes_every_day() -> None:
    people = [uuid.UUID(int=n) for n in range(1, 6)]
    firsts = {
        min(people, key=lambda person: digest_module._turn(day(n), person)) for n in range(30)
    }
    assert len(firsts) > 1  # Nobody is always last in line for a capped day.
    order = sorted(people, key=lambda person: digest_module._turn(TODAY, person))
    assert order == sorted(people, key=lambda person: digest_module._turn(TODAY, person))
