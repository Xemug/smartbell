"""Data from ranch A never comes back while the active ranch is B.

Every ranch-scoped list endpoint adds one entry to `LIST_ENDPOINTS`: its path, and a function that
seeds rows in ranch A and returns the ids they should be listed under. The test then lists with
`X-Ranch-Id: B` (as a member of both) and checks that none of those ids appear, and lists with
`X-Ranch-Id: A` to check the seed really is visible there.

Every ranch-scoped route with something in its path adds one entry to `BY_ID`: how to name ranch
A's record and what to send. The test calls it from ranch B and expects a 404, never a 403, which
would say the record exists. A route left out of `BY_ID` fails `test_every_route_by_id_is_covered`.
"""

import datetime as dt
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import GroupType, Role
from smartbell.models import Group, Ranch
from smartbell.routes.animals import get_today
from tests.conftest import Account, RanchPair, add_member, sign_up
from tests.test_route_guards import RANCH_ROUTES

Seed = Callable[[RanchPair, AsyncClient, AsyncSession], Awaitable[set[str]]]


@dataclass(frozen=True)
class ListEndpoint:
    path: str
    seed: Seed
    id_key: str = "id"


async def _seed_members(pair: RanchPair, api: AsyncClient, db: AsyncSession) -> set[str]:
    return {str(pair.member_a.user_id)}


async def _seed_invitations(pair: RanchPair, api: AsyncClient, db: AsyncSession) -> set[str]:
    ranch = await db.get(Ranch, pair.ranch_a)
    assert ranch is not None
    ranch.plan_id = "pro"
    await db.commit()
    response = await api.post(
        "/api/ranch/invitations",
        headers=pair.owner.headers(pair.ranch_a),
        json={
            "email": "vet@example.com",
            "first_name": "Vet",
            "role": "MEDICO",
            "permissions": ["ANIMALS_VIEW"],
        },
    )
    assert response.status_code == 201, response.text
    return {response.json()["id"]}


async def _seed_groups(pair: RanchPair, api: AsyncClient, db: AsyncSession) -> set[str]:
    group = Group(ranch_id=pair.ranch_a, name="Lote A", type=GroupType.CUSTOM)
    db.add(group)
    await db.commit()
    return {str(group.id)}


async def _seed_siniiga_transfers(pair: RanchPair, api: AsyncClient, db: AsyncSession) -> set[str]:
    """Ranch A holds the number; a third ranch asks for it."""
    buyer = await sign_up(api, "buyer")
    cow = {"control_id": "1", "birth_date": "2022-01-15"}
    held = await api.post(
        "/api/animals",
        headers=pair.owner.headers(pair.ranch_a),
        json=cow | {"siniiga": "1412345678"},
    )
    assert held.status_code == 201, held.text
    asked = await api.post(
        "/api/siniiga-transfers",
        headers=buyer.headers(),
        json={"siniiga": "1412345678", "sale_date": "2024-01-15", "ranch_name": "B", "animal": cow},
    )
    assert asked.status_code == 201, asked.text
    return {asked.json()["request"]["id"]}


LIST_ENDPOINTS = [
    ListEndpoint("/api/ranch/members", _seed_members, id_key="user_id"),
    ListEndpoint("/api/ranch/invitations", _seed_invitations),
    ListEndpoint("/api/groups", _seed_groups),
    ListEndpoint("/api/siniiga-transfers", _seed_siniiga_transfers),
]


def _ids(body: Any, key: str) -> set[str]:
    rows = body["items"] if isinstance(body, dict) else body
    return {str(row[key]) for row in rows}


@pytest.mark.parametrize("endpoint", LIST_ENDPOINTS, ids=lambda e: e.path)
async def test_list_endpoints_never_leak_another_ranch(
    endpoint: ListEndpoint, ranch_pair: RanchPair, tenant_api: AsyncClient, tenant_db: AsyncSession
) -> None:
    seeded = await endpoint.seed(ranch_pair, tenant_api, tenant_db)

    in_a = await tenant_api.get(endpoint.path, headers=ranch_pair.owner.headers(ranch_pair.ranch_a))
    in_b = await tenant_api.get(endpoint.path, headers=ranch_pair.owner.headers(ranch_pair.ranch_b))

    assert in_a.status_code == in_b.status_code == 200, (in_a.text, in_b.text)
    assert seeded <= _ids(in_a.json(), endpoint.id_key)
    assert not seeded & _ids(in_b.json(), endpoint.id_key)


@pytest.mark.parametrize("endpoint", LIST_ENDPOINTS, ids=lambda e: e.path)
async def test_list_endpoints_refuse_a_ranch_the_caller_is_not_in(
    endpoint: ListEndpoint, ranch_pair: RanchPair, tenant_api: AsyncClient
) -> None:
    response = await tenant_api.get(
        endpoint.path, headers=ranch_pair.member_b.headers(ranch_pair.ranch_a)
    )

    assert response.status_code == 403


# --- One record, by its id ------------------------------------------------------------------------

TODAY = dt.date(2026, 11, 3)
DAY = TODAY.isoformat()


@pytest.fixture
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


async def _seed_records(pair: RanchPair, api: AsyncClient, db: AsyncSession) -> dict[str, str]:
    """One of everything in ranch A, by the name of the path parameter that takes it."""
    headers = pair.owner.headers(pair.ranch_a)

    async def post(path: str, body: dict[str, Any]) -> Any:
        response = await api.post(path, headers=headers, json=body)
        assert response.status_code in (200, 201), (path, response.text)
        return response.json()

    cow = {
        "control_id": "0100",
        "birth_date": "2022-01-15",
        "last_calving_date": "2026-06-01",
        "lactation_number": 2,
    }
    animal = (await post("/api/animals", cow))["id"]
    weight = {"occurred_on": DAY, "payload": {"type": "WEIGHT", "kg": 500}}
    event = (await post(f"/api/animals/{animal}/events", weight))["event"]["id"]
    # Another event, which a técnico asks to delete.
    second = (await post(f"/api/animals/{animal}/events", weight))["event"]["id"]
    tech = await sign_up(api, "tecnico")
    await add_member(db, tech, pair.ranch_a, Role.TECNICO_CAMPO)
    asked = await api.delete(
        f"/api/animals/{animal}/events/{second}", headers=tech.headers(pair.ranch_a)
    )
    assert asked.status_code == 202, asked.text
    auto = {"selection": "AUTO", "auto_filter": {"field": "BREED", "values": ["HOLSTEIN"]}}
    group = await post("/api/groups", {"name": "Lote A"} | auto)
    manual = await post("/api/groups", {"name": "Lote M", "selection": "MANUAL"})
    await post("/api/milk/herd-logs", {"date": DAY, "total_liters": 100})
    await post("/api/milk/cow-logs", {"date": DAY, "entries": [{"animal_id": animal, "liters": 9}]})
    price = await post("/api/milk/prices", {"effective_on": DAY, "price_per_liter": 9})
    task = await post("/api/tasks", {"title": "Revisar cerca", "due_date": DAY})
    [invitation] = await _seed_invitations(pair, api, db)
    [transfer] = await _seed_siniiga_transfers(pair, api, db)
    alerts = (await api.get("/api/alerts", headers=headers)).json()
    return {
        "animal_id": animal,
        "event_id": event,
        "request_id": asked.json()["id"],
        "group_id": group["id"],
        "manual_group_id": manual["id"],
        "day": DAY,
        "destination": "TANQUE",
        "price_id": price["id"],
        "task_id": task["id"],
        "invitation_id": invitation,
        "transfer_id": transfer,
        "alert_id": next(a["id"] for a in alerts if a["status"] == "PENDING"),
        "user_id": str(pair.member_a.user_id),
    }


# What to send with each route, or None. "{animal_id}" and the like are filled in from the seed.
BY_ID: dict[tuple[str, str], Any] = {
    ("GET", "/api/animals/{animal_id}"): None,
    ("PATCH", "/api/animals/{animal_id}"): {"name": "Lola"},
    ("POST", "/api/animals/{animal_id}/removal"): {"reason": "ERROR_REGISTRO"},
    ("GET", "/api/animals/{animal_id}/events"): None,
    ("POST", "/api/animals/{animal_id}/events"): {
        "occurred_on": DAY,
        "payload": {"type": "WEIGHT", "kg": 510},
    },
    ("PATCH", "/api/animals/{animal_id}/events/{event_id}"): {"comments": "Otra báscula"},
    ("DELETE", "/api/animals/{animal_id}/events/{event_id}"): None,
    ("GET", "/api/animals/{animal_id}/services"): None,
    ("POST", "/api/deletion-requests/{request_id}/approve"): None,
    ("POST", "/api/deletion-requests/{request_id}/reject"): None,
    ("POST", "/api/siniiga-transfers/{request_id}/confirm"): {},
    ("POST", "/api/siniiga-transfers/{request_id}/decline"): None,
    ("GET", "/api/groups/{group_id}"): None,
    ("PATCH", "/api/groups/{group_id}"): {"name": "Lote Z"},
    ("DELETE", "/api/groups/{group_id}"): None,
    ("POST", "/api/groups/{group_id}/animals"): {"animal_ids": ["{animal_id}"]},
    ("POST", "/api/groups/{group_id}/reevaluate"): None,
    ("DELETE", "/api/milk/herd-logs/{day}"): None,
    ("DELETE", "/api/milk/cow-logs/{animal_id}/{day}/{destination}"): None,
    ("GET", "/api/milk/cows/{animal_id}"): None,
    ("GET", "/api/milk/cows/{animal_id}/logs"): None,
    ("PATCH", "/api/milk/prices/{price_id}"): {"price_per_liter": 10},
    ("DELETE", "/api/milk/prices/{price_id}"): None,
    ("GET", "/api/tasks/{task_id}"): None,
    ("PATCH", "/api/tasks/{task_id}"): {"title": "Revisar bebedero"},
    ("DELETE", "/api/tasks/{task_id}"): None,
    ("POST", "/api/tasks/{task_id}/complete"): {},
    ("POST", "/api/alerts/{alert_id}/resolve"): {"status": "NEGATED"},
    ("DELETE", "/api/ranch/invitations/{invitation_id}"): None,
    ("PATCH", "/api/ranch/members/{user_id}"): {"role": "NUTRIOLOGO"},
    ("DELETE", "/api/ranch/members/{user_id}"): None,
}


def _fill(value: Any, ids: dict[str, str]) -> Any:
    if isinstance(value, dict):
        return {key: _fill(item, ids) for key, item in value.items()}
    if isinstance(value, list):
        return [_fill(item, ids) for item in value]
    return value.format(**ids) if isinstance(value, str) else value


def test_every_route_by_id_is_covered() -> None:
    assert {key for key in RANCH_ROUTES if "{" in key[1]} == set(BY_ID), (
        "Add the route to BY_ID in tests/test_ranch_isolation.py"
    )


@pytest.mark.usefixtures("pinned_today")
@pytest.mark.parametrize("key", BY_ID, ids=" ".join)
async def test_another_ranchs_record_is_not_found_by_its_id(
    key: tuple[str, str], ranch_pair: RanchPair, tenant_api: AsyncClient, tenant_db: AsyncSession
) -> None:
    ids = await _seed_records(ranch_pair, tenant_api, tenant_db)
    method, path = key
    if path.endswith("/{group_id}/animals"):
        ids["group_id"] = ids["manual_group_id"]  # An AUTO group picks its own cows.
    if path.startswith("/api/siniiga-transfers/"):
        ids["request_id"] = ids["transfer_id"]  # The other request_id is a deletion request.
    body = _fill(BY_ID[key], ids)
    stranger = await sign_up(tenant_api, "stranger")

    async def call(who: Account, ranch: uuid.UUID, ids: dict[str, str]) -> Any:
        return await tenant_api.request(
            method, path.format(**ids), headers=who.headers(ranch), json=body
        )

    # Both hold every permission in the ranch they name, so the 404 is about the record. The owner
    # may even open it, but from ranch A.
    for who, ranch in [(ranch_pair.owner, ranch_pair.ranch_b), (stranger, stranger.ranch_id)]:
        theirs = await call(who, ranch, ids)
        assert theirs.status_code == 404, theirs.text
        # The very answer an id nobody has gets.
        nobodys = {k: str(uuid.uuid4()) if k.endswith("_id") else v for k, v in ids.items()}
        assert (await call(who, ranch, nobodys)).json() == theirs.json()

    # The same call from ranch A works, so the 404s weren't about the request, and a
    # refused delete deleted nothing.
    own = await call(ranch_pair.owner, ranch_pair.ranch_a, ids)
    assert own.status_code < 300, own.text


@pytest.mark.usefixtures("pinned_today")
@pytest.mark.parametrize("method", ["PATCH", "DELETE"])
async def test_an_event_is_not_found_through_another_animal(
    method: str, ranch_pair: RanchPair, tenant_api: AsyncClient, tenant_db: AsyncSession
) -> None:
    """The test above stops at the animal. Here the animal is the caller's own, so the 404 is the
    event's: ranch B's cow, and then another cow of ranch A."""
    ids = await _seed_records(ranch_pair, tenant_api, tenant_db)
    cow = {"control_id": "0200", "birth_date": "2022-01-15"}
    body = {"comments": "Otra báscula"} if method == "PATCH" else None

    for ranch in (ranch_pair.ranch_b, ranch_pair.ranch_a):
        headers = ranch_pair.owner.headers(ranch)
        created = await tenant_api.post("/api/animals", headers=headers, json=cow)
        assert created.status_code == 201, created.text
        response = await tenant_api.request(
            method,
            f"/api/animals/{created.json()['id']}/events/{ids['event_id']}",
            headers=headers,
            json=body,
        )
        assert (response.status_code, response.json()) == (404, {"detail": "event_not_found"})


@pytest.mark.usefixtures("pinned_today")
async def test_an_animal_cant_join_another_ranchs_group(
    ranch_pair: RanchPair, tenant_api: AsyncClient, tenant_db: AsyncSession
) -> None:
    ids = await _seed_records(ranch_pair, tenant_api, tenant_db)
    headers = ranch_pair.owner.headers(ranch_pair.ranch_b)
    group = ids["manual_group_id"]
    cow = {"control_id": "0200", "birth_date": "2022-01-15"}

    born_in = await tenant_api.post("/api/animals", headers=headers, json=cow | {"group_id": group})
    animal = (await tenant_api.post("/api/animals", headers=headers, json=cow)).json()["id"]
    moved = await tenant_api.post(
        f"/api/animals/{animal}/events",
        headers=headers,
        json={"occurred_on": DAY, "payload": {"type": "GROUP_CHANGE", "to_group_id": group}},
    )

    for response in (born_in, moved):
        assert response.status_code == 422, response.text
        assert response.json()["detail"][0]["type"] == "group_not_found"
