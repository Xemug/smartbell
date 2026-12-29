"""Transferring a SINIIGA whose seller hasn't recorded the sale (`siniiga-transfer`)."""

import asyncio
import datetime as dt
import uuid
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient, Response
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from smartbell.db import make_sessionmaker
from smartbell.enums import (
    AnimalStatus,
    EventType,
    NotificationChannel,
    RemovalReason,
    Role,
    SiniigaTransferStatus,
    TaskKind,
    TaskStatus,
)
from smartbell.jobs import digest
from smartbell.jobs.daily import run_all, start_scheduler
from smartbell.jobs.digest import run_digest
from smartbell.models import Animal, Event, HistoryEntry, Ranch, SiniigaTransferRequest, Task, User
from smartbell.notifications.channels import Message
from smartbell.notifications.digest import DigestConfig
from smartbell.notifications.templates import siniiga_escalated
from smartbell.routes.animals import get_today
from smartbell.security.permissions import Permission
from smartbell.security.ranch import RanchContext
from smartbell.services import siniiga_transfers
from smartbell.services.animals import RANCH_TIMEZONE
from smartbell.settings import get_settings
from tests.conftest import Account, add_member, sign_up

TODAY = dt.date(2026, 11, 3)
BIRTH = "2022-01-15"
NUMBER = "1412345678"
STORED = "MX-00-14-1234-5678"
SOLD_ON = "2026-10-20"
# Everything that names the seller. None of it may reach the buyer.
SELLER_RANCH, SELLER_COW = "Rancho Vendedor Secreto", "Lucera77"
Status = SiniigaTransferStatus


class Outbox:
    kind = NotificationChannel.EMAIL

    def __init__(self) -> None:
        self.sent: list[Message] = []

    async def send(self, message: Message) -> None:
        self.sent.append(message)


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


async def _named(db: AsyncSession, account: Account, name: str) -> Account:
    await db.execute(update(Ranch).where(Ranch.id == account.ranch_id).values(name=name))
    await db.commit()
    return account


@pytest.fixture
async def seller(tenant_api: AsyncClient, tenant_db: AsyncSession) -> Account:
    return await _named(tenant_db, await sign_up(tenant_api, "seller-uid"), SELLER_RANCH)


@pytest.fixture
async def buyer(tenant_api: AsyncClient, tenant_db: AsyncSession) -> Account:
    return await _named(tenant_db, await sign_up(tenant_api, "buyer-uid"), "El Comprador")


async def add_cow(api: AsyncClient, who: Account, control_id: str, **fields: Any) -> str:
    body = {"control_id": control_id, "birth_date": BIRTH, **fields}
    response = await api.post("/api/animals", headers=who.headers(), json=body)
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


@pytest.fixture
async def held(tenant_api: AsyncClient, seller: Account) -> str:
    return await add_cow(tenant_api, seller, SELLER_COW, siniiga=NUMBER)


async def ask(api: AsyncClient, who: Account, **fields: Any) -> Response:
    body: dict[str, Any] = {"siniiga": NUMBER, "sale_date": SOLD_ON, "note": "Lote de octubre"}
    if "animal_id" not in fields:
        body["animal"] = {"control_id": "Nueva", "birth_date": BIRTH}
    return await api.post("/api/siniiga-transfers", headers=who.headers(), json=body | fields)


async def asked(api: AsyncClient, who: Account, **fields: Any) -> dict[str, Any]:
    response = await ask(api, who, **fields)
    assert response.status_code == 201, response.text
    result: dict[str, Any] = response.json()
    return result


async def answer(
    api: AsyncClient, who: Account, request_id: str, verb: str, **body: Any
) -> Response:
    return await api.post(
        f"/api/siniiga-transfers/{request_id}/{verb}", headers=who.headers(), json=body
    )


async def tasks_of(db: AsyncSession, kind: TaskKind) -> list[Task]:
    db.expire_all()
    return list(await db.scalars(select(Task).where(Task.kind == kind).order_by(Task.created_at)))


async def news(db: AsyncSession) -> Task:
    """The one open task telling the buyer how it went."""
    rows = await tasks_of(db, TaskKind.SINIIGA_TRANSFER_UPDATE)
    [row] = [row for row in rows if row.status is TaskStatus.OPEN]
    return row


async def animal(db: AsyncSession, animal_id: str) -> Animal:
    db.expire_all()
    return await db.get_one(Animal, uuid.UUID(animal_id))


async def the_request(db: AsyncSession) -> SiniigaTransferRequest:
    db.expire_all()
    return (await db.scalars(select(SiniigaTransferRequest))).one()


def error(response: Response) -> tuple[int, list[str], str]:
    [detail] = response.json()["detail"]
    return response.status_code, detail["loc"], detail["type"]


# --- When it is offered --------------------------------------------------------------------------


async def refusal(api: AsyncClient, who: Account, **fields: Any) -> dict[str, Any]:
    body = {"control_id": "X", "birth_date": BIRTH, "siniiga": NUMBER, **fields}
    response = await api.post("/api/animals", headers=who.headers(), json=body)
    assert response.status_code == 409, response.text
    [detail] = response.json()["detail"]
    result: dict[str, Any] = detail
    return result


async def test_a_number_active_in_another_ranch_offers_a_request(
    tenant_api: AsyncClient, held: str, buyer: Account
) -> None:
    detail = await refusal(tenant_api, buyer)
    assert detail["type"] == "siniiga_taken"
    assert detail["ctx"] == {"transfer": "available"}

    mine = await add_cow(tenant_api, buyer, "Mia")
    edit = await tenant_api.patch(
        f"/api/animals/{mine}", headers=buyer.headers(), json={"siniiga": NUMBER}
    )
    assert edit.json()["detail"][0]["ctx"] == {"transfer": "available"}


async def test_a_number_on_my_own_ranch_offers_none(
    tenant_api: AsyncClient, held: str, seller: Account
) -> None:
    assert "ctx" not in await refusal(tenant_api, seller)
    assert error(await ask(tenant_api, seller)) == (409, ["body", "siniiga"], "siniiga_taken")


@pytest.mark.parametrize("reason", ["MUERTE", "VENTA_RASTRO"])
async def test_a_retired_number_offers_none(
    tenant_api: AsyncClient, held: str, seller: Account, buyer: Account, reason: str
) -> None:
    await tenant_api.post(
        f"/api/animals/{held}/removal", headers=seller.headers(), json={"reason": reason}
    )
    assert "ctx" not in await refusal(tenant_api, buyer)
    assert error(await ask(tenant_api, buyer)) == (409, ["body", "siniiga"], "siniiga_taken")


# --- Asking --------------------------------------------------------------------------------------


async def test_asking_saves_the_animal_and_opens_one_task_for_the_owner(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, seller: Account, buyer: Account
) -> None:
    body = await asked(tenant_api, buyer)

    assert body["request"]["status"] == "PENDING"
    assert (await animal(tenant_db, body["animal"]["id"])).siniiga is None
    [task] = await tasks_of(tenant_db, TaskKind.SINIIGA_TRANSFER)
    assert task.ranch_id == seller.ranch_id
    assert task.assignee_user_id == seller.user_id
    assert task.animal_id == uuid.UUID(held)
    assert "Comprador" not in task.title  # Other members could open the task by its id.


async def test_an_animal_already_registered_can_ask(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, seller: Account, buyer: Account
) -> None:
    mine = await add_cow(tenant_api, buyer, "Mia")
    body = await asked(tenant_api, buyer, animal_id=mine)
    assert body["animal"] is None and body["request"]["animal_id"] == mine

    await answer(tenant_api, seller, body["request"]["id"], "confirm")
    assert (await animal(tenant_db, mine)).siniiga == STORED


async def test_another_ranchs_animal_cannot_be_named(
    tenant_api: AsyncClient, held: str, buyer: Account
) -> None:
    assert (await ask(tenant_api, buyer, animal_id=held)).status_code == 404


async def test_the_sale_date_is_required_and_checked(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, buyer: Account
) -> None:
    missing = await ask(tenant_api, buyer, sale_date=None)
    future = await ask(tenant_api, buyer, sale_date="2026-11-04")
    unborn = await ask(tenant_api, buyer, sale_date="2022-01-14")

    assert missing.status_code == 422
    assert error(future) == (422, ["body", "sale_date"], "date_in_future")
    assert error(unborn) == (422, ["body", "sale_date"], "date_before_birth")
    # Nothing was saved, not even the animal.
    assert await tenant_db.scalar(select(Animal).where(Animal.control_id == "Nueva")) is None


async def test_a_refusal_about_the_new_animal_says_so(
    tenant_api: AsyncClient, held: str, buyer: Account
) -> None:
    await add_cow(tenant_api, buyer, "Nueva")
    response = await ask(tenant_api, buyer)
    assert error(response) == (409, ["body", "animal", "control_id"], "control_id_taken")


async def test_a_second_open_request_is_refused_from_any_ranch(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, buyer: Account
) -> None:
    await asked(tenant_api, buyer)
    other = await _named(tenant_db, await sign_up(tenant_api, "other"), "Otro")
    again = {"control_id": "Otra", "birth_date": BIRTH}

    for who in (buyer, other):
        response = await ask(tenant_api, who, animal=again)
        assert error(response) == (409, ["body", "siniiga"], "transfer_open")
    assert len(await tasks_of(tenant_db, TaskKind.SINIIGA_TRANSFER)) == 1


async def test_the_per_ranch_limit(
    tenant_api: AsyncClient, seller: Account, buyer: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(siniiga_transfers, "MAX_REQUESTS", 1)
    second = "1487654321"
    await add_cow(tenant_api, seller, "A", siniiga=NUMBER)
    await add_cow(tenant_api, seller, "B", siniiga=second)
    first = await asked(tenant_api, buyer)
    await answer(tenant_api, seller, first["request"]["id"], "decline")  # Closed ones count too.

    response = await ask(
        tenant_api, buyer, siniiga=second, animal={"control_id": "N2", "birth_date": BIRTH}
    )
    assert error(response) == (409, ["body", "siniiga"], "transfer_limit")


async def test_registering_needs_the_same_permissions_as_the_animal_form(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, buyer: Account
) -> None:
    feeder = await sign_up(tenant_api, "nutriologo")
    tech = await sign_up(tenant_api, "tecnico")
    await add_member(tenant_db, feeder, buyer.ranch_id, Role.NUTRIOLOGO)
    await add_member(tenant_db, tech, buyer.ranch_id, Role.TECNICO_CAMPO)
    dam = await add_cow(tenant_api, buyer, "Madre")
    body = {
        "siniiga": NUMBER,
        "sale_date": SOLD_ON,
        "animal": {"control_id": "N", "birth_date": "2026-01-15"},
    }
    sold_dam = body | {
        "animal": {
            "control_id": "N",
            "birth_date": "2026-01-15",
            "dam_id": dam,
            "dam_status": "VENDIDA_RASTRO",
        }
    }
    for who, sent in ((feeder, body), (tech, sold_dam)):
        response = await tenant_api.post(
            "/api/siniiga-transfers", headers=who.headers(buyer.ranch_id), json=sent
        )
        assert response.status_code == 403


async def test_a_ranch_never_named_is_named_with_the_request(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, seller: Account
) -> None:
    new = await sign_up(tenant_api, "new")  # Its ranch is "Mi rancho".
    for sent in ({}, {"ranch_name": "  "}, {"ranch_name": " mi RANCHO "}):
        response = await ask(tenant_api, new, **sent)
        assert (response.status_code, response.json()["detail"][0]["loc"]) == (
            422,
            ["body", "ranch_name"],
        )

    await asked(tenant_api, new, ranch_name=" Los Encinos ")

    ranch = await tenant_db.get_one(Ranch, new.ranch_id, populate_existing=True)
    assert ranch.name == "Los Encinos"
    listed = await tenant_api.get("/api/siniiga-transfers", headers=seller.headers())
    assert listed.json()[0]["ranch_name"] == "Los Encinos"


async def test_a_ranch_with_its_own_name_keeps_it(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, buyer: Account
) -> None:
    await asked(tenant_api, buyer, ranch_name="Otro")
    ranch = await tenant_db.get_one(Ranch, buyer.ranch_id, populate_existing=True)
    assert ranch.name == "El Comprador"


async def test_who_cannot_name_the_ranch_still_asks_and_the_seller_sees_no_name(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, seller: Account
) -> None:
    new = await sign_up(tenant_api, "new")
    tech = await sign_up(tenant_api, "tecnico")
    await add_member(tenant_db, tech, new.ranch_id, Role.TECNICO_CAMPO)
    response = await tenant_api.post(
        "/api/siniiga-transfers",
        headers=tech.headers(new.ranch_id),
        json={
            "siniiga": NUMBER,
            "sale_date": SOLD_ON,
            "ranch_name": "No me toca",
            "animal": {"control_id": "Nueva", "birth_date": BIRTH},
        },
    )
    assert response.status_code == 201, response.text
    ranch = await tenant_db.get_one(Ranch, new.ranch_id, populate_existing=True)
    assert ranch.name == "Mi rancho"
    listed = await tenant_api.get("/api/siniiga-transfers", headers=seller.headers())
    assert listed.json()[0]["ranch_name"] is None


# --- Answering -----------------------------------------------------------------------------------


async def test_the_owner_sees_only_the_ranch_name_date_and_note(
    tenant_api: AsyncClient, held: str, seller: Account, buyer: Account
) -> None:
    body = await asked(tenant_api, buyer)
    listed = await tenant_api.get("/api/siniiga-transfers", headers=seller.headers())

    assert listed.json() == [
        {
            "id": body["request"]["id"],
            "ranch_name": "El Comprador",
            "sale_date": SOLD_ON,
            "note": "Lote de octubre",
            "animal_id": held,
            "animal_control_id": SELLER_COW,
            "animal_kind": "VACA",
            "siniiga": STORED,
        }
    ]


async def test_only_the_holding_ranchs_owner_can_answer(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, seller: Account, buyer: Account
) -> None:
    request_id = (await asked(tenant_api, buyer))["request"]["id"]
    admin = await sign_up(tenant_api, "admin")
    await add_member(tenant_db, admin, seller.ranch_id, Role.ADMINISTRADOR)

    for verb in ("confirm", "decline"):
        assert (await answer(tenant_api, buyer, request_id, verb)).status_code == 404
        as_admin = await tenant_api.post(
            f"/api/siniiga-transfers/{request_id}/{verb}",
            headers=admin.headers(seller.ranch_id),
            json={},
        )
        assert as_admin.status_code == 403
    listed = await tenant_api.get("/api/siniiga-transfers", headers=admin.headers(seller.ranch_id))
    assert listed.status_code == 403
    in_list = {}
    for who in (seller, admin):
        listed = await tenant_api.get("/api/tasks", headers=who.headers(seller.ranch_id))
        in_list[who.uid] = "SINIIGA_TRANSFER" in {t["kind"] for t in listed.json()["items"]}
    assert in_list == {"seller-uid": True, "admin": False}
    [task] = await tasks_of(tenant_db, TaskKind.SINIIGA_TRANSFER)
    done = await tenant_api.post(
        f"/api/tasks/{task.id}/complete", headers=seller.headers(), json={}
    )
    assert (done.status_code, done.json()["detail"]) == (409, "closes_on_review")


@pytest.mark.parametrize("corrected", [None, "2026-10-15"])
async def test_confirming_removes_the_sellers_animal_and_moves_the_number(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    held: str,
    seller: Account,
    buyer: Account,
    corrected: str | None,
) -> None:
    on = dt.date.fromisoformat(corrected or SOLD_ON)
    body = await asked(tenant_api, buyer)

    response = await answer(
        tenant_api, seller, body["request"]["id"], "confirm", sale_date=corrected
    )

    assert response.status_code == 204, response.text
    sold = await animal(tenant_db, held)
    assert (sold.status, sold.removed_reason) == (
        AnimalStatus.REMOVED,
        RemovalReason.VENTA_OTRO_RANCHO,
    )
    removal = (await tenant_db.scalars(select(Event).where(Event.type == EventType.REMOVAL))).one()
    assert (removal.animal_id, removal.occurred_on) == (uuid.UUID(held), on)
    assert (await animal(tenant_db, body["animal"]["id"])).siniiga == STORED
    [review] = await tasks_of(tenant_db, TaskKind.SINIIGA_TRANSFER)
    assert (review.status, review.completed_by) == (TaskStatus.DONE, seller.user_id)
    assert (await news(tenant_db)).title == "El SINIIGA de vaca Nueva ya quedó registrado"
    again = await answer(tenant_api, seller, body["request"]["id"], "decline")
    assert (again.status_code, again.json()["detail"]) == (409, "request_closed")


async def test_a_refused_confirm_changes_nothing(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, seller: Account, buyer: Account
) -> None:
    body = await asked(tenant_api, buyer)
    response = await answer(
        tenant_api, seller, body["request"]["id"], "confirm", sale_date="2026-11-04"
    )
    assert error(response) == (422, ["body", "sale_date"], "date_in_future")
    assert (await animal(tenant_db, held)).status is AnimalStatus.ACTIVE
    assert (await the_request(tenant_db)).status is Status.PENDING


async def test_a_confirm_that_fails_halfway_leaves_the_sellers_animal(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    held: str,
    seller: Account,
    buyer: Account,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    body = await asked(tenant_api, buyer)

    async def broken(*_: object) -> None:
        raise RuntimeError("halfway")

    with monkeypatch.context() as patched:
        patched.setattr(siniiga_transfers, "_tell_buyer", broken)
        with pytest.raises(RuntimeError, match="halfway"):
            await answer(tenant_api, seller, body["request"]["id"], "confirm")
    await tenant_db.rollback()  # SQLite's tests share one connection.

    assert (await animal(tenant_db, held)).status is AnimalStatus.ACTIVE
    assert (await animal(tenant_db, body["animal"]["id"])).siniiga is None


async def test_a_confirm_that_cannot_give_the_number_keeps_the_sellers_animal(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, seller: Account, buyer: Account
) -> None:
    body = await asked(tenant_api, buyer)
    mine = await animal(tenant_db, body["animal"]["id"])
    mine.siniiga = "MX-00-14-0000-0001"  # Not through the API, which would cancel the request.
    await tenant_db.commit()

    response = await answer(tenant_api, seller, body["request"]["id"], "confirm")

    assert (response.status_code, response.json()["detail"]) == (409, "request_closed")
    assert (await animal(tenant_db, held)).status is AnimalStatus.ACTIVE


async def test_declining_changes_neither_animal_and_sends_the_buyer_to_support(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, seller: Account, buyer: Account
) -> None:
    body = await asked(tenant_api, buyer)
    response = await answer(tenant_api, seller, body["request"]["id"], "decline")

    assert response.status_code == 204
    kept = await animal(tenant_db, held)
    assert (kept.status, kept.siniiga) == (AnimalStatus.ACTIVE, STORED)
    assert (await animal(tenant_db, body["animal"]["id"])).siniiga is None
    told = await news(tenant_db)
    assert told.ranch_id == buyer.ranch_id and "Soporte" in (told.notes or "")
    # The same ranch can't keep asking a seller who said no.
    repeat = await ask(tenant_api, buyer, animal_id=body["animal"]["id"])
    assert error(repeat) == (409, ["body", "siniiga"], "transfer_declined")


@pytest.mark.parametrize("ending", ["confirm", "decline", "escalate"])
async def test_the_buyer_never_sees_anything_about_the_seller(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    held: str,
    seller: Account,
    buyer: Account,
    ending: str,
) -> None:
    seen = [repr(await refusal(tenant_api, buyer))]
    response = await ask(tenant_api, buyer)
    seen.append(response.text)
    body = response.json()
    if ending == "escalate":
        await _age(tenant_db, 14)
        await run_all(make_sessionmaker(schema), _now())
    else:
        await answer(tenant_api, seller, body["request"]["id"], ending)
    mine = body["animal"]["id"]
    for path in (
        f"/api/animals/{mine}",
        f"/api/animals/{mine}/events",
        "/api/animals",
        "/api/tasks",
        "/api/history",
        "/api/siniiga-transfers",
    ):
        page = await tenant_api.get(path, headers=buyer.headers())
        assert page.status_code == 200, (path, page.text)
        seen.append(page.text)

    everything = "\n".join(seen)
    assert "SINIIGA_TRANSFER_UPDATE" in everything
    secrets = (SELLER_RANCH, SELLER_COW, held, str(seller.ranch_id), str(seller.user_id))
    for secret in (*secrets, seller.uid):
        assert secret not in everything
    for entry in await tenant_db.scalars(
        select(HistoryEntry).where(HistoryEntry.ranch_id == buyer.ranch_id)
    ):
        assert entry.user_id in (None, buyer.user_id)


@pytest.mark.parametrize("ending", ["open", "confirm", "decline", "cancelled"])
async def test_the_seller_never_sees_more_of_the_buyer_than_they_shared(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    held: str,
    seller: Account,
    buyer: Account,
    ending: str,
) -> None:
    body = await asked(tenant_api, buyer)
    mine = body["animal"]["id"]
    if ending == "cancelled":
        gone = await tenant_api.post(
            f"/api/animals/{mine}/removal", headers=buyer.headers(), json={"reason": "MUERTE"}
        )
        assert gone.is_success
    elif ending != "open":
        done = await answer(tenant_api, seller, body["request"]["id"], ending)
        assert done.status_code == 204
    [task] = await tasks_of(tenant_db, TaskKind.SINIIGA_TRANSFER)
    pages = {}
    for path in (
        f"/api/tasks/{task.id}",
        "/api/tasks",
        "/api/history",
        f"/api/animals/{held}",
        f"/api/animals/{held}/events",
        "/api/siniiga-transfers",
    ):
        page = await tenant_api.get(path, headers=seller.headers())
        # A cancelled request's task is deleted, like any other.
        assert page.status_code == 200 or ending == "cancelled", (path, page.text)
        pages[path] = page.text

    everything = "\n".join(pages.values())
    for secret in ("Nueva", mine, str(buyer.ranch_id), str(buyer.user_id), buyer.uid):
        assert secret not in everything
    # What they shared is on the request alone, which only the owner can open.
    del pages["/api/siniiga-transfers"]
    assert "Comprador" not in str(pages) and "Lote de octubre" not in str(pages)
    assert task.completed_by in (None, seller.user_id)


# --- The number is released, or lost, some other way ---------------------------------------------


@pytest.mark.parametrize("how", ["VENTA_OTRO_RANCHO", "ERROR_REGISTRO", "renumbered"])
async def test_a_seller_who_lets_go_without_the_task_still_gives_the_number(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    held: str,
    seller: Account,
    buyer: Account,
    how: str,
) -> None:
    body = await asked(tenant_api, buyer)
    if how == "renumbered":
        response = await tenant_api.patch(
            f"/api/animals/{held}", headers=seller.headers(), json={"siniiga": "1400000001"}
        )
    else:
        response = await tenant_api.post(
            f"/api/animals/{held}/removal", headers=seller.headers(), json={"reason": how}
        )
    assert response.is_success, response.text

    assert (await animal(tenant_db, body["animal"]["id"])).siniiga == STORED
    assert (await the_request(tenant_db)).status is Status.CONFIRMED


async def test_a_number_retired_while_asked_for_declines_the_request(
    tenant_api: AsyncClient, tenant_db: AsyncSession, held: str, seller: Account, buyer: Account
) -> None:
    body = await asked(tenant_api, buyer)
    await tenant_api.post(
        f"/api/animals/{held}/removal", headers=seller.headers(), json={"reason": "MUERTE"}
    )
    assert (await animal(tenant_db, body["animal"]["id"])).siniiga is None
    assert (await the_request(tenant_db)).status is Status.DECLINED
    assert "Soporte" in ((await news(tenant_db)).notes or "")


@pytest.mark.parametrize("how", ["renumbered", "MUERTE", "ERROR_REGISTRO"])
async def test_a_buyer_who_no_longer_needs_the_number_cancels_the_request(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    held: str,
    seller: Account,
    buyer: Account,
    how: str,
) -> None:
    body = await asked(tenant_api, buyer)
    mine = body["animal"]["id"]
    if how == "renumbered":
        await tenant_api.patch(
            f"/api/animals/{mine}", headers=buyer.headers(), json={"siniiga": "1400000001"}
        )
    else:
        await tenant_api.post(
            f"/api/animals/{mine}/removal", headers=buyer.headers(), json={"reason": how}
        )
    assert (await the_request(tenant_db)).status is Status.CANCELLED
    [review] = await tasks_of(tenant_db, TaskKind.SINIIGA_TRANSFER)
    assert review.status is TaskStatus.DELETED
    late = await answer(tenant_api, seller, body["request"]["id"], "confirm")
    assert late.status_code == 409
    assert (await animal(tenant_db, held)).status is AnimalStatus.ACTIVE


async def test_the_daily_job_settles_a_request_whose_sellers_ranch_was_deleted(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    enforced_fks: None,
    held: str,
    seller: Account,
    buyer: Account,
) -> None:
    body = await asked(tenant_api, buyer)
    ranch = await tenant_db.get_one(Ranch, seller.ranch_id)
    await tenant_db.delete(ranch)
    await tenant_db.commit()

    await run_all(make_sessionmaker(schema), _now())

    assert (await animal(tenant_db, body["animal"]["id"])).siniiga == STORED
    assert (await the_request(tenant_db)).status is Status.CONFIRMED


# --- Fourteen days -------------------------------------------------------------------------------


def _now() -> dt.datetime:
    return dt.datetime.combine(TODAY, dt.time(5), RANCH_TIMEZONE)


async def _age(db: AsyncSession, days: int) -> None:
    asked_at = (_now() - dt.timedelta(days=days)).astimezone(dt.UTC)
    await db.execute(update(SiniigaTransferRequest).values(created_at=asked_at))
    await db.commit()


async def test_fourteen_days_without_an_answer_escalates_and_tells_everyone(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    held: str,
    seller: Account,
    buyer: Account,
) -> None:
    await sign_up(tenant_api, "staff")
    body = await asked(tenant_api, buyer)
    sessions, outbox = make_sessionmaker(schema), Outbox()
    config = DigestConfig(outbox, "https://app.test", "secret")

    async def nightly() -> list[Message]:
        await run_all(sessions, _now())
        await run_digest(sessions, config, _now(), support_emails=["staff@example.com"])
        return [m for m in outbox.sent if m.subject.startswith("SINIIGA sin liberar")]

    await _age(tenant_db, 13)
    assert await nightly() == []
    assert (await the_request(tenant_db)).status is Status.PENDING

    await _age(tenant_db, 14)
    [message] = await nightly()

    assert message.to == "staff@example.com"
    for fact in (STORED, SELLER_RANCH, "El Comprador", "seller-uid@example.com"):
        assert fact in message.text and fact in message.html
    request = await the_request(tenant_db)
    assert request.status is Status.ESCALATED and request.support_notified_at is not None
    assert (await news(tenant_db)).title == "Sin respuesta sobre el SINIIGA de vaca Nueva"
    assert len(await nightly()) == 1  # Told once.

    # The seller can still answer, and the news replaces the escalation's.
    late = await answer(tenant_api, seller, body["request"]["id"], "confirm")
    assert late.status_code == 204
    assert (await animal(tenant_db, body["animal"]["id"])).siniiga == STORED
    assert "ya quedó registrado" in (await news(tenant_db)).title


async def test_support_is_told_the_next_day_if_email_was_off(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    held: str,
    buyer: Account,
    caplog: pytest.LogCaptureFixture,
) -> None:
    await sign_up(tenant_api, "staff")
    await asked(tenant_api, buyer)
    await _age(tenant_db, 14)
    sessions, outbox = make_sessionmaker(schema), Outbox()
    await run_all(sessions, _now())

    await run_digest(sessions, None, _now(), support_emails=["staff@example.com"])
    assert "email is off" in caplog.text
    await run_all(sessions, _now())  # Says so even where the digest job isn't deployed.
    assert "support hasn't been told about" in caplog.text
    assert "Ya avisamos" not in ((await news(tenant_db)).notes or "")
    config = DigestConfig(outbox, "https://app.test", "secret")
    await run_digest(sessions, config, _now(), support_emails=["staff@example.com"])

    assert [m.to for m in outbox.sent if "sin liberar" in m.subject] == ["staff@example.com"]


async def test_a_failed_support_email_is_tried_again(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    held: str,
    buyer: Account,
) -> None:
    class Failing(Outbox):
        async def send(self, message: Message) -> None:
            raise RuntimeError("down")

    await sign_up(tenant_api, "staff")
    await asked(tenant_api, buyer)
    await _age(tenant_db, 14)
    sessions, outbox = make_sessionmaker(schema), Outbox()
    await run_all(sessions, _now())

    for channel in (Failing(), outbox):
        assert (await the_request(tenant_db)).support_notified_at is None
        config = DigestConfig(channel, "https://app.test", "secret")
        await run_digest(sessions, config, _now(), support_emails=["staff@example.com"])

    assert (await the_request(tenant_db)).support_notified_at is not None
    assert len([m for m in outbox.sent if "sin liberar" in m.subject]) == 1


async def test_both_ways_to_run_the_digest_pass_the_staff_addresses(
    schema: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    staff = ["staff@example.com"]
    scheduler = start_scheduler(make_sessionmaker(schema), None, staff)
    try:
        assert scheduler.get_job("daily-digest").kwargs == {"support_emails": staff}
    finally:
        scheduler.shutdown(wait=False)

    seen: list[object] = []

    async def fake(*_: object, support_emails: object) -> None:
        seen.append(support_emails)

    settings = get_settings().model_copy(update={"admin_emails": staff})
    monkeypatch.setattr("smartbell.settings.get_settings", lambda: settings)
    monkeypatch.setattr(digest, "run_digest", fake)
    await digest._main()
    assert seen == [staff]


def test_the_support_email_escapes_what_ranches_typed() -> None:
    party = {"ranch": "<img src=x>", "owner": "Ana", "email": "a@b.mx", "phone": None}
    rendered = siniiga_escalated.render(
        {
            "siniiga": STORED,
            "sale_date": SOLD_ON,
            "asked_on": SOLD_ON,
            "note": "<script>alert(1)</script>",
            "buyer": party,
            "seller": party,
        }
    )
    assert "<script>" not in rendered.html and "<img" not in rendered.html


# --- At the same moment (Postgres row locks) -----------------------------------------------------


@pytest.mark.parametrize("reason", ["VENTA_OTRO_RANCHO", "MUERTE", "ERROR_REGISTRO"])
async def test_answers_and_requests_at_once_leave_one_outcome(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    db_backend: str,
    held: str,
    seller: Account,
    buyer: Account,
    reason: str,
) -> None:
    if db_backend == "sqlite":
        pytest.skip("SQLite here shares one connection")
    other = await _named(tenant_db, await sign_up(tenant_api, "other"), "Otro")
    both = await asyncio.gather(ask(tenant_api, buyer), ask(tenant_api, other))
    assert sorted(r.status_code for r in both) == [201, 409]
    [won] = [r.json()["request"]["id"] for r in both if r.status_code == 201]

    ends = await asyncio.gather(
        answer(tenant_api, seller, won, "confirm"),
        answer(tenant_api, seller, won, "decline"),
        tenant_api.post(
            f"/api/animals/{held}/removal",
            headers=seller.headers(),
            json={"reason": reason},
        ),
    )
    assert all(r.status_code < 500 for r in ends), [r.text for r in ends]
    holders = await tenant_db.scalars(
        select(Animal).where(Animal.siniiga == STORED, Animal.status == AnimalStatus.ACTIVE)
    )
    active = len(holders.all())
    retired = await tenant_db.scalars(
        select(Animal).where(Animal.siniiga == STORED, Animal.removed_reason == "MUERTE")
    )
    # Never both on the buyer's animal and retired with the seller's.
    assert active + len(retired.all()) <= 1
    removals = await tenant_db.scalars(select(Event).where(Event.type == EventType.REMOVAL))
    assert len(removals.all()) <= 1


async def test_a_removal_waits_for_a_confirmation_under_way(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    db_backend: str,
    held: str,
    seller: Account,
    buyer: Account,
) -> None:
    if db_backend == "sqlite":
        pytest.skip("SQLite here shares one connection")
    body = await asked(tenant_api, buyer)
    async with make_sessionmaker(schema)() as other:
        user = await other.get_one(User, seller.user_id)
        ctx = RanchContext(
            ranch_id=seller.ranch_id,
            user=user,
            role=Role.DUENO,
            permissions=frozenset(Permission),
        )
        request_id = uuid.UUID(body["request"]["id"])
        await siniiga_transfers.confirm(other, ctx, request_id, None, TODAY)
        died = asyncio.create_task(
            tenant_api.post(
                f"/api/animals/{held}/removal", headers=seller.headers(), json={"reason": "MUERTE"}
            )
        )
        await asyncio.sleep(0.5)
        assert not died.done()
        await other.commit()

    assert (await died).status_code == 409
    assert (await animal(tenant_db, held)).removed_reason is RemovalReason.VENTA_OTRO_RANCHO
    assert (await animal(tenant_db, body["animal"]["id"])).siniiga == STORED
