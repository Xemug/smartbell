"""The onboarding: the ranch's numbers, first cow, the one-time offer, done.

Spec: docs/roadmap/onboarding-hub.md
"""

import datetime as dt
from typing import Any

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import Role
from smartbell.models import MilkHerdLog, RanchSettings, User
from tests.conftest import Account, add_member, give_pro, sign_up

STATUS = "/api/onboarding/status"
RANCH = "/api/onboarding/ranch"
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


ANSWERS = {"name": "La Esperanza", "cows": 80, "liters_per_day": 1440, "price_per_liter": 10.5}


async def answer(api: AsyncClient, account: Account, ranch: Any = None, **changes: Any) -> Response:
    return await api.put(RANCH, headers=account.headers(ranch), json={**ANSWERS, **changes})


async def test_a_new_account_goes_ranch_then_first_cow_then_offer_then_done(
    tenant_api: AsyncClient, owner: Account
) -> None:
    assert await status_of(tenant_api, owner) == {
        "step": "RANCH",
        "registered_cows": 0,
        "declared_cows": None,
    }

    assert (await answer(tenant_api, owner)).status_code == 204
    assert await status_of(tenant_api, owner) == {
        "step": "FIRST_COW",
        "registered_cows": 0,
        "declared_cows": 80,
    }

    await register(tenant_api, owner)
    assert await status_of(tenant_api, owner) == {
        "step": "OFFER",
        "registered_cows": 1,
        "declared_cows": 80,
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
    assert (await status_of(tenant_api, other))["step"] == "RANCH"  # Not the owner's herd.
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
        "declared_cows": None,
    }


async def test_the_answers_are_kept_where_the_app_reads_them(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await answer(tenant_api, owner)

    ranch = (await tenant_api.get("/api/ranch", headers=owner.headers())).json()
    prices = (await tenant_api.get("/api/milk/prices", headers=owner.headers())).json()
    settings = await tenant_db.get_one(RanchSettings, owner.ranch_id)
    assert (ranch["name"], ranch["target_cow_count"]) == ("La Esperanza", 80)
    assert [float(price["price_per_liter"]) for price in prices] == [10.5]
    assert settings.declared_liters_per_day == 1440
    # What the owner says is not a day's milking.
    assert await tenant_db.scalar(select(func.count()).select_from(MilkHerdLog)) == 0


async def test_answering_again_corrects_the_numbers(
    tenant_api: AsyncClient, owner: Account
) -> None:
    await answer(tenant_api, owner)
    assert (await answer(tenant_api, owner, cows=90, price_per_liter=11)).status_code == 204

    prices = (await tenant_api.get("/api/milk/prices", headers=owner.headers())).json()
    assert (await status_of(tenant_api, owner))["declared_cows"] == 90
    assert [float(price["price_per_liter"]) for price in prices] == [11]


async def test_the_declared_herd_can_be_corrected_later(
    tenant_api: AsyncClient, owner: Account
) -> None:
    await answer(tenant_api, owner, cows=800)

    async def correct(cows: int | None) -> Response:
        return await tenant_api.patch(
            "/api/ranch", headers=owner.headers(), json={"target_cow_count": cows}
        )

    fixed = await correct(80)
    assert (fixed.status_code, fixed.json()["target_cow_count"]) == (200, 80)
    assert fixed.json()["name"] == "La Esperanza"
    assert (await correct(0)).status_code == 422
    assert (await correct(None)).status_code == 422
    assert (await status_of(tenant_api, owner))["declared_cows"] == 80


async def test_the_declared_herd_keeps_the_register_task_open(
    tenant_api: AsyncClient, owner: Account
) -> None:
    await answer(tenant_api, owner, cows=2)

    async def kinds() -> set[str]:
        tasks = await tenant_api.get("/api/tasks", headers=owner.headers())
        return {task["kind"] for task in tasks.json()["items"]}

    await register(tenant_api, owner, "1")
    assert "REGISTER_ANIMALS" in await kinds()
    await register(tenant_api, owner, "2")
    assert "REGISTER_ANIMALS" not in await kinds()


@pytest.mark.parametrize(
    "bad",
    [
        {"name": "  "},
        {"cows": 0},
        {"cows": 1.5},
        {"liters_per_day": 0},
        {"price_per_liter": 0},
        {"price_per_liter": 10.555},
    ],
)
async def test_a_bad_answer_saves_nothing(
    tenant_api: AsyncClient, owner: Account, bad: dict[str, Any]
) -> None:
    assert (await answer(tenant_api, owner, **bad)).status_code == 422
    assert (await status_of(tenant_api, owner))["step"] == "RANCH"


async def test_only_the_owner_answers_for_the_ranch(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    member = await sign_up(tenant_api, "member")
    assert (await answer(tenant_api, member, owner.ranch_id)).status_code == 403  # A stranger.
    await add_member(tenant_db, member, owner.ranch_id, Role.ADMINISTRADOR)

    refused = await answer(tenant_api, member, owner.ranch_id)
    assert (refused.status_code, refused.json()["detail"]) == (403, "owner_only")
    assert (await status_of(tenant_api, member, owner.ranch_id))["step"] == "FIRST_COW"
    assert (await status_of(tenant_api, owner))["step"] == "RANCH"


async def test_the_status_of_a_strangers_ranch_is_refused(
    tenant_api: AsyncClient, owner: Account
) -> None:
    stranger = await sign_up(tenant_api, "stranger")

    response = await tenant_api.get(STATUS, headers=stranger.headers(owner.ranch_id))

    assert response.status_code == 403


async def test_all_need_a_session(tenant_api: AsyncClient) -> None:
    assert (await tenant_api.get(STATUS)).status_code in (401, 403)
    assert (await tenant_api.put(RANCH, json=ANSWERS)).status_code in (401, 403)
    assert (await tenant_api.post(SEEN)).status_code in (401, 403)
