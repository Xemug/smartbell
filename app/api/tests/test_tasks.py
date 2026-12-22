"""The tasks engine (`tasks-engine`): automatic tasks from alerts, the onboarding and promo rules,
manual and recurring tasks, completion and the §3.3 display order. Time is frozen."""

import datetime as dt
import uuid
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.domain.repro import ReminderKind, ReminderSpec
from smartbell.enums import (
    AlertKind,
    AlertStatus,
    AnimalKind,
    AnimalStatus,
    RemovalReason,
    Role,
    TaskCategory,
    TaskFrequency,
    TaskKind,
    TaskSource,
    TaskStatus,
)
from smartbell.jobs.daily import run_ranch
from smartbell.models import Alert, Animal, Membership, RanchSettings, Task
from smartbell.routes.animals import get_today
from smartbell.services.alert_sync import animal_label, sync_reminders
from smartbell.services.tasks import next_due
from tests.conftest import Account, add_member, give_pro, sign_up

TODAY = dt.date(2026, 11, 3)


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def new_cow(api: AsyncClient, account: Account, control_id: str, **fields: Any) -> uuid.UUID:
    body = {
        "control_id": control_id,
        "birth_date": "2022-01-15",
        "last_calving_date": "2026-06-01",
        "lactation_number": 2,
    } | fields
    response = await api.post("/api/animals", headers=account.headers(), json=body)
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["id"])


async def heat_alert(db: AsyncSession, cow: uuid.UUID) -> Alert:
    rows = await db.scalars(
        select(Alert)
        .where(Alert.animal_id == cow, Alert.kind == AlertKind.HEAT)
        .order_by(Alert.window_start)
        .execution_options(populate_existing=True)
    )
    return next(iter(rows))


async def page(api: AsyncClient, account: Account, **params: str) -> dict[str, Any]:
    response = await api.get("/api/tasks", headers=account.headers(), params=params)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


async def listed(api: AsyncClient, account: Account, **params: str) -> list[dict[str, Any]]:
    body = await page(api, account, **params)
    assert body["next_cursor"] is None  # Unpaged: everything in one answer.
    rows: list[dict[str, Any]] = body["items"]
    return rows


async def every_page(
    api: AsyncClient, account: Account, limit: int, **params: str
) -> list[list[dict[str, Any]]]:
    """Walk the list `limit` at a time, following `next_cursor` to the end."""
    pages: list[list[dict[str, Any]]] = []
    cursor: str | None = None
    while True:
        extra = {"cursor": cursor} if cursor else {}
        body = await page(api, account, limit=str(limit), **params, **extra)
        assert len(body["items"]) <= limit
        pages.append(body["items"])
        cursor = body["next_cursor"]
        if cursor is None:
            return pages
        assert len(pages) < 50, "paging never ends"


async def manual(api: AsyncClient, account: Account, **fields: Any) -> dict[str, Any]:
    body = {"title": "Hacer inventario de farmacia", "due_date": TODAY.isoformat()} | fields
    response = await api.post("/api/tasks", headers=account.headers(), json=body)
    assert response.status_code == 201, response.text
    created: dict[str, Any] = response.json()
    return created


# --- Automatic tasks from alerts -----------------------------------------------------------------


async def test_a_heat_alert_produces_one_observe_task_and_no_entro_negates_it(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    heat = await heat_alert(tenant_db, cow)
    # The daily job twice: still one open task for the alert.
    for _ in range(2):
        await run_ranch(tenant_db, owner.ranch_id, TODAY)
        await tenant_db.commit()

    window = {"from": heat.window_start.isoformat(), "to": heat.window_start.isoformat()}
    heat_tasks = [t for t in await listed(tenant_api, owner, **window) if t["alert_id"]]
    heat_tasks = [t for t in heat_tasks if t["alert_id"] == str(heat.id)]
    assert len(heat_tasks) == 1
    [task] = heat_tasks
    assert (task["kind"], task["title"], task["category"], task["animal_control_id"]) == (
        "HEAT_OBSERVE",
        "Observar el celo de vaca 0100",
        "REPRODUCCION",
        "0100",
    )

    response = await tenant_api.post(
        f"/api/tasks/{task['id']}/complete", headers=owner.headers(), json={"negated": True}
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["task"]["status"], body["task"]["completed_by"]) == ("DONE", str(owner.user_id))
    heat = await heat_alert(tenant_db, cow)
    assert (heat.status, heat.resolved_by) == (AlertStatus.NEGATED, owner.user_id)
    again = await tenant_api.post(
        f"/api/tasks/{task['id']}/complete", headers=owner.headers(), json={}
    )
    assert (again.status_code, again.json()["detail"]) == (409, "closed")


async def test_completing_a_heat_task_with_its_event_records_and_links_it(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    heat = await heat_alert(tenant_db, cow)
    task_id = await tenant_db.scalar(select(Task.id).where(Task.alert_id == heat.id))
    event = {
        "occurred_on": TODAY.isoformat(),
        "payload": {"type": "HEAT", "outcome": "NOT_INSEMINATED", "clean": True},
    }

    response = await tenant_api.post(
        f"/api/tasks/{task_id}/complete", headers=owner.headers(), json={"event": event}
    )

    assert response.status_code == 200, response.text
    body = response.json()
    event_id = body["event"]["event"]["id"]
    assert body["task"]["status"] == "DONE"
    assert body["task"]["linked_event_id"] == event_id
    heat = await heat_alert(tenant_db, cow)
    assert heat.status is not AlertStatus.PENDING
    assert str(heat.resulting_event_id) == event_id


async def test_resolving_the_alert_closes_its_task(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    heat = await heat_alert(tenant_db, cow)

    response = await tenant_api.post(
        f"/api/alerts/{heat.id}/resolve", headers=owner.headers(), json={"status": "CONFIRMED"}
    )

    assert response.status_code == 200, response.text
    task = await tenant_db.scalar(
        select(Task).where(Task.alert_id == heat.id).execution_options(populate_existing=True)
    )
    assert task is not None and task.status is TaskStatus.DONE


async def test_completing_an_alert_task_needs_events_record(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    heat = await heat_alert(tenant_db, cow)
    task_id = await tenant_db.scalar(select(Task.id).where(Task.alert_id == heat.id))
    viewer = await sign_up(tenant_api, "viewer")
    tenant_db.add(
        Membership(
            user_id=viewer.user_id,
            ranch_id=owner.ranch_id,
            role=Role.TECNICO_CAMPO,
            permissions=["ANIMALS_VIEW"],
        )
    )
    await tenant_db.commit()

    response = await tenant_api.post(
        f"/api/tasks/{task_id}/complete",
        headers=viewer.headers(owner.ranch_id),
        json={"negated": True},
    )

    assert response.status_code == 403
    assert (await heat_alert(tenant_db, cow)).status is AlertStatus.PENDING


# --- Manual and recurring tasks ------------------------------------------------------------------


async def test_completing_a_daily_task_creates_tomorrows_instance(
    tenant_api: AsyncClient, owner: Account
) -> None:
    created = await manual(tenant_api, owner, frequency="DAILY", notes="Antes de las 8")

    response = await tenant_api.post(
        f"/api/tasks/{created['id']}/complete", headers=owner.headers(), json={}
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["task"]["status"] == "DONE"
    following = body["next_task"]
    assert following["due_date"] == (TODAY + dt.timedelta(days=1)).isoformat()
    assert (
        following["title"],
        following["frequency"],
        following["notes"],
        following["status"],
    ) == (
        created["title"],
        "DAILY",
        "Antes de las 8",
        "OPEN",
    )
    tomorrow = (TODAY + dt.timedelta(days=1)).isoformat()
    ids = [t["id"] for t in await listed(tenant_api, owner, **{"from": tomorrow, "to": tomorrow})]
    assert following["id"] in ids


async def test_a_one_off_task_has_no_next_instance(tenant_api: AsyncClient, owner: Account) -> None:
    created = await manual(tenant_api, owner)
    response = await tenant_api.post(
        f"/api/tasks/{created['id']}/complete", headers=owner.headers(), json={}
    )
    assert response.status_code == 200, response.text
    assert response.json()["next_task"] is None


@pytest.mark.parametrize(
    ("due", "frequency", "expected"),
    [
        (TODAY, TaskFrequency.DAILY, TODAY + dt.timedelta(days=1)),
        (TODAY - dt.timedelta(days=3), TaskFrequency.DAILY, TODAY + dt.timedelta(days=1)),
        (TODAY + dt.timedelta(days=2), TaskFrequency.DAILY, TODAY + dt.timedelta(days=3)),
        (TODAY, TaskFrequency.WEEKLY, TODAY + dt.timedelta(days=7)),
        (dt.date(2026, 10, 31), TaskFrequency.MONTHLY, dt.date(2026, 11, 30)),
        (dt.date(2026, 12, 15), TaskFrequency.MONTHLY, dt.date(2027, 1, 15)),
        (TODAY, TaskFrequency.ONCE, None),
    ],
)
def test_next_due(due: dt.date, frequency: TaskFrequency, expected: dt.date | None) -> None:
    assert next_due(due, frequency, TODAY) == expected


async def test_manual_tasks_edit_and_delete_but_automatic_ones_do_not(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    created = await manual(tenant_api, owner, animal_id=str(cow), category="SALUD")
    url = f"/api/tasks/{created['id']}"

    edited = await tenant_api.patch(
        url, headers=owner.headers(), json={"title": "Revisar pezuñas", "notes": None}
    )
    cleared = await tenant_api.patch(url, headers=owner.headers(), json={"title": None})
    deleted = await tenant_api.delete(url, headers=owner.headers())
    again = await tenant_api.delete(url, headers=owner.headers())

    assert edited.status_code == 200, edited.text
    assert (edited.json()["title"], edited.json()["animal_control_id"]) == (
        "Revisar pezuñas",
        "0100",
    )
    assert cleared.status_code == 422
    assert (deleted.status_code, deleted.json()["status"]) == (200, "DELETED")
    assert again.status_code == 409
    heat = await heat_alert(tenant_db, cow)
    auto_id = await tenant_db.scalar(select(Task.id).where(Task.alert_id == heat.id))
    refused = await tenant_api.delete(f"/api/tasks/{auto_id}", headers=owner.headers())
    assert (refused.status_code, refused.json()["detail"]) == (409, "not_manual")


async def test_tasks_stay_on_their_ranch(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    other = await sign_up(tenant_api, "other")
    foreign_cow = await new_cow(tenant_api, other, "9999")
    stranger = await sign_up(tenant_api, "stranger")
    theirs = await manual(tenant_api, other)

    bad_animal = await tenant_api.post(
        "/api/tasks",
        headers=owner.headers(),
        json={"title": "x", "due_date": TODAY.isoformat(), "animal_id": str(foreign_cow)},
    )
    bad_assignee = await tenant_api.post(
        "/api/tasks",
        headers=owner.headers(),
        json={
            "title": "x",
            "due_date": TODAY.isoformat(),
            "assignee_user_id": str(stranger.user_id),
        },
    )
    read = await tenant_api.get(f"/api/tasks/{theirs['id']}", headers=owner.headers())
    complete = await tenant_api.post(
        f"/api/tasks/{theirs['id']}/complete", headers=owner.headers(), json={}
    )

    assert [bad_animal.status_code, bad_assignee.status_code] == [422, 422]
    assert [read.status_code, complete.status_code] == [404, 404]
    assert theirs["id"] not in [t["id"] for t in await listed(tenant_api, owner)]


async def test_a_task_can_be_assigned_to_a_member(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    vet = await sign_up(tenant_api, "vet")
    await add_member(tenant_db, vet, owner.ranch_id, Role.MEDICO)
    created = await manual(tenant_api, owner, assignee_user_id=str(vet.user_id))
    assert created["assignee_user_id"] == str(vet.user_id)


# --- Display order (§3.3) ------------------------------------------------------------------------


async def test_within_a_day_health_then_reproduction_then_user_tasks(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    day = TODAY + dt.timedelta(days=200)  # Past every alert the sign-up opens.

    def task(kind: TaskKind, source: TaskSource, title: str, **fields: Any) -> Task:
        return Task(
            ranch_id=owner.ranch_id, source=source, kind=kind, title=title, due_date=day, **fields
        )

    tenant_db.add_all(
        [
            task(TaskKind.MANUAL, TaskSource.MANUAL, "A recurring", frequency=TaskFrequency.DAILY),
            task(TaskKind.MANUAL, TaskSource.MANUAL, "A user task"),
            task(TaskKind.HEAT_OBSERVE, TaskSource.AUTOMATIC, "Observar el celo"),
            task(TaskKind.CALVING_OBSERVE, TaskSource.AUTOMATIC, "Observar parto"),
            task(TaskKind.HEALTH_FOLLOWUP, TaskSource.AUTOMATIC, "Seguimiento"),
            task(TaskKind.REGISTER_ANIMALS, TaskSource.SYSTEM, "Registrar mis vacas"),
        ]
    )
    # The day before, so date beats priority.
    tenant_db.add(
        Task(
            ranch_id=owner.ranch_id,
            source=TaskSource.MANUAL,
            kind=TaskKind.MANUAL,
            title="Yesterday's user task",
            due_date=day - dt.timedelta(days=1),
            category=TaskCategory.OTRA,
        )
    )
    await tenant_db.commit()

    rows = await listed(
        tenant_api,
        owner,
        **{"from": (day - dt.timedelta(days=1)).isoformat(), "to": day.isoformat()},
    )

    assert [row["title"] for row in rows] == [
        "Yesterday's user task",
        "Registrar mis vacas",
        "Seguimiento",
        "Observar el celo",
        "Observar parto",
        "A user task",
        "A recurring",
    ]
    assert [row["priority"] for row in rows] == [3, 0, 1, 2, 2, 3, 4]


async def test_the_onboarding_and_promo_tasks_lead_and_trail_today(
    tenant_api: AsyncClient, owner: Account
) -> None:
    manual_task = await manual(tenant_api, owner)
    today = TODAY.isoformat()

    rows = await listed(tenant_api, owner, **{"from": today, "to": today})

    kinds = [row["kind"] for row in rows]
    assert kinds[:2] == ["ONBOARDING_TUTORIAL", "REGISTER_ANIMALS"]
    assert kinds[-1] == "BUY_PLAN" and rows[-1]["promo"] is True
    assert manual_task["id"] in [row["id"] for row in rows]


# --- Onboarding and promo rules ------------------------------------------------------------------


async def _declare(db: AsyncSession, account: Account, cows: int) -> None:
    settings = await db.get_one(RanchSettings, account.ranch_id)
    settings.target_cow_count = cows
    await db.commit()


async def _kinds(api: AsyncClient, account: Account) -> list[str]:
    return [row["kind"] for row in await listed(api, account)]


async def test_register_animals_disappears_once_registered_cows_reach_the_declared_count(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await _declare(tenant_db, owner, 2)
    assert "REGISTER_ANIMALS" in await _kinds(tenant_api, owner)

    await new_cow(tenant_api, owner, "0100")
    assert "REGISTER_ANIMALS" in await _kinds(tenant_api, owner)

    await new_cow(tenant_api, owner, "0101")
    assert "REGISTER_ANIMALS" not in await _kinds(tenant_api, owner)
    done = await tenant_db.scalar(
        select(Task).where(Task.ranch_id == owner.ranch_id, Task.kind == TaskKind.REGISTER_ANIMALS)
    )
    assert done is not None
    assert (done.status, done.completion_rule) == (
        TaskStatus.DONE,
        "registered_ge_declared_or_plan",
    )
    # Reading again doesn't bring it back.
    assert "REGISTER_ANIMALS" not in await _kinds(tenant_api, owner)


async def test_a_plan_closes_register_animals_and_buy_plan(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await _declare(tenant_db, owner, 10)
    assert {"REGISTER_ANIMALS", "BUY_PLAN"} <= set(await _kinds(tenant_api, owner))

    await give_pro(tenant_db, owner)

    assert {"REGISTER_ANIMALS", "BUY_PLAN"}.isdisjoint(await _kinds(tenant_api, owner))


async def test_rule_tasks_refuse_a_click_but_the_tutorial_takes_one(
    tenant_api: AsyncClient, owner: Account
) -> None:
    rows = {row["kind"]: row for row in await listed(tenant_api, owner)}

    def complete(kind: str) -> Any:
        return tenant_api.post(
            f"/api/tasks/{rows[kind]['id']}/complete", headers=owner.headers(), json={}
        )

    for kind in ("REGISTER_ANIMALS", "BUY_PLAN"):
        refused = await complete(kind)
        assert (refused.status_code, refused.json()["detail"]) == (409, "closes_on_rule")
    tutorial = await complete("ONBOARDING_TUTORIAL")
    assert tutorial.status_code == 200, tutorial.text
    # Once done, it isn't made again.
    assert "ONBOARDING_TUTORIAL" not in await _kinds(tenant_api, owner)


async def test_first_event_appears_with_the_first_cow_and_closes_with_an_event(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    assert "FIRST_EVENT" not in await _kinds(tenant_api, owner)
    # Registering her writes an ALTA, which doesn't count as her first event.
    cow = await new_cow(tenant_api, owner, "0100", last_calving_date=None, lactation_number=None)
    rows = {row["kind"]: row for row in await listed(tenant_api, owner)}
    first = rows["FIRST_EVENT"]
    assert first["title"] == "Registrar primer evento de mi primer vaca - 0100"
    assert first["animal_id"] == str(cow)

    event = {
        "occurred_on": TODAY.isoformat(),
        "payload": {"type": "HEAT", "outcome": "NOT_OBSERVED"},
        "description": "No se vio",
    }
    response = await tenant_api.post(
        f"/api/tasks/{first['id']}/complete", headers=owner.headers(), json={"event": event}
    )

    assert response.status_code == 200, response.text
    assert response.json()["task"]["completion_rule"] == "ranch_has_event"
    assert "FIRST_EVENT" not in await _kinds(tenant_api, owner)


async def test_the_daily_job_runs_the_rules_too(tenant_db: AsyncSession, owner: Account) -> None:
    await run_ranch(tenant_db, owner.ranch_id, TODAY)
    await tenant_db.commit()
    kinds = set(
        await tenant_db.scalars(
            select(Task.kind).where(Task.ranch_id == owner.ranch_id, Task.status == TaskStatus.OPEN)
        )
    )
    assert {TaskKind.ONBOARDING_TUTORIAL, TaskKind.REGISTER_ANIMALS, TaskKind.BUY_PLAN} <= kinds


# --- Review fixes --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("due", "day", "today", "expected"),
    [
        (dt.date(2027, 1, 31), 31, dt.date(2027, 1, 31), dt.date(2027, 2, 28)),
        (dt.date(2027, 2, 28), 31, dt.date(2027, 2, 28), dt.date(2027, 3, 31)),
        (dt.date(2027, 2, 28), 30, dt.date(2027, 2, 28), dt.date(2027, 3, 30)),
        (dt.date(2026, 1, 31), 31, dt.date(2026, 6, 10), dt.date(2026, 6, 30)),
    ],
)
def test_a_monthly_series_keeps_its_day(
    due: dt.date, day: int, today: dt.date, expected: dt.date
) -> None:
    assert next_due(due, TaskFrequency.MONTHLY, today, day) == expected


def test_next_due_survives_the_calendars_ends() -> None:
    assert next_due(dt.date.max, TaskFrequency.DAILY, TODAY) is None
    assert next_due(dt.date.min, TaskFrequency.DAILY, TODAY) == TODAY + dt.timedelta(days=1)


async def test_a_monthly_task_on_the_31st_comes_back_to_the_31st(
    tenant_api: AsyncClient, tenant_app: FastAPI, owner: Account
) -> None:
    created = await manual(tenant_api, owner, frequency="MONTHLY", due_date="2027-01-31")
    tenant_app.dependency_overrides[get_today] = lambda: dt.date(2027, 1, 31)
    feb = (
        await tenant_api.post(
            f"/api/tasks/{created['id']}/complete", headers=owner.headers(), json={}
        )
    ).json()["next_task"]
    tenant_app.dependency_overrides[get_today] = lambda: dt.date(2027, 2, 28)
    mar = (
        await tenant_api.post(f"/api/tasks/{feb['id']}/complete", headers=owner.headers(), json={})
    ).json()["next_task"]
    assert (feb["due_date"], mar["due_date"]) == ("2027-02-28", "2027-03-31")


async def test_a_task_whose_cow_left_can_still_be_renamed(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    created = await manual(tenant_api, owner, animal_id=str(cow))
    animal = await tenant_db.get_one(Animal, cow)
    animal.status = AnimalStatus.REMOVED
    animal.removed_reason = RemovalReason.VENTA_RASTRO
    await tenant_db.commit()

    renamed = await tenant_api.patch(
        f"/api/tasks/{created['id']}", headers=owner.headers(), json={"title": "Nuevo"}
    )
    pointed = await tenant_api.patch(
        f"/api/tasks/{created['id']}", headers=owner.headers(), json={"animal_id": str(cow)}
    )

    assert renamed.status_code == 200, renamed.text
    assert pointed.status_code == 422


async def test_first_event_follows_the_first_cow_still_on_the_ranch(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    first = await new_cow(tenant_api, owner, "0001")
    await listed(tenant_api, owner)
    second = await new_cow(tenant_api, owner, "0002")
    animal = await tenant_db.get_one(Animal, first)
    animal.status = AnimalStatus.REMOVED
    animal.removed_reason = RemovalReason.VENTA_RASTRO
    await tenant_db.commit()

    rows = {row["kind"]: row for row in await listed(tenant_api, owner)}

    assert rows["FIRST_EVENT"]["animal_id"] == str(second)
    assert rows["FIRST_EVENT"]["title"] == "Registrar primer evento de mi primer vaca - 0002"


async def test_first_event_refuses_a_bookkeeping_event(
    tenant_api: AsyncClient, owner: Account
) -> None:
    await new_cow(tenant_api, owner, "0001")
    rows = {row["kind"]: row for row in await listed(tenant_api, owner)}
    event = {
        "occurred_on": TODAY.isoformat(),
        "payload": {"type": "GROUP_CHANGE", "group_id": str(uuid.uuid4())},
    }
    response = await tenant_api.post(
        f"/api/tasks/{rows['FIRST_EVENT']['id']}/complete",
        headers=owner.headers(),
        json={"event": event},
    )
    assert response.status_code in (409, 422), response.text
    assert "FIRST_EVENT" in await _kinds(tenant_api, owner)


# --- Titles name the animal by its kind ----------------------------------------------------------


async def test_a_heifers_heat_task_calls_her_a_vaquilla(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    heifer = await new_cow(
        tenant_api,
        owner,
        "0150",
        birth_date="2025-08-01",
        last_calving_date=None,
        lactation_number=None,
    )
    animal = await tenant_db.get_one(Animal, heifer)
    assert animal.kind is AnimalKind.VAQUILLA

    titles = set(
        await tenant_db.scalars(
            select(Task.title).where(Task.animal_id == heifer, Task.alert_id.is_not(None))
        )
    )

    assert "Observar el celo de vaquilla 0150" in titles
    assert not any("vaca" in title for title in titles)


async def test_open_alert_task_titles_follow_the_animal(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    heat = await heat_alert(tenant_db, cow)
    task = await tenant_db.scalar(select(Task).where(Task.alert_id == heat.id))
    assert task is not None
    task.title = "Observar el celo de vaca 0100 (old copy)"
    animal = await tenant_db.get_one(Animal, cow)
    animal.control_id = "0100-B"
    await tenant_db.commit()

    await run_ranch(tenant_db, owner.ranch_id, TODAY)
    await tenant_db.commit()

    task = await tenant_db.get_one(Task, task.id, populate_existing=True)
    assert task.title == "Observar el celo de vaca 0100-B"


@pytest.mark.parametrize(
    ("kind", "noun"),
    [
        (AnimalKind.VACA, "vaca"),
        (AnimalKind.VAQUILLA, "vaquilla"),
        (AnimalKind.TORO, "toro"),
        (AnimalKind.BECERRO, "becerro"),
        (AnimalKind.NOVILLO, "novillo"),
    ],
)
def test_every_kind_has_its_noun(kind: AnimalKind, noun: str) -> None:
    assert animal_label(Animal(kind=kind, control_id="7")) == f"{noun} 7"


async def test_open_reminder_task_titles_follow_the_animal(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    animal = await tenant_db.get_one(Animal, cow)
    spec = ReminderSpec(ReminderKind.HEIFER_TO_REGISTER, TODAY)
    await sync_reminders(tenant_db, animal, [spec])
    await tenant_db.flush()

    animal.control_id = "0100-B"
    await sync_reminders(tenant_db, animal, [spec])
    await tenant_db.flush()

    title = await tenant_db.scalar(
        select(Task.title).where(Task.animal_id == cow, Task.kind == TaskKind.HEIFER_TO_REGISTER)
    )
    assert title == "Registrar la cría de vaca 0100-B"


async def test_the_first_event_title_follows_an_edited_control_id(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await new_cow(tenant_api, owner, "0100")
    await listed(tenant_api, owner)
    animal = await tenant_db.get_one(Animal, cow)
    animal.control_id = "0100-B"
    await tenant_db.commit()

    rows = {row["kind"]: row for row in await listed(tenant_api, owner)}

    assert rows["FIRST_EVENT"]["title"] == "Registrar primer evento de mi primer vaca - 0100-B"


# --- Paging and the overdue view (tasks-api-paging-and-overdue-view-for-the-home-list) ----------

FAR = TODAY + dt.timedelta(days=200)  # Past every alert and rule task the sign-up opens.


def _add(
    db: AsyncSession,
    account: Account,
    title: str,
    due: dt.date,
    kind: TaskKind = TaskKind.MANUAL,
    source: TaskSource = TaskSource.MANUAL,
    **fields: Any,
) -> Task:
    task = Task(
        ranch_id=account.ranch_id, source=source, kind=kind, title=title, due_date=due, **fields
    )
    db.add(task)
    return task


async def _spread(db: AsyncSession, account: Account) -> None:
    """Seven tasks over three days, with priority, kind and title ties to break."""
    for offset, title, kind, source in [
        (0, "Comprar sal", TaskKind.MANUAL, TaskSource.MANUAL),
        (0, "Observar el celo", TaskKind.HEAT_OBSERVE, TaskSource.AUTOMATIC),
        (0, "Seguimiento", TaskKind.HEALTH_FOLLOWUP, TaskSource.AUTOMATIC),
        (1, "Arreglar cerca", TaskKind.MANUAL, TaskSource.MANUAL),
        (1, "arreglar bebedero", TaskKind.MANUAL, TaskSource.MANUAL),
        (2, "Arreglar cerca", TaskKind.MANUAL, TaskSource.MANUAL),
        (2, "Arreglar cerca", TaskKind.MANUAL, TaskSource.MANUAL),
    ]:
        _add(db, account, title, FAR + dt.timedelta(days=offset), kind, source)
    await db.commit()


def _ids(rows: list[dict[str, Any]]) -> list[str]:
    return [row["id"] for row in rows]


@pytest.mark.parametrize("limit", [1, 2, 3, 7, 50])
async def test_paging_walks_the_same_order_as_one_answer(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, limit: int
) -> None:
    await _spread(tenant_db, owner)
    span = {"from": FAR.isoformat()}
    whole = await listed(tenant_api, owner, **span)

    pages = await every_page(tenant_api, owner, limit, **span)

    assert len(whole) == 7
    assert all(len(p) == limit for p in pages[:-1])  # Only the last page may be short.
    assert [row["id"] for p in pages for row in p] == _ids(whole)


async def test_a_page_ends_with_no_cursor_when_nothing_follows(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await _spread(tenant_db, owner)

    full = await page(tenant_api, owner, limit="7", **{"from": FAR.isoformat()})

    assert (len(full["items"]), full["next_cursor"]) == (7, None)


async def test_paging_is_stable_across_inserts_and_completions(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await _spread(tenant_db, owner)
    span = {"from": FAR.isoformat()}
    first = await page(tenant_api, owner, limit="3", **span)
    shown = _ids(first["items"])
    # Meanwhile: a task lands before the cursor, another after it, and a shown one is completed.
    _add(tenant_db, owner, "Antes", FAR)  # Day 0, a user task: sorts before what page 1 showed.
    later = _add(tenant_db, owner, "Después", FAR + dt.timedelta(days=1))
    await tenant_db.commit()
    done = await tenant_api.post(
        f"/api/tasks/{shown[0]}/complete", headers=owner.headers(), json={}
    )
    assert done.status_code == 200, done.text

    rest: list[str] = []
    cursor = first["next_cursor"]
    while cursor:
        body = await page(tenant_api, owner, limit="3", cursor=cursor, **span)
        rest += _ids(body["items"])
        cursor = body["next_cursor"]

    assert not set(rest) & set(shown)  # Nothing repeats…
    assert str(later.id) in rest  # …what landed after the cursor still comes…
    assert len(rest) == 7 - 3 + 1  # …and nothing that was due after the cursor is skipped.


async def test_the_overdue_view_lists_open_past_tasks_newest_day_first(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    yesterday, older = TODAY - dt.timedelta(days=1), TODAY - dt.timedelta(days=5)
    _add(tenant_db, owner, "Hace cinco días", older)
    _add(tenant_db, owner, "Ayer, usuario", yesterday)
    _add(tenant_db, owner, "Ayer, salud", yesterday, TaskKind.HEALTH_FOLLOWUP, TaskSource.AUTOMATIC)
    _add(tenant_db, owner, "Hoy", TODAY)  # Not overdue yet.
    _add(tenant_db, owner, "Ayer, hecha", yesterday, status=TaskStatus.DONE)
    await tenant_db.commit()

    rows = await listed(tenant_api, owner, overdue="true")
    pages = await every_page(tenant_api, owner, 1, overdue="true")

    assert [row["title"] for row in rows] == ["Ayer, salud", "Ayer, usuario", "Hace cinco días"]
    assert [row["id"] for p in pages for row in p] == _ids(rows)
    # `from` still bounds it, and a `from` after yesterday leaves nothing overdue.
    recent = await listed(tenant_api, owner, overdue="true", **{"from": yesterday.isoformat()})
    assert [row["title"] for row in recent] == ["Ayer, salud", "Ayer, usuario"]
    assert await listed(tenant_api, owner, overdue="true", **{"from": TODAY.isoformat()}) == []


async def test_the_calendar_day_query_still_answers_one_day(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await _spread(tenant_db, owner)
    day = (FAR + dt.timedelta(days=1)).isoformat()

    rows = await listed(tenant_api, owner, **{"from": day, "to": day})

    assert [row["title"] for row in rows] == ["arreglar bebedero", "Arreglar cerca"]


@pytest.mark.parametrize(
    "params",
    [
        {"overdue": "true", "to": TODAY.isoformat()},
        {"overdue": "true", "status": "DONE"},
        {"cursor": "not-a-cursor"},
        {"cursor": "WyJhIiwxLDIsMywieCIsInkiXQ"},  # Well-formed JSON, but not a task id.
        {"cursor": "WyJhIiwwLDAsMCwieCIsIjAwMDAwMDAwLTAwMDAtMDAwMC0wMDAwLTAwMDAwMDAwMDAwMCJd"},
        {"limit": "0"},
        {"limit": "201"},
        {"cursor": "x" * 4097},
    ],
)
async def test_bad_paging_parameters_are_refused(
    tenant_api: AsyncClient, owner: Account, params: dict[str, str]
) -> None:
    response = await tenant_api.get("/api/tasks", headers=owner.headers(), params=params)
    assert response.status_code == 422, response.text


async def test_a_cursor_only_works_in_the_direction_it_was_read(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    await _spread(tenant_db, owner)
    for offset in (1, 2):
        _add(tenant_db, owner, "Vencida", TODAY - dt.timedelta(days=offset))
    await tenant_db.commit()
    forward = await page(tenant_api, owner, limit="1", **{"from": FAR.isoformat()})
    back = await page(tenant_api, owner, limit="1", overdue="true")

    crossed = [
        await tenant_api.get(
            "/api/tasks",
            headers=owner.headers(),
            params={"overdue": "true", "cursor": forward["next_cursor"]},
        ),
        await tenant_api.get(
            "/api/tasks", headers=owner.headers(), params={"cursor": back["next_cursor"]}
        ),
    ]

    assert [r.status_code for r in crossed] == [422, 422]


async def test_paging_stays_on_the_ranch(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    other = await sign_up(tenant_api, "other")
    await _spread(tenant_db, owner)
    await _spread(tenant_db, other)
    _add(tenant_db, other, "Vencida ajena", TODAY - dt.timedelta(days=1))
    await tenant_db.commit()
    rows = await tenant_db.scalars(select(Task).where(Task.ranch_id == owner.ranch_id))
    mine = {str(task.id) for task in rows}
    span = {"from": FAR.isoformat()}

    pages = await every_page(tenant_api, owner, 2, **span)
    overdue = await listed(tenant_api, owner, overdue="true")
    # Their cursor on my list: a place in the order, never their tasks.
    theirs = await page(tenant_api, other, limit="2", **span)
    borrowed = await page(tenant_api, owner, cursor=theirs["next_cursor"], **span)

    assert {row["id"] for p in pages for row in p} <= mine
    assert len([row for p in pages for row in p]) == 7
    assert overdue == []
    assert borrowed["items"] and set(_ids(borrowed["items"])) <= mine


@pytest.mark.parametrize("limit", [1, 4, 5])
async def test_paging_over_many_days_matches_one_answer_both_ways(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, limit: int
) -> None:
    # Uneven days (0 to 3 tasks each), forward and in the overdue view, so pages end on, before
    # and past the day each page's read is bounded by.
    for offset in range(1, 13):
        for n in range(offset % 4):
            _add(tenant_db, owner, f"Futura {n}", FAR + dt.timedelta(days=offset))
            _add(tenant_db, owner, f"Vencida {n}", TODAY - dt.timedelta(days=offset))
    await tenant_db.commit()

    for params in ({"from": FAR.isoformat()}, {"overdue": "true"}):
        whole = await listed(tenant_api, owner, **params)
        pages = await every_page(tenant_api, owner, limit, **params)
        assert len(whole) == 18
        assert [row["id"] for p in pages for row in p] == _ids(whole)
        assert all(len(p) == limit for p in pages[:-1])


@pytest.mark.parametrize("letter", ["é", "🐄", "ΐ", '"'])  # ΐ casefolds to three characters.
async def test_a_cursor_after_the_longest_title_still_works(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, letter: str
) -> None:
    longest = await manual(tenant_api, owner, title=letter * 200, due_date=FAR.isoformat())
    later = _add(tenant_db, owner, "Después", FAR + dt.timedelta(days=1))
    await tenant_db.commit()
    span = {"from": FAR.isoformat()}

    first = await page(tenant_api, owner, limit="1", **span)
    second = await page(tenant_api, owner, limit="1", cursor=first["next_cursor"], **span)

    assert _ids(first["items"]) == [longest["id"]]
    assert _ids(second["items"]) == [str(later.id)]


# --- Missing SINIIGA (`siniiga-compliance`) ------------------------------------------------------


async def _answer(api: AsyncClient, account: Account, has_numbers: bool) -> None:
    response = await api.patch(
        "/api/ranch", headers=account.headers(), json={"has_siniiga_numbers": has_numbers}
    )
    assert response.status_code == 200, response.text


async def _siniiga_tasks(api: AsyncClient, account: Account) -> list[dict[str, Any]]:
    return [row for row in await listed(api, account) if row["kind"] == "MISSING_SINIIGA"]


async def _give_number(api: AsyncClient, account: Account, animal: uuid.UUID, number: str) -> None:
    response = await api.patch(
        f"/api/animals/{animal}", headers=account.headers(), json={"siniiga": number}
    )
    assert response.status_code == 200, response.text


async def test_a_ranch_with_its_numbers_gets_one_task_until_none_are_missing(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    neighbour = await sign_up(tenant_api, "neighbour")
    await new_cow(tenant_api, neighbour, "0900")  # Never counted here.
    await _answer(tenant_api, owner, True)
    assert await _siniiga_tasks(tenant_api, owner) == []  # No animals, so none are missing.
    first = await new_cow(tenant_api, owner, "0100")
    second = await new_cow(tenant_api, owner, "0101")

    for _ in range(2):  # Reading again, or the daily job, never adds another.
        await run_ranch(tenant_db, owner.ranch_id, TODAY)
        await tenant_db.commit()
        [task] = await _siniiga_tasks(tenant_api, owner)
    assert (task["title"], task["source"]) == ("Agregar el SINIIGA de 2 animales", "SYSTEM")
    refused = await tenant_api.post(
        f"/api/tasks/{task['id']}/complete", headers=owner.headers(), json={}
    )
    assert (refused.status_code, refused.json()["detail"]) == (409, "closes_on_rule")

    await _give_number(tenant_api, owner, first, "1412345678")
    # The open detail counts again too, without going through the list.
    detail = await tenant_api.get(f"/api/tasks/{task['id']}", headers=owner.headers())
    assert detail.json()["title"] == "Agregar el SINIIGA de 1 animal"
    [same] = await _siniiga_tasks(tenant_api, owner)
    assert (same["id"], same["title"]) == (task["id"], "Agregar el SINIIGA de 1 animal")

    await _give_number(tenant_api, owner, second, "1412345679")
    assert await _siniiga_tasks(tenant_api, owner) == []
    closed = await tenant_db.get_one(Task, uuid.UUID(task["id"]), populate_existing=True)
    assert (closed.status, closed.completion_rule) == (TaskStatus.DONE, "no_missing_siniiga")

    # Another animal without a number brings one back.
    await new_cow(tenant_api, owner, "0102")
    [again] = await _siniiga_tasks(tenant_api, owner)
    assert again["id"] != task["id"]


async def test_the_daily_job_opens_and_closes_the_siniiga_task(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """Read from the database: `GET /tasks` runs the rules itself, so it would hide a job that
    doesn't."""
    await _answer(tenant_api, owner, True)
    cow = await new_cow(tenant_api, owner, "0100")

    async def after_the_job() -> list[tuple[str, TaskStatus]]:
        await run_ranch(tenant_db, owner.ranch_id, TODAY)
        await tenant_db.commit()
        rows = await tenant_db.execute(
            select(Task.title, Task.status).where(
                Task.ranch_id == owner.ranch_id, Task.kind == TaskKind.MISSING_SINIIGA
            )
        )
        return [(title, status) for title, status in rows]

    title = "Agregar el SINIIGA de 1 animal"
    for _ in range(2):  # A second run never adds another.
        assert await after_the_job() == [(title, TaskStatus.OPEN)]

    await _give_number(tenant_api, owner, cow, "1412345678")
    assert await after_the_job() == [(title, TaskStatus.DONE)]


async def test_a_ranch_without_its_numbers_gets_no_siniiga_task(
    tenant_api: AsyncClient, owner: Account
) -> None:
    await new_cow(tenant_api, owner, "0100")
    assert await _siniiga_tasks(tenant_api, owner) == []  # Not asked yet.
    await _answer(tenant_api, owner, False)
    assert await _siniiga_tasks(tenant_api, owner) == []

    await _answer(tenant_api, owner, True)
    assert len(await _siniiga_tasks(tenant_api, owner)) == 1
    await _answer(tenant_api, owner, False)  # Changing the answer drops it.
    assert await _siniiga_tasks(tenant_api, owner) == []


async def test_a_semen_only_bull_needs_no_siniiga(tenant_api: AsyncClient, owner: Account) -> None:
    await _answer(tenant_api, owner, True)
    bull = {"sex": "MACHO", "last_calving_date": None, "lactation_number": None}
    await new_cow(tenant_api, owner, "T-1", bull_availability="SEMEN", **bull)
    assert await _siniiga_tasks(tenant_api, owner) == []
    await new_cow(tenant_api, owner, "T-2", bull_availability="EN_RANCHO", **bull)
    [task] = await _siniiga_tasks(tenant_api, owner)
    assert task["title"] == "Agregar el SINIIGA de 1 animal"
