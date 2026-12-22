"""GET /history: the Historial feed, filtered and paged."""

import base64
import datetime as dt
import json
import uuid
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import Role
from smartbell.models import HistoryEntry
from smartbell.routes.animals import get_today
from tests.conftest import Account, add_member, sign_up

TODAY = dt.date(2026, 12, 20)


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    # The ranch's date, not the machine's: in the evening in Mexico, UTC is already tomorrow.
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def new_cow(
    api: AsyncClient, account: Account, control_id: str, ranch: uuid.UUID, **fields: Any
) -> str:
    body = {
        "control_id": control_id,
        "birth_date": "2022-01-15",
        "last_calving_date": "2026-06-01",
        "lactation_number": 2,
    } | fields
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
            "occurred_on": TODAY.isoformat(),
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
    # The vet owns a ranch of their own; on this one they are MEDICO, never DUENO.
    assert all(item["user"]["role"] == "MEDICO" for item in by_vet)
    by_owner = (await feed(tenant_api, owner, role="DUENO"))["items"]
    assert by_owner and all(item["user"]["id"] == str(owner.user_id) for item in by_owner)


async def test_search_by_cow_id_returns_only_its_entries(
    tenant_api: AsyncClient, owner: Account
) -> None:
    first = await new_cow(tenant_api, owner, "B-1", owner.ranch_id)
    second = await new_cow(tenant_api, owner, "B-2", owner.ranch_id)
    await new_cow(tenant_api, owner, "B-3", owner.ranch_id)
    group = await tenant_api.post("/api/groups", headers=owner.headers(), json={"name": "Lote"})
    moved = await tenant_api.post(
        f"/api/groups/{group.json()['id']}/animals",
        headers=owner.headers(),
        json={"animal_ids": [first, second]},
    )
    assert moved.status_code == 200, moved.text

    found = (await feed(tenant_api, owner, animal=" b-1 "))["items"]
    assert found
    assert all(first in [a["id"] for a in item["animals"]] for item in found)
    move = [item for item in found if len(item["animals"]) == 2]
    assert len(move) == 1  # the one entry that moved both cows
    assert move[0]["id"] in [
        i["id"] for i in (await feed(tenant_api, owner, animal="B-2"))["items"]
    ]
    third = (await feed(tenant_api, owner, animal="B-3"))["items"]
    assert third and move[0]["id"] not in [item["id"] for item in third]
    assert (await feed(tenant_api, owner, animal="nope"))["items"] == []


async def test_search_matches_part_of_the_id_or_name_like_the_vacas_search(
    tenant_api: AsyncClient, owner: Account
) -> None:
    test = await new_cow(tenant_api, owner, "Test-1", owner.ranch_id)
    one = await new_cow(tenant_api, owner, "00021", owner.ranch_id, name="Lucera")
    other = await new_cow(tenant_api, owner, "00030", owner.ranch_id)

    async def cows(text: str) -> set[str]:
        items = (await feed(tenant_api, owner, animal=text))["items"]
        return {a["id"] for item in items for a in item["animals"]}

    assert await cows("tes") == {test}  # part of the ID, any case
    assert await cows("1") == {test, one}
    assert await cows("luc") == {one}  # the name too
    assert await cows("%") == set()  # LIKE wildcards are plain text
    assert await cows("0003") == {other}
    # A cow taken off the ranch keeps its history, so the search still finds it.
    removed = await tenant_api.post(
        f"/api/animals/{other}/removal", headers=owner.headers(), json={"reason": "MUERTE"}
    )
    assert removed.status_code == 200, removed.text
    assert other in await cows("0003")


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
    earlier = await feed(tenant_api, owner, **{"to": "2026-02-28"})
    assert earlier["items"] == []
    # 06:00 UTC is midnight in Mexico City: the next ranch day, outside a range ending the 1st.
    await tenant_db.execute(
        update(HistoryEntry)
        .where(HistoryEntry.ranch_id == owner.ranch_id)
        .values(created_at=dt.datetime(2026, 3, 2, 6, tzinfo=dt.UTC))
    )
    await tenant_db.commit()
    assert (await feed(tenant_api, owner, **{"to": "2026-03-01"}))["items"] == []
    assert (await feed(tenant_api, owner, **{"from": "2026-03-02", "to": "2026-03-02"}))["items"]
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
    huge = base64.urlsafe_b64encode(json.dumps([10**30]).encode()).decode()
    for cursor in ("x", huge):
        bad = await tenant_api.get(
            "/api/history", headers=owner.headers(), params={"cursor": cursor}
        )
        assert bad.status_code == 422, cursor


async def test_another_ranchs_entries_never_show(tenant_api: AsyncClient, owner: Account) -> None:
    other = await sign_up(tenant_api, "other")
    await new_cow(tenant_api, other, "E-1", other.ranch_id)
    assert (await feed(tenant_api, owner))["items"] == []
    outsider = await tenant_api.get("/api/history", headers=owner.headers(other.ranch_id))
    assert outsider.status_code in (403, 404)
