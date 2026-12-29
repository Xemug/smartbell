"""The V4 onboarding: first cow, the one-time offer, done (docs/roadmap/onboarding-hub.md)."""

import datetime as dt
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import Role
from smartbell.models import RanchSettings, User
from tests.conftest import Account, add_member, give_pro, sign_up

STATUS = "/api/onboarding/status"
SEEN = "/api/onboarding/offer/seen"


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def status_of(api: AsyncClient, account: Account, ranch: Any = None) -> dict[str, Any]:
    response = await api.get(STATUS, headers=account.headers(ranch))
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


async def register(
    api: AsyncClient, account: Account, control_id: str = "123", years: int = 4
) -> dict[str, Any]:
    """The quick form's four fields; the potrero is left out, which means General."""
    birth = dt.date.today() - dt.timedelta(days=365 * years)
    response = await api.post(
        "/api/animals",
        headers=account.headers(),
        json={
            "control_id": control_id,
            "sex": "HEMBRA",
            "breed": "HOLSTEIN",
            "birth_date": birth.isoformat(),
        },
    )
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


async def test_a_new_account_goes_first_cow_then_offer_then_done(
    tenant_api: AsyncClient, owner: Account
) -> None:
    assert await status_of(tenant_api, owner) == {
        "step": "FIRST_COW",
        "registered_cows": 0,
        "estimated_value_mxn": 0,
    }

    await register(tenant_api, owner)
    assert await status_of(tenant_api, owner) == {
        "step": "OFFER",
        "registered_cows": 1,
        "estimated_value_mxn": 2100,
    }

    assert (await tenant_api.post(SEEN, headers=owner.headers())).status_code == 204
    assert (await status_of(tenant_api, owner))["step"] == "DONE"


async def test_the_first_cow_shows_in_vacas_and_opens_the_first_event_task(
    tenant_api: AsyncClient, owner: Account
) -> None:
    cow = await register(tenant_api, owner)

    herd = (await tenant_api.get("/api/animals", headers=owner.headers())).json()["items"]
    tasks = (await tenant_api.get("/api/tasks", headers=owner.headers())).json()["items"]

    assert [(row["control_id"], row["kind"]) for row in herd] == [("123", "VACA")]
    [first] = [task for task in tasks if task["kind"] == "FIRST_EVENT"]
    assert first["animal_id"] == cow["id"]


async def test_answering_the_offer_again_keeps_the_first_time(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await tenant_api.post(SEEN, headers=owner.headers())
    user = await tenant_db.get_one(User, owner.user_id)
    first = user.offer_seen_at
    assert first is not None

    await tenant_api.post(SEEN, headers=owner.headers())
    await tenant_db.refresh(user)
    assert user.offer_seen_at == first


async def test_the_answer_is_the_callers_alone(tenant_api: AsyncClient, owner: Account) -> None:
    other = await sign_up(tenant_api, "other")
    await register(tenant_api, owner)
    assert (await status_of(tenant_api, other))["step"] == "FIRST_COW"  # Not the owner's herd.
    await register(tenant_api, other)

    await tenant_api.post(SEEN, headers=other.headers())

    assert (await status_of(tenant_api, owner))["step"] == "OFFER"


async def test_a_ranch_with_a_plan_is_not_offered_one(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await register(tenant_api, owner)
    await give_pro(tenant_db, owner)

    assert (await status_of(tenant_api, owner))["step"] == "DONE"


async def test_only_the_owner_is_offered_the_plan(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await register(tenant_api, owner)
    member = await sign_up(tenant_api, "member")
    await add_member(tenant_db, member, owner.ranch_id, Role.ADMINISTRADOR)

    assert (await status_of(tenant_api, member, owner.ranch_id))["step"] == "DONE"


async def test_a_heifer_counts_as_the_first_animal_but_not_as_a_cow(
    tenant_api: AsyncClient, owner: Account
) -> None:
    heifer = await register(tenant_api, owner, years=1)
    assert heifer["kind"] == "VAQUILLA"

    assert await status_of(tenant_api, owner) == {
        "step": "OFFER",
        "registered_cows": 0,
        "estimated_value_mxn": 0,
    }


async def test_the_estimate_follows_the_ranch_setting(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    settings = await tenant_db.get_one(RanchSettings, owner.ranch_id)
    settings.value_per_registered_cow_mxn = 3000  # type: ignore[assignment]
    await tenant_db.commit()
    await register(tenant_api, owner, "1")
    await register(tenant_api, owner, "2")

    assert (await status_of(tenant_api, owner))["estimated_value_mxn"] == 6000


async def test_the_status_of_a_strangers_ranch_is_refused(
    tenant_api: AsyncClient, owner: Account
) -> None:
    stranger = await sign_up(tenant_api, "stranger")

    response = await tenant_api.get(STATUS, headers=stranger.headers(owner.ranch_id))

    assert response.status_code == 403


async def test_both_need_a_session(tenant_api: AsyncClient) -> None:
    assert (await tenant_api.get(STATUS)).status_code in (401, 403)
    assert (await tenant_api.post(SEEN)).status_code in (401, 403)
