"""GET /history: the Historial feed, filtered and paged."""

import datetime as dt
import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import Role
from smartbell.models import HistoryEntry
from tests.conftest import Account, add_member, sign_up


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def new_cow(api: AsyncClient, account: Account, control_id: str, ranch: uuid.UUID) -> str:
    body = {
        "control_id": control_id,
        "birth_date": "2022-01-15",
        "last_calving_date": "2026-06-01",
        "lactation_number": 2,
    }
    response = await api.post("/api/animals", headers=account.headers(ranch), json=body)
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


async def feed(api: AsyncClient, account: Account, **params: str) -> dict[str, Any]:
    response = await api.get("/api/history", headers=account.headers(), params=params)
    assert response.status_code == 200, response.text
    return dict(response.json())


async def test_recording_and_moving_cows_fill_the_feed_by_category_and_role(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    vet = await sign_up(tenant_api, "vet")
    await add_member(tenant_db, vet, owner.ranch_id, Role.MEDICO)
    first = await new_cow(tenant_api, owner, "A-1", owner.ranch_id)
    await new_cow(tenant_api, vet, "A-2", owner.ranch_id)
    heat = await tenant_api.post(
        f"/api/animals/{first}/events",
        headers=vet.headers(owner.ranch_id),
        json={
            "occurred_on": dt.date.today().isoformat(),
            "payload": {"type": "HEAT", "outcome": "NOT_INSEMINATED", "clean": True},
        },
    )
    assert heat.status_code == 201, heat.text
    group = await tenant_api.post("/api/groups", headers=owner.headers(), json={"name": "Lote"})
    assert group.status_code == 201, group.text
    moved = await tenant_api.post(
        f"/api/groups/{group.json()['id']}/animals",
        headers=owner.headers(),
        json={"animal_ids": [first]},
    )
    assert moved.status_code == 200, moved.text

    everything = (await feed(tenant_api, owner))["items"]
    assert everything[0]["user"]["role"] == "DUENO"  # newest first: the move
    assert {item["category"] for item in everything} >= {"GANADO", "SALUD"}

    salud = (await feed(tenant_api, owner, category="SALUD"))["items"]
    assert salud and all(item["category"] == "SALUD" for item in salud)
    assert salud[0]["card"] == "A"
    assert salud[0]["animals"] == [{"id": first, "control_id": "A-1"}]

    by_vet = (await feed(tenant_api, owner, role="MEDICO"))["items"]
    assert by_vet and all(item["user"]["id"] == str(vet.user_id) for item in by_vet)


async def test_search_by_cow_id_returns_only_its_entries(
    tenant_api: AsyncClient, owner: Account
) -> None:
    first = await new_cow(tenant_api, owner, "B-1", owner.ranch_id)
    await new_cow(tenant_api, owner, "B-2", owner.ranch_id)
    found = (await feed(tenant_api, owner, animal=" b-1 "))["items"]
    assert found
    assert all(first in [a["id"] for a in item["animals"]] for item in found)
    assert (await feed(tenant_api, owner, animal="nope"))["items"] == []


async def test_date_range_uses_ranch_days(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await new_cow(tenant_api, owner, "C-1", owner.ranch_id)
    # 2026-03-02 03:00 UTC is still 2026-03-01 in Mexico City.
    await tenant_db.execute(
        update(HistoryEntry)
        .where(HistoryEntry.ranch_id == owner.ranch_id)
        .values(created_at=dt.datetime(2026, 3, 2, 3, tzinfo=dt.UTC))
    )
    await tenant_db.commit()
    day = await feed(tenant_api, owner, **{"from": "2026-03-01", "to": "2026-03-01"})
    assert [item["day"] for item in day["items"]] == ["2026-03-01"] * len(day["items"])
    assert day["items"]
    later = await feed(tenant_api, owner, **{"from": "2026-03-02"})
    assert later["items"] == []
    bad = await tenant_api.get(
        "/api/history", headers=owner.headers(), params={"from": "2026-03-02", "to": "2026-03-01"}
    )
    assert bad.status_code == 422


async def test_pages_with_a_cursor_without_repeats(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    for i in range(5):
        await new_cow(tenant_api, owner, f"D-{i}", owner.ranch_id)
    total = len(list(await tenant_db.scalars(select(HistoryEntry.id))))
    seen: list[str] = []
    params: dict[str, str] = {"limit": "2"}
    while True:
        page = await feed(tenant_api, owner, **params)
        seen += [item["id"] for item in page["items"]]
        if not page["next_cursor"]:
            break
        params["cursor"] = page["next_cursor"]
    assert len(seen) == len(set(seen)) == total
    bad = await tenant_api.get("/api/history", headers=owner.headers(), params={"cursor": "x"})
    assert bad.status_code == 422


async def test_another_ranchs_entries_never_show(tenant_api: AsyncClient, owner: Account) -> None:
    other = await sign_up(tenant_api, "other")
    await new_cow(tenant_api, other, "E-1", other.ranch_id)
    assert (await feed(tenant_api, owner))["items"] == []
    outsider = await tenant_api.get("/api/history", headers=owner.headers(other.ranch_id))
    assert outsider.status_code in (403, 404)
