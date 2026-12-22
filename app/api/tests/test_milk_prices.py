"""The milk price log (`/api/milk/prices`): what the ranch is paid per litre over time."""

import datetime as dt
import uuid
from decimal import Decimal
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient, Response
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import Role
from smartbell.models import MilkPrice
from smartbell.routes.animals import get_today
from smartbell.services.milk import price_on
from tests.conftest import Account, RanchPair, add_member, sign_up

TODAY = dt.date(2026, 11, 20)
URL = "/api/milk/prices"


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def post(api: AsyncClient, account: Account, price: Any, day: str | None = None) -> Response:
    body = {"price_per_liter": price} | ({"effective_on": day} if day else {})
    return await api.post(URL, headers=account.headers(), json=body)


async def listed(api: AsyncClient, account: Account) -> list[tuple[str, str]]:
    response = await api.get(URL, headers=account.headers())
    assert response.status_code == 200, response.text
    return [(row["effective_on"], row["price_per_liter"]) for row in response.json()]


def field_error(response: Response) -> tuple[list[Any], str]:
    (error,) = response.json()["detail"]
    return error["loc"], error["type"]


async def test_prices_are_recorded_listed_newest_first_edited_and_deleted(
    tenant_api: AsyncClient, owner: Account
) -> None:
    first = await post(tenant_api, owner, "8.5", "2026-10-01")
    assert first.status_code == 200, first.text
    today = await post(tenant_api, owner, "9.25")  # No day: the ranch's today.
    assert today.json()["effective_on"] == TODAY.isoformat()
    await post(tenant_api, owner, "0", "2026-09-01")
    assert await listed(tenant_api, owner) == [
        ("2026-11-20", "9.25"),
        ("2026-10-01", "8.50"),
        ("2026-09-01", "0.00"),
    ]

    url = f"{URL}/{first.json()['id']}"
    edited = await tenant_api.patch(url, headers=owner.headers(), json={"price_per_liter": "8.75"})
    assert edited.status_code == 200, edited.text
    assert (edited.json()["effective_on"], edited.json()["price_per_liter"]) == (
        "2026-10-01",
        "8.75",
    )
    moved = await tenant_api.patch(
        url, headers=owner.headers(), json={"effective_on": "2026-10-05"}
    )
    assert moved.status_code == 200, moved.text
    assert ("2026-10-05", "8.75") in await listed(tenant_api, owner)

    deleted = await tenant_api.delete(url, headers=owner.headers())
    assert deleted.status_code == 204
    assert await listed(tenant_api, owner) == [("2026-11-20", "9.25"), ("2026-09-01", "0.00")]
    again = await tenant_api.delete(url, headers=owner.headers())
    assert (again.status_code, again.json()["detail"]) == (404, "milk_price_not_found")


async def test_adding_a_price_for_the_same_day_updates_it(
    tenant_api: AsyncClient, owner: Account
) -> None:
    first = await post(tenant_api, owner, "8.50", "2026-10-01")
    second = await post(tenant_api, owner, "8.90", "2026-10-01")
    assert second.json()["id"] == first.json()["id"]
    assert await listed(tenant_api, owner) == [("2026-10-01", "8.90")]


async def test_moving_a_price_onto_another_ones_day_is_refused(
    tenant_api: AsyncClient, owner: Account
) -> None:
    await post(tenant_api, owner, "8.50", "2026-10-01")
    other = await post(tenant_api, owner, "9.00", "2026-11-01")
    response = await tenant_api.patch(
        f"{URL}/{other.json()['id']}",
        headers=owner.headers(),
        json={"effective_on": "2026-10-01", "price_per_liter": "1"},
    )
    assert response.status_code == 409
    assert field_error(response) == (["body", "effective_on"], "price_date_taken")
    assert await listed(tenant_api, owner) == [("2026-11-01", "9.00"), ("2026-10-01", "8.50")]


async def test_a_future_day_is_refused(tenant_api: AsyncClient, owner: Account) -> None:
    added = await post(tenant_api, owner, "9", "2026-11-21")
    assert added.status_code == 422
    assert field_error(added) == (["body", "effective_on"], "date_in_future")
    stored = await post(tenant_api, owner, "9", "2026-11-19")
    moved = await tenant_api.patch(
        f"{URL}/{stored.json()['id']}",
        headers=owner.headers(),
        json={"effective_on": "2026-11-21"},
    )
    assert moved.status_code == 422
    assert await listed(tenant_api, owner) == [("2026-11-19", "9.00")]


@pytest.mark.parametrize("price", ["-0.01", "8.555", "1000000", "NaN", None])
async def test_a_bad_price_is_refused(tenant_api: AsyncClient, owner: Account, price: Any) -> None:
    assert (await post(tenant_api, owner, price)).status_code == 422
    assert await listed(tenant_api, owner) == []
    if price is not None:  # In an edit, null means "leave it".
        stored = await post(tenant_api, owner, "9")
        url = f"{URL}/{stored.json()['id']}"
        edit = await tenant_api.patch(url, headers=owner.headers(), json={"price_per_liter": price})
        assert edit.status_code == 422


@pytest.mark.parametrize("role", [Role.MEDICO, Role.NUTRIOLOGO, Role.TECNICO_CAMPO])
async def test_a_role_without_finances_gets_403(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, role: Role
) -> None:
    stored = await post(tenant_api, owner, "9", "2026-11-19")
    member = await sign_up(tenant_api, "member")
    await add_member(tenant_db, member, owner.ranch_id, role)
    headers = member.headers(owner.ranch_id)
    url = f"{URL}/{stored.json()['id']}"
    body = {"price_per_liter": "1"}
    responses = [
        await tenant_api.get(URL, headers=headers),
        await tenant_api.post(URL, headers=headers, json=body),
        await tenant_api.patch(url, headers=headers, json=body),
        await tenant_api.delete(url, headers=headers),
    ]
    assert [response.status_code for response in responses] == [403] * 4
    assert await listed(tenant_api, owner) == [("2026-11-19", "9.00")]


async def test_another_ranchs_prices_stay_apart(
    tenant_api: AsyncClient, ranch_pair: RanchPair
) -> None:
    a = ranch_pair.owner.headers(ranch_pair.ranch_a)
    b = ranch_pair.owner.headers(ranch_pair.ranch_b)
    body = {"price_per_liter": "9", "effective_on": "2026-10-01"}
    stored = await tenant_api.post(URL, headers=a, json=body)
    url = f"{URL}/{stored.json()['id']}"
    assert (await tenant_api.get(URL, headers=b)).json() == []
    edit = {"price_per_liter": "1"}
    assert (await tenant_api.patch(url, headers=b, json=edit)).status_code == 404
    assert (await tenant_api.delete(url, headers=b)).status_code == 404
    # The same day in the other ranch is its own price, not an update of this one.
    assert (await tenant_api.post(URL, headers=b, json=body | edit)).json()["id"] != (
        stored.json()["id"]
    )
    assert (await tenant_api.get(URL, headers=a)).json()[0]["price_per_liter"] == "9.00"


async def test_imported_prices_are_listed(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """The legacy import writes `milk_prices` rows directly, as here."""
    tenant_db.add(
        MilkPrice(
            id=uuid.uuid4(),
            ranch_id=owner.ranch_id,
            effective_on=dt.date(2024, 3, 1),
            price_per_liter=Decimal("7.80"),
        )
    )
    await tenant_db.commit()
    assert await listed(tenant_api, owner) == [("2024-03-01", "7.80")]


async def test_price_on_is_the_latest_on_or_before_the_day(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await post(tenant_api, owner, "8.50", "2026-10-01")
    await post(tenant_api, owner, "9.00", "2026-11-01")

    async def on(month: int, day: int) -> Decimal | None:
        price = await price_on(tenant_db, owner.ranch_id, dt.date(2026, month, day))
        return None if price is None else price.price_per_liter

    assert await on(9, 30) is None
    assert await on(10, 1) == Decimal("8.50")
    assert await on(10, 31) == Decimal("8.50")
    assert await on(11, 1) == Decimal("9.00")
    assert await on(11, 20) == Decimal("9.00")
    assert await price_on(tenant_db, uuid.uuid4(), TODAY) is None


async def test_an_imported_future_price_can_be_corrected(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    price_id = uuid.uuid4()
    tenant_db.add(
        MilkPrice(
            id=price_id,
            ranch_id=owner.ranch_id,
            effective_on=dt.date(2027, 1, 1),
            price_per_liter=Decimal("9.00"),
        )
    )
    await tenant_db.commit()
    response = await tenant_api.patch(
        f"{URL}/{price_id}",
        headers=owner.headers(),
        json={"effective_on": "2027-01-01", "price_per_liter": "9.10"},
    )
    assert response.status_code == 200, response.text
    assert await listed(tenant_api, owner) == [("2027-01-01", "9.10")]


async def test_an_administrator_may_read_and_record_prices(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    admin = await sign_up(tenant_api, "admin")
    await add_member(tenant_db, admin, owner.ranch_id, Role.ADMINISTRADOR)
    headers = admin.headers(owner.ranch_id)
    saved = await tenant_api.post(URL, headers=headers, json={"price_per_liter": "9"})
    assert saved.status_code == 200, saved.text
    assert len((await tenant_api.get(URL, headers=headers)).json()) == 1
