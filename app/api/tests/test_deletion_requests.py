"""Deletion requests: someone with ANIMALS_DELETE approves (delete + re-project) or rejects them,
and a review task asks them to."""

import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import DeletionRequestStatus, GroupPreset, Role, TaskKind, TaskStatus
from smartbell.models import DeletionRequest, Event, Task
from tests.conftest import Account, add_member, sign_up
from tests.test_events import (
    ILLNESS,
    TODAY,
    new_cow,
    pinned_today,  # noqa: F401  (fixture)
    preset_group,
    recorded,
)


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


@pytest.fixture
async def tech(tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account) -> Account:
    account = await sign_up(tenant_api, "tecnico")
    await add_member(tenant_db, account, owner.ranch_id, Role.TECNICO_CAMPO)
    return account


async def _requested(
    api: AsyncClient, owner: Account, tech: Account, control_id: str = "0100"
) -> tuple[str, dict[str, Any], dict[str, Any]]:
    """A cow with an illness the técnico asked to delete: (animal id, written event, request)."""
    animal_id = await new_cow(api, owner, control_id)
    body = await recorded(api, owner, animal_id, ILLNESS)
    response = await api.delete(
        f"/api/animals/{animal_id}/events/{body['event']['id']}",
        headers=tech.headers(owner.ranch_id),
    )
    assert response.status_code == 202, response.text
    return animal_id, body, response.json()


async def _review_tasks(db: AsyncSession) -> list[Task]:
    db.expire_all()
    return list(await db.scalars(select(Task).where(Task.kind == TaskKind.DELETION_REVIEW)))


async def test_a_request_opens_one_review_task_for_the_animal(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    tech: Account,
) -> None:
    animal_id, body, _ = await _requested(tenant_api, owner, tech)
    again = await tenant_api.delete(
        f"/api/animals/{animal_id}/events/{body['event']['id']}",
        headers=tech.headers(owner.ranch_id),
    )

    assert again.status_code == 202
    [task] = await _review_tasks(tenant_db)
    assert task.status is TaskStatus.OPEN
    assert task.animal_id == uuid.UUID(animal_id)
    assert task.linked_event_id == uuid.UUID(body["event"]["id"])
    assert task.due_date == TODAY
    assert task.title == "Revisar solicitud para eliminar un registro de vaca 0100"


async def test_the_review_task_shows_only_to_who_may_decide_it(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    tech: Account,
) -> None:
    await _requested(tenant_api, owner, tech)
    params = {"from": TODAY.isoformat(), "to": TODAY.isoformat()}

    as_owner = await tenant_api.get("/api/tasks", headers=owner.headers(), params=params)
    as_tech = await tenant_api.get(
        "/api/tasks", headers=tech.headers(owner.ranch_id), params=params
    )

    assert "DELETION_REVIEW" in {task["kind"] for task in as_owner.json()["items"]}
    assert "DELETION_REVIEW" not in {task["kind"] for task in as_tech.json()["items"]}


async def test_the_review_task_cant_be_completed_by_hand(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    tech: Account,
) -> None:
    await _requested(tenant_api, owner, tech)
    [task] = await _review_tasks(tenant_db)

    response = await tenant_api.post(
        f"/api/tasks/{task.id}/complete", headers=owner.headers(), json={}
    )

    assert response.status_code == 409
    assert response.json()["detail"] == "closes_on_review"


async def test_the_approver_lists_pending_requests_with_their_event_and_animal(
    tenant_api: AsyncClient,
    owner: Account,
    tech: Account,
) -> None:
    animal_id, body, request = await _requested(tenant_api, owner, tech)

    response = await tenant_api.get("/api/deletion-requests", headers=owner.headers())

    assert response.status_code == 200, response.text
    [item] = response.json()
    assert item["id"] == request["id"]
    assert item["requested_by"] == str(tech.user_id)
    assert item["event"]["id"] == body["event"]["id"]
    assert item["event"]["type"] == "ILLNESS"
    assert item["animal_id"] == animal_id
    assert item["animal_control_id"] == "0100"
    assert item["animal_kind"] == "VACA"


async def test_the_bitacora_marks_an_event_waiting_for_deletion(
    tenant_api: AsyncClient,
    owner: Account,
    tech: Account,
) -> None:
    animal_id, body, _ = await _requested(tenant_api, owner, tech)

    response = await tenant_api.get(f"/api/animals/{animal_id}/events", headers=owner.headers())

    marked = {event["id"]: event["deletion_requested"] for event in response.json()}
    assert marked[body["event"]["id"]] is True
    assert list(marked.values()).count(True) == 1  # The ALTA isn't marked.


async def test_without_eliminar_vacas_requests_cant_be_listed_or_decided(
    tenant_api: AsyncClient,
    owner: Account,
    tech: Account,
) -> None:
    _, _, request = await _requested(tenant_api, owner, tech)
    headers = tech.headers(owner.ranch_id)

    listed = await tenant_api.get("/api/deletion-requests", headers=headers)
    approved = await tenant_api.post(
        f"/api/deletion-requests/{request['id']}/approve", headers=headers
    )
    rejected = await tenant_api.post(
        f"/api/deletion-requests/{request['id']}/reject", headers=headers
    )

    assert [listed.status_code, approved.status_code, rejected.status_code] == [403, 403, 403]


async def test_a_medico_may_decide_like_the_owner(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    tech: Account,
) -> None:
    medico = await sign_up(tenant_api, "medico")
    await add_member(tenant_db, medico, owner.ranch_id, Role.MEDICO)
    _, _, request = await _requested(tenant_api, owner, tech)

    response = await tenant_api.post(
        f"/api/deletion-requests/{request['id']}/reject", headers=medico.headers(owner.ranch_id)
    )

    assert response.status_code == 200, response.text
    assert response.json()["reviewed_by"] == str(medico.user_id)


async def test_approving_deletes_the_event_and_reprojects_the_animal(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    tech: Account,
) -> None:
    await preset_group(tenant_db, owner, GroupPreset.ENFERMAS)
    animal_id, body, request = await _requested(tenant_api, owner, tech)
    assert {alert["kind"] for alert in body["open_alerts"]} >= {"HEALTH"}

    response = await tenant_api.post(
        f"/api/deletion-requests/{request['id']}/approve", headers=owner.headers()
    )

    assert response.status_code == 200, response.text
    out = response.json()
    assert "HEALTH" not in {alert["kind"] for alert in out["open_alerts"]}
    assert out["animal"]["group_id"] is None  # Back out of ENFERMAS, where the illness put her.
    tenant_db.expire_all()
    assert await tenant_db.get(Event, uuid.UUID(body["event"]["id"])) is None
    stored = await tenant_db.get_one(DeletionRequest, uuid.UUID(request["id"]))
    assert stored.status is DeletionRequestStatus.APPROVED
    assert stored.event_id is None  # The event is gone; the decision is kept.
    assert stored.reviewed_by == owner.user_id and stored.reviewed_at is not None
    [task] = await _review_tasks(tenant_db)
    assert task.status is TaskStatus.DONE
    assert task.completion_rule == "deletion_approved"
    assert task.completed_by == owner.user_id
    listed = await tenant_api.get("/api/deletion-requests", headers=owner.headers())
    assert listed.json() == []
    log = await tenant_api.get(f"/api/animals/{animal_id}/events", headers=owner.headers())
    assert body["event"]["id"] not in {event["id"] for event in log.json()}


async def test_rejecting_keeps_the_event_and_records_who_and_when(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    tech: Account,
) -> None:
    animal_id, body, request = await _requested(tenant_api, owner, tech)

    response = await tenant_api.post(
        f"/api/deletion-requests/{request['id']}/reject", headers=owner.headers()
    )

    assert response.status_code == 200, response.text
    out = response.json()
    assert out["status"] == "REJECTED"
    assert out["event_id"] == body["event"]["id"]
    assert out["reviewed_by"] == str(owner.user_id)
    assert out["reviewed_at"] is not None
    tenant_db.expire_all()
    assert await tenant_db.get(Event, uuid.UUID(body["event"]["id"])) is not None
    [task] = await _review_tasks(tenant_db)
    assert task.status is TaskStatus.DONE
    assert task.completion_rule == "deletion_rejected"
    events = await tenant_api.get(f"/api/animals/{animal_id}/events", headers=owner.headers())
    assert not any(event["deletion_requested"] for event in events.json())


async def test_a_decided_request_cant_be_decided_again(
    tenant_api: AsyncClient,
    owner: Account,
    tech: Account,
) -> None:
    _, _, request = await _requested(tenant_api, owner, tech)
    url = f"/api/deletion-requests/{request['id']}"
    await tenant_api.post(f"{url}/reject", headers=owner.headers())

    approve = await tenant_api.post(f"{url}/approve", headers=owner.headers())
    reject = await tenant_api.post(f"{url}/reject", headers=owner.headers())

    assert [approve.status_code, reject.status_code] == [409, 409]
    assert approve.json()["detail"] == "request_closed"


async def test_after_a_rejection_the_member_may_ask_again(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    tech: Account,
) -> None:
    animal_id, body, request = await _requested(tenant_api, owner, tech)
    await tenant_api.post(f"/api/deletion-requests/{request['id']}/reject", headers=owner.headers())

    again = await tenant_api.delete(
        f"/api/animals/{animal_id}/events/{body['event']['id']}",
        headers=tech.headers(owner.ranch_id),
    )

    assert again.status_code == 202
    assert again.json()["id"] != request["id"]
    statuses = sorted(task.status for task in await _review_tasks(tenant_db))
    assert statuses == sorted([TaskStatus.DONE, TaskStatus.OPEN])


async def test_deleting_directly_approves_a_pending_request(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    tech: Account,
) -> None:
    animal_id, body, request = await _requested(tenant_api, owner, tech)

    response = await tenant_api.delete(
        f"/api/animals/{animal_id}/events/{body['event']['id']}", headers=owner.headers()
    )

    assert response.status_code == 200, response.text
    tenant_db.expire_all()
    stored = await tenant_db.get_one(DeletionRequest, uuid.UUID(request["id"]))
    assert stored.status is DeletionRequestStatus.APPROVED
    assert stored.reviewed_by == owner.user_id
    [task] = await _review_tasks(tenant_db)
    assert task.status is TaskStatus.DONE


async def test_another_ranchs_request_is_not_found(
    tenant_api: AsyncClient,
    owner: Account,
    tech: Account,
) -> None:
    _, _, request = await _requested(tenant_api, owner, tech)
    neighbour = await sign_up(tenant_api, "neighbour")

    listed = await tenant_api.get("/api/deletion-requests", headers=neighbour.headers())
    approve = await tenant_api.post(
        f"/api/deletion-requests/{request['id']}/approve", headers=neighbour.headers()
    )
    reject = await tenant_api.post(
        f"/api/deletion-requests/{request['id']}/reject", headers=neighbour.headers()
    )

    assert listed.json() == []
    assert [approve.status_code, reject.status_code] == [404, 404]
    assert approve.json()["detail"] == "request_not_found"


async def test_a_retired_animals_request_cant_be_approved_but_can_be_rejected(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    tech: Account,
) -> None:
    animal_id, body, request = await _requested(tenant_api, owner, tech)
    sold = await tenant_api.post(
        f"/api/animals/{animal_id}/removal",
        headers=owner.headers(),
        json={"reason": "VENTA_RASTRO"},
    )
    assert sold.status_code == 200, sold.text
    url = f"/api/deletion-requests/{request['id']}"

    approve = await tenant_api.post(f"{url}/approve", headers=owner.headers())

    assert approve.status_code == 409
    assert approve.json()["detail"] == "animal_removed"
    tenant_db.expire_all()
    stored = await tenant_db.get_one(DeletionRequest, uuid.UUID(request["id"]))
    assert stored.status is DeletionRequestStatus.PENDING and stored.reviewed_by is None
    assert await tenant_db.get(Event, uuid.UUID(body["event"]["id"])) is not None
    [task] = await _review_tasks(tenant_db)
    assert task.status is TaskStatus.OPEN

    reject = await tenant_api.post(f"{url}/reject", headers=owner.headers())

    assert reject.status_code == 200, reject.text
    [task] = await _review_tasks(tenant_db)
    assert task.completion_rule == "deletion_rejected"


async def test_deleting_the_animal_as_an_error_closes_its_pending_requests(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    tech: Account,
) -> None:
    animal_id, _, request = await _requested(tenant_api, owner, tech)

    response = await tenant_api.post(
        f"/api/animals/{animal_id}/removal",
        headers=owner.headers(),
        json={"reason": "ERROR_REGISTRO"},
    )

    assert response.status_code in (200, 204), response.text
    tenant_db.expire_all()
    stored = await tenant_db.get_one(DeletionRequest, uuid.UUID(request["id"]))
    assert stored.status is DeletionRequestStatus.APPROVED
    assert stored.event_id is None
    assert stored.reviewed_by == owner.user_id
    listed = await tenant_api.get("/api/deletion-requests", headers=owner.headers())
    assert listed.json() == []
