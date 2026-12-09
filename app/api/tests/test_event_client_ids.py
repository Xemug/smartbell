"""Idempotent create with client ids (docs/roadmap/idempotent-event-create-with-client-ids.md):
the server half of the offline queue (docs/spikes/offline.md §3)."""

import uuid
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import Role
from smartbell.models import DeletedEvent, Event, HistoryEntry
from smartbell.routes.animals import get_today
from smartbell.services import events as events_service
from tests.conftest import Account, add_member, sign_up
from tests.test_events import (
    ILLNESS,
    TODAY,
    days,
    new_cow,
    post,
)

WEIGHT = {"type": "WEIGHT", "kg": 500}


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def count(db: AsyncSession, model: type[Any], **where: Any) -> int:
    query = select(func.count()).select_from(model)
    for name, value in where.items():
        query = query.where(getattr(model, name) == value)
    return int(await db.scalar(query) or 0)


async def test_a_replay_answers_the_stored_event_with_200_and_writes_nothing(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    animal_id = await new_cow(tenant_api, owner, "0100")
    client_id = str(uuid.uuid4())

    first = await post(tenant_api, owner, animal_id, ILLNESS, id=client_id)
    history = await count(tenant_db, HistoryEntry)
    again = await post(tenant_api, owner, animal_id, ILLNESS, id=client_id)

    assert first.status_code == 201, first.text
    assert again.status_code == 200, again.text
    assert first.json()["event"]["id"] == client_id
    assert again.json()["event"] == first.json()["event"]
    assert again.json()["derived"] == first.json()["derived"]
    assert again.json()["open_alerts"] == first.json()["open_alerts"]
    assert await count(tenant_db, Event, animal_id=uuid.UUID(animal_id), type="ILLNESS") == 1
    assert await count(tenant_db, HistoryEntry) == history


async def test_without_an_id_the_server_still_makes_one(
    tenant_api: AsyncClient, owner: Account
) -> None:
    animal_id = await new_cow(tenant_api, owner, "0100")

    response = await post(tenant_api, owner, animal_id, WEIGHT)

    assert response.status_code == 201
    uuid.UUID(response.json()["event"]["id"])


async def test_an_id_must_be_a_uuid(tenant_api: AsyncClient, owner: Account) -> None:
    animal_id = await new_cow(tenant_api, owner, "0100")

    response = await post(tenant_api, owner, animal_id, WEIGHT, id="not-a-uuid")

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "id"]


async def test_the_same_id_on_another_animal_is_a_conflict(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    first_cow = await new_cow(tenant_api, owner, "0100")
    second_cow = await new_cow(tenant_api, owner, "0101")
    client_id = str(uuid.uuid4())
    await post(tenant_api, owner, first_cow, WEIGHT, id=client_id)

    response = await post(tenant_api, owner, second_cow, WEIGHT, id=client_id)

    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "event_id_conflict", "reason": "other_animal"}
    assert await count(tenant_db, Event, animal_id=uuid.UUID(second_cow), type="WEIGHT") == 0


async def test_the_same_id_with_another_type_is_a_conflict(
    tenant_api: AsyncClient, owner: Account
) -> None:
    animal_id = await new_cow(tenant_api, owner, "0100")
    client_id = str(uuid.uuid4())
    await post(tenant_api, owner, animal_id, WEIGHT, id=client_id)

    response = await post(tenant_api, owner, animal_id, ILLNESS, id=client_id)

    assert response.status_code == 409
    assert response.json()["detail"]["reason"] == "other_type"


async def test_another_ranchs_id_is_a_conflict_and_shows_nothing_of_theirs(
    tenant_api: AsyncClient, owner: Account
) -> None:
    other = await sign_up(tenant_api, "other")
    theirs = await new_cow(tenant_api, other, "0100")
    mine = await new_cow(tenant_api, owner, "0100")
    client_id = str(uuid.uuid4())
    await post(tenant_api, other, theirs, WEIGHT, id=client_id)

    response = await post(tenant_api, owner, mine, WEIGHT, id=client_id)

    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "event_id_conflict", "reason": "other_animal"}
    assert theirs not in response.text


async def test_a_replay_of_a_deleted_event_does_not_bring_it_back(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    animal_id = await new_cow(tenant_api, owner, "0100")
    client_id = str(uuid.uuid4())
    await post(tenant_api, owner, animal_id, ILLNESS, id=client_id)
    deleted = await tenant_api.delete(
        f"/api/animals/{animal_id}/events/{client_id}", headers=owner.headers()
    )
    assert deleted.status_code == 200, deleted.text

    response = await post(tenant_api, owner, animal_id, ILLNESS, id=client_id)

    assert response.status_code == 409
    assert response.json()["detail"] == {"code": "event_id_conflict", "reason": "deleted"}
    assert await count(tenant_db, Event, id=uuid.UUID(client_id)) == 0
    assert await count(tenant_db, DeletedEvent, id=uuid.UUID(client_id)) == 1


async def test_a_replay_while_a_deletion_is_pending_answers_the_event(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    worker = await sign_up(tenant_api, "worker")
    await add_member(tenant_db, worker, owner.ranch_id, Role.TECNICO_CAMPO)
    animal_id = await new_cow(tenant_api, owner, "0100")
    client_id = str(uuid.uuid4())
    headers = worker.headers(owner.ranch_id)
    body = {"occurred_on": TODAY.isoformat(), "payload": ILLNESS, "id": client_id}
    created = await tenant_api.post(f"/api/animals/{animal_id}/events", headers=headers, json=body)
    assert created.status_code == 201, created.text
    asked = await tenant_api.delete(f"/api/animals/{animal_id}/events/{client_id}", headers=headers)
    assert asked.status_code == 202, asked.text

    again = await tenant_api.post(f"/api/animals/{animal_id}/events", headers=headers, json=body)

    assert again.status_code == 200, again.text
    assert again.json()["event"]["id"] == client_id
    assert await count(tenant_db, Event, animal_id=uuid.UUID(animal_id), type="ILLNESS") == 1


async def test_a_replay_answers_even_after_the_animal_was_removed(
    tenant_api: AsyncClient, owner: Account
) -> None:
    animal_id = await new_cow(tenant_api, owner, "0100")
    client_id = str(uuid.uuid4())
    await post(tenant_api, owner, animal_id, WEIGHT, id=client_id)
    removed = await tenant_api.post(
        f"/api/animals/{animal_id}/removal", headers=owner.headers(), json={"reason": "MUERTE"}
    )
    assert removed.status_code == 200, removed.text

    again = await post(tenant_api, owner, animal_id, WEIGHT, id=client_id)
    new = await post(tenant_api, owner, animal_id, WEIGHT, id=str(uuid.uuid4()))

    assert again.status_code == 200, again.text
    assert new.status_code == 409
    assert new.json()["detail"] == "animal_removed"


async def test_a_partly_saved_multi_body_save_resumes_where_it_stopped(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """The web saves an event and its follow-ups as several POSTs in one queued mutation. If
    the connection drops after the first, the replay sends them all again."""
    animal_id = await new_cow(tenant_api, owner, "0100")
    ids = [str(uuid.uuid4()) for _ in range(3)]
    bodies: list[dict[str, Any]] = [ILLNESS, WEIGHT, {"type": "WEIGHT", "kg": 510}]
    first = await post(tenant_api, owner, animal_id, bodies[0], id=ids[0])
    assert first.status_code == 201

    replayed = [
        await post(tenant_api, owner, animal_id, body, id=client_id)
        for body, client_id in zip(bodies, ids, strict=True)
    ]

    assert [response.status_code for response in replayed] == [200, 201, 201]
    assert [response.json()["event"]["id"] for response in replayed] == ids
    assert await count(tenant_db, Event, animal_id=uuid.UUID(animal_id), type="WEIGHT") == 2
    assert await count(tenant_db, Event, animal_id=uuid.UUID(animal_id), type="ILLNESS") == 1


async def test_racing_replays_both_get_the_stored_event(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Two sends of one id at the same moment: the loser's insert hits the primary key. Its
    savepoint rolls back (group move included) and it answers the winner's event."""
    animal_id = await new_cow(tenant_api, owner, "0100")
    client_id = str(uuid.uuid4())
    first = await post(tenant_api, owner, animal_id, WEIGHT, id=client_id)
    assert first.status_code == 201
    # The loser looked before the winner's commit: its first two lookups find nothing.
    real = events_service._replay
    calls = 0

    async def blind_then_real(*args: Any, **kwargs: Any) -> Any:
        nonlocal calls
        calls += 1
        return None if calls <= 2 else await real(*args, **kwargs)

    monkeypatch.setattr(events_service, "_replay", blind_then_real)

    again = await post(tenant_api, owner, animal_id, WEIGHT, id=client_id)

    assert calls == 3  # The insert failed on the key, then the stored event was answered.
    assert again.status_code == 200, again.text
    assert again.json()["event"]["id"] == client_id
    assert await count(tenant_db, Event, animal_id=uuid.UUID(animal_id), type="WEIGHT") == 1


async def test_a_racing_insert_on_another_animal_is_a_conflict(
    tenant_api: AsyncClient, owner: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    first_cow = await new_cow(tenant_api, owner, "0100")
    second_cow = await new_cow(tenant_api, owner, "0101")
    client_id = str(uuid.uuid4())
    await post(tenant_api, owner, first_cow, WEIGHT, id=client_id)
    real = events_service._replay
    calls = 0

    async def blind_then_real(*args: Any, **kwargs: Any) -> Any:
        nonlocal calls
        calls += 1
        return None if calls <= 2 else await real(*args, **kwargs)

    monkeypatch.setattr(events_service, "_replay", blind_then_real)

    response = await post(tenant_api, owner, second_cow, WEIGHT, id=client_id)

    assert response.status_code == 409
    assert response.json()["detail"]["reason"] == "other_animal"


async def test_an_integrity_error_without_a_client_id_is_not_swallowed(
    tenant_api: AsyncClient, owner: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    animal_id = await new_cow(tenant_api, owner, "0100")

    async def broken(*args: Any, **kwargs: Any) -> None:
        raise IntegrityError("insert", {}, Exception("boom"))

    monkeypatch.setattr(events_service, "_apply_group_change", broken)

    with pytest.raises(IntegrityError):
        await post(tenant_api, owner, animal_id, WEIGHT)


async def bull(api: AsyncClient, account: Account) -> str:
    response = await api.post(
        "/api/animals",
        headers=account.headers(),
        json={"control_id": "T1", "name": "Toro", "sex": "MACHO", "birth_date": "2020-01-01"},
    )
    assert response.status_code == 201, response.text
    bull_id: str = response.json()["id"]
    return bull_id


def service(bull_id: str) -> dict[str, Any]:
    return {
        "type": "HEAT",
        "outcome": "INSEMINATED",
        "clean": True,
        "bull_id": bull_id,
        "method": "IA",
    }


POSITIVE = {"type": "PREGNANCY_CHECK", "method": "TACTO", "result": "POSITIVE"}
CALVING = {"type": "CALVING", "calf_registered": False}


async def test_a_late_earlier_event_re_derives_a_later_calvings_timing(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """Offline, the service and its check (dated months ago) reach the server after the
    calving: the calving's timing ends as if they had arrived in date order."""
    bull_id = await bull(tenant_api, owner)
    late_cow = await new_cow(tenant_api, owner, "0100", last_calving_date="2025-06-01")
    calving = await post(tenant_api, owner, late_cow, CALVING)
    assert calving.status_code == 201, calving.text
    # Nothing tells the server she was due: the default.
    assert calving.json()["derived"]["calving_timing"] == "ESPERADO"
    for payload, on in ((service(bull_id), days(-270)), (POSITIVE, days(-230))):
        late = await post(tenant_api, owner, late_cow, payload, on=on)
        assert late.status_code == 201, late.text

    in_order_cow = await new_cow(tenant_api, owner, "0101", last_calving_date="2025-06-01")
    in_date_order: list[tuple[dict[str, Any], str | None]] = [
        (service(bull_id), days(-270)),
        (POSITIVE, days(-230)),
        (CALVING, None),
    ]
    for payload, when in in_date_order:
        response = await post(tenant_api, owner, in_order_cow, payload, on=when)
        assert response.status_code == 201, response.text
    in_order = response.json()["derived"]["calving_timing"]

    stored = await tenant_db.scalar(
        select(Event)
        .where(Event.id == uuid.UUID(calving.json()["event"]["id"]))
        .execution_options(populate_existing=True)
    )
    assert stored is not None
    assert in_order == "ANTICIPADO"  # Due in 13 days: the window is ±3.
    assert stored.payload["timing"] == in_order


async def test_editing_an_earlier_service_re_derives_a_later_calvings_timing(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """Edits follow the same rule as late arrivals: the calving's timing follows the events."""
    bull_id = await bull(tenant_api, owner)
    cow = await new_cow(tenant_api, owner, "0100", last_calving_date="2025-06-01")
    served = await post(tenant_api, owner, cow, service(bull_id), on=days(-270))
    await post(tenant_api, owner, cow, POSITIVE, on=days(-230))
    calving = await post(tenant_api, owner, cow, CALVING)
    assert calving.json()["derived"]["calving_timing"] == "ANTICIPADO"

    # The service was really 283 days ago: she calved on her due date.
    edited = await tenant_api.patch(
        f"/api/animals/{cow}/events/{served.json()['event']['id']}",
        headers=owner.headers(),
        json={"occurred_on": days(-283)},
    )

    assert edited.status_code == 200, edited.text
    stored = await tenant_db.scalar(
        select(Event)
        .where(Event.id == uuid.UUID(calving.json()["event"]["id"]))
        .execution_options(populate_existing=True)
    )
    assert stored is not None
    assert stored.payload["timing"] == "ESPERADO"
