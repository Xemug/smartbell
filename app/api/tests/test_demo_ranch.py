"""The demo ranch (`services.demo`): made once, gone without a trace, and never counted."""

import asyncio
import datetime as dt
import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from smartbell.db import Base, make_sessionmaker
from smartbell.enums import NotificationChannel, Role, TaskSource
from smartbell.jobs.daily import run_all
from smartbell.models import Animal, FakeDoorTap, Membership, Ranch, Task, User
from smartbell.notifications.digest import ranches_wanting
from smartbell.services import demo, plans, ranches
from smartbell.settings import Settings, get_settings
from tests.conftest import Account, add_member, give_pro, sign_up

TODAY = dt.date(2026, 12, 29)
DEMO = "/api/ranches/demo"
COW = {"control_id": "0100", "birth_date": "2022-01-15"}


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def open_demo(api: AsyncClient, who: Account) -> uuid.UUID:
    response = await api.post(DEMO, headers=who.headers())
    assert response.status_code in (200, 201), response.text
    return uuid.UUID(response.json()["id"])


async def account(api: AsyncClient, who: Account) -> dict[str, Any]:
    response = await api.get("/api/auth/me", headers=who.headers())
    body: dict[str, Any] = response.json()
    return body


async def rows_of(db: AsyncSession, ranch_id: uuid.UUID) -> dict[str, int]:
    """How many rows each table keeps for the ranch."""
    found = {}
    for table in Base.metadata.sorted_tables:
        if "ranch_id" in table.c:
            query = select(func.count()).select_from(table).where(table.c.ranch_id == ranch_id)
            found[table.name] = await db.scalar(query) or 0
    return found


# --- Opening it ----------------------------------------------------------------------------------


async def test_it_comes_with_the_herd_beside_the_owners_own_empty_ranch(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    response = await tenant_api.post(DEMO, headers=owner.headers())

    assert response.status_code == 201, response.text
    made = response.json()
    assert (made["name"], made["is_demo"]) == ("Rancho de ejemplo", True)
    assert (made["role"], made["is_owner"]) == ("DUENO", True)
    listed = (await account(tenant_api, owner))["ranches"]
    assert [(r["name"], r["is_demo"]) for r in listed] == [
        ("Mi rancho", False),  # First: where the app lands by default.
        ("Rancho de ejemplo", True),
    ]
    demo_id = uuid.UUID(made["id"])
    assert (await rows_of(tenant_db, demo_id))["animals"] == 39
    assert (await rows_of(tenant_db, owner.ranch_id))["animals"] == 0
    board = await tenant_api.get("/api/dashboard", headers=owner.headers(demo_id))
    assert board.status_code == 200, board.text
    assert board.json()["heat"]["first"] or board.json()["heat"]["later"]
    assert board.json()["pregnancies"]


async def test_a_second_request_returns_it_as_the_farmer_left_it(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    first = await open_demo(tenant_api, owner)
    added = await tenant_api.post("/api/animals", headers=owner.headers(first), json=COW)
    assert added.status_code == 201, added.text

    again = await tenant_api.post(DEMO, headers=owner.headers())

    assert (again.status_code, again.json()["id"]) == (200, str(first))
    assert (await rows_of(tenant_db, first))["animals"] == 40


async def test_two_requests_at_once_make_one(
    schema: AsyncEngine, tenant_api: AsyncClient, owner: Account, enforced_fks: None
) -> None:
    async def ask() -> uuid.UUID:
        async with make_sessionmaker(schema)() as session:
            user = await session.get_one(User, owner.user_id)
            return (await demo.open_demo(session, user, TODAY)).ranch.id

    assert len(set(await asyncio.gather(ask(), ask(), ask()))) == 1


async def test_the_database_refuses_a_second_one(tenant_db: AsyncSession, owner: Account) -> None:
    user = await tenant_db.get_one(User, owner.user_id)
    await ranches.create_ranch(tenant_db, user, "Uno", demo=True)

    with pytest.raises(IntegrityError):
        await ranches.create_ranch(tenant_db, user, "Dos", demo=True)


async def test_every_farmer_has_their_own(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    other = await sign_up(tenant_api, "other")
    mine, theirs = await open_demo(tenant_api, owner), await open_demo(tenant_api, other)

    refused = await tenant_api.get("/api/ranch", headers=other.headers(mine))

    assert mine != theirs
    assert refused.status_code == 403
    assert (await rows_of(tenant_db, theirs))["animals"] == 39


async def test_the_herd_is_built_in_production_too(
    tenant_db: AsyncSession, owner: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The fixture refuses ENV=prod; what the demo uses must read no setting at all."""

    def refuse(*_: object, **__: object) -> None:
        raise AssertionError("the sample herd read the settings")

    user = await tenant_db.get_one(User, owner.user_id)
    get_settings.cache_clear()
    monkeypatch.setattr(Settings, "__init__", refuse)

    made = (await demo.open_demo(tenant_db, user, TODAY)).ranch

    assert (await rows_of(tenant_db, made.id))["animals"] == 39


async def test_the_daily_job_runs_on_it(
    tenant_api: AsyncClient, schema: AsyncEngine, owner: Account
) -> None:
    """Its tasks stay current, however long ago it was opened."""
    demo_id = await open_demo(tenant_api, owner)

    runs = await run_all(make_sessionmaker(schema))

    assert {run.ranch_id: run.animals for run in runs} == {owner.ranch_id: 0, demo_id: 39}


# --- Deleting it ---------------------------------------------------------------------------------


async def test_deleting_it_leaves_nothing_behind(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, enforced_fks: None
) -> None:
    demo_id = await open_demo(tenant_api, owner)
    before = await rows_of(tenant_db, demo_id)
    assert {"animals", "events", "tasks", "alerts", "milk_herd_logs"} <= {
        name for name, rows in before.items() if rows
    }

    gone = await tenant_api.delete(DEMO, headers=owner.headers())
    again = await tenant_api.delete(DEMO, headers=owner.headers())

    assert (gone.status_code, again.status_code) == (204, 204)
    assert not any((await rows_of(tenant_db, demo_id)).values())
    assert [r["id"] for r in (await account(tenant_api, owner))["ranches"]] == [str(owner.ranch_id)]


async def test_deleting_it_touches_no_real_ranch_and_nobody_elses(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    other = await sign_up(tenant_api, "other")
    theirs = await open_demo(tenant_api, other)

    response = await tenant_api.delete(DEMO, headers=owner.headers(theirs))

    assert response.status_code == 204
    kept = set(await tenant_db.scalars(select(Ranch.id)))
    assert kept == {owner.ranch_id, other.ranch_id, theirs}


async def test_it_can_go_the_way_a_real_ranch_does(tenant_api: AsyncClient, owner: Account) -> None:
    demo_id = await open_demo(tenant_api, owner)

    response = await tenant_api.request(
        "DELETE",
        "/api/ranch",
        headers=owner.headers(demo_id),
        json={"confirm_name": "Rancho de ejemplo"},
    )

    assert response.status_code == 204, response.text
    assert [r["id"] for r in (await account(tenant_api, owner))["ranches"]] == [str(owner.ranch_id)]


async def test_a_demo_is_no_place_to_be_left_with(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """The last real ranch can't be deleted, though the demo is still there."""
    await open_demo(tenant_api, owner)

    response = await tenant_api.request(
        "DELETE", "/api/ranch", headers=owner.headers(), json={"confirm_name": "Mi rancho"}
    )

    assert (response.status_code, response.json()["detail"]) == (409, "last_ranch")


async def test_a_member_with_only_a_demo_left_gets_a_ranch(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    member = await sign_up(tenant_api, "member")
    await add_member(tenant_db, member, owner.ranch_id, Role.MEDICO)
    await open_demo(tenant_api, member)
    own = await tenant_db.get_one(Membership, (member.user_id, member.ranch_id))
    await tenant_db.delete(own)
    await tenant_db.commit()
    await give_pro(tenant_db, owner)
    await tenant_api.post("/api/ranches", headers=owner.headers(), json={"name": "Otro"})

    response = await tenant_api.request(
        "DELETE", "/api/ranch", headers=owner.headers(), json={"confirm_name": "Mi rancho"}
    )

    assert response.status_code == 204, response.text
    names = [r["name"] for r in (await account(tenant_api, member))["ranches"]]
    assert names == ["Mi rancho", "Rancho de ejemplo"]


# --- Never counted -------------------------------------------------------------------------------


async def test_it_uses_up_no_plan(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    before = (await account(tenant_api, owner))["ranch_creation"]
    demo_id = await open_demo(tenant_api, owner)
    user = await tenant_db.get_one(User, owner.user_id)

    assert (await account(tenant_api, owner))["ranch_creation"] == before
    # Someone whose only owned ranch is the demo may still make their free one.
    own = await tenant_db.get_one(Ranch, owner.ranch_id)
    await tenant_db.delete(own)
    await tenant_db.flush()
    assert await plans.ranch_creation(tenant_db, user) is plans.RanchCreation.ALLOWED

    await plans.set_owner_pro(tenant_db, owner.user_id, True)
    assert (await tenant_db.get_one(Ranch, demo_id)).plan_id is None


async def test_pro_bought_while_in_the_demo_is_seen_there(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """After a card payment the web waits for the open ranch to say Pro, the demo too."""
    demo_id = await open_demo(tenant_api, owner)
    await plans.set_owner_pro(tenant_db, owner.user_id, True)
    await tenant_db.commit()

    plan = await tenant_api.get("/api/ranch/plan", headers=owner.headers(demo_id))

    assert plan.json() == {"has_pro": True}


async def test_it_sends_no_email_or_push(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await open_demo(tenant_api, owner)

    for channel in (NotificationChannel.EMAIL, NotificationChannel.IN_APP):
        wanted = await ranches_wanting(tenant_db, channel)
        assert wanted == {owner.user_id: [owner.ranch_id]}


async def test_its_fake_door_taps_are_no_demand(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    demo_id = await open_demo(tenant_api, owner)

    async def tap(ranch: uuid.UUID) -> int:
        response = await tenant_api.post(
            "/api/support/fake-door-taps", headers=owner.headers(ranch), json={"feature": "GRUPOS"}
        )
        assert response.status_code == 204
        return await tenant_db.scalar(select(func.count()).select_from(FakeDoorTap)) or 0

    assert await tap(demo_id) == 0
    assert await tap(owner.ranch_id) == 1


async def test_only_the_first_use_is_recorded(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    async def used_at() -> dt.datetime | None:
        used: dt.datetime | None = await tenant_db.scalar(
            select(User.tutorial_used_at).where(User.id == owner.user_id)
        )
        return used

    assert await used_at() is None
    await open_demo(tenant_api, owner)
    first = await used_at()
    await tenant_api.delete(DEMO, headers=owner.headers())
    await open_demo(tenant_api, owner)

    assert first is not None
    assert await used_at() == first  # And it outlived the ranch.


# --- Nothing in it reaches a real ranch, or asks for one -----------------------------------------


async def test_it_shows_the_days_tasks_and_none_about_the_farmers_plan(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    demo_id = await open_demo(tenant_api, owner)

    listed = await tenant_api.get("/api/tasks", headers=owner.headers(demo_id))

    assert listed.status_code == 200, listed.text
    assert listed.json()["items"]
    sources = set(await tenant_db.scalars(select(Task.source).where(Task.ranch_id == demo_id)))
    assert sources == {TaskSource.AUTOMATIC}


async def test_its_cows_dont_answer_the_onboarding(tenant_api: AsyncClient, owner: Account) -> None:
    demo_id = await open_demo(tenant_api, owner)

    async def step(ranch: uuid.UUID) -> str:
        response = await tenant_api.get("/api/onboarding/status", headers=owner.headers(ranch))
        return str(response.json()["step"])

    assert await step(demo_id) == "DONE"
    assert await step(owner.ranch_id) == "RANCH"


async def test_no_siniiga_is_held_by_a_demo(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """The numbers are unique in the whole country: one typed here would be taken from its cow."""
    demo_id = await open_demo(tenant_api, owner)
    numbered = COW | {"siniiga": "1412345678"}
    held = select(func.count(Animal.siniiga)).where(Animal.ranch_id == demo_id)
    assert await tenant_db.scalar(held) == 0
    sample = await tenant_db.scalar(select(Animal.id).where(Animal.ranch_id == demo_id).limit(1))

    created = await tenant_api.post("/api/animals", headers=owner.headers(demo_id), json=numbered)
    edited = await tenant_api.patch(
        f"/api/animals/{sample}", headers=owner.headers(demo_id), json={"siniiga": "1412345678"}
    )
    real = await tenant_api.post("/api/animals", headers=owner.headers(), json=numbered)
    asked = await tenant_api.post(
        "/api/siniiga-transfers",
        headers=owner.headers(demo_id),
        json={
            "siniiga": "1412345678",
            "sale_date": "2024-01-15",
            "animal": COW | {"control_id": "0101"},
        },
    )

    for refused in (created, edited, asked):
        assert refused.status_code == 422, refused.text
        assert refused.json()["detail"][0]["type"] == "demo_siniiga"
    assert real.status_code == 201, real.text


async def test_nobody_is_invited_to_it(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await give_pro(tenant_db, owner)
    demo_id = await open_demo(tenant_api, owner)

    response = await tenant_api.post(
        "/api/ranch/invitations",
        headers=owner.headers(demo_id),
        json={
            "email": "vet@example.com",
            "first_name": "Vet",
            "role": "MEDICO",
            "permissions": ["ANIMALS_VIEW"],
        },
    )

    assert (response.status_code, response.json()["detail"]) == (403, "demo_ranch")
