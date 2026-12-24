"""GET /api/dashboard: the General board's counts, and the lists each tile opens."""

import datetime as dt
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import AnimalKind, ReproState, Role
from smartbell.models import Animal, Membership, Ranch, RanchSettings
from smartbell.routes.animals import get_today
from smartbell.schemas.dashboard import DashboardOut
from smartbell.seed.fixture_herd import seed_fixture_herd
from smartbell.services import dashboard, herd_counts
from smartbell.services.animals import AnimalFilters, list_animals, projection_of
from tests.conftest import Account, RanchPair, add_member, sign_up

TODAY = dt.date(2026, 11, 20)


def ago(days: int) -> str:
    return (TODAY - dt.timedelta(days=days)).isoformat()


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def add(api: AsyncClient, account: Account, control_id: str, **fields: Any) -> str:
    body = {"control_id": control_id, "birth_date": "2021-01-15"} | fields
    response = await api.post("/api/animals", headers=account.headers(), json=body)
    assert response.status_code == 201, response.text
    animal_id: str = response.json()["id"]
    return animal_id


async def fresh(api: AsyncClient, account: Account, control_id: str, days: int) -> str:
    """A cow that calved `days` ago."""
    return await add(api, account, control_id, last_calving_date=ago(days), lactation_number=1)


async def pregnant(api: AsyncClient, account: Account, control_id: str, served: int) -> str:
    """A cow confirmed pregnant to a service `served` days ago (283 days to calving)."""
    return await add(
        api,
        account,
        control_id,
        lactation_number=1,
        repro_stage="GESTANTE",
        repro_stage_date=ago(served - 40),
        last_service_date=ago(served),
    )


async def heat(api: AsyncClient, account: Account, cow: str, days: int, **payload: Any) -> None:
    response = await api.post(
        f"/api/animals/{cow}/events",
        headers=account.headers(),
        json={"occurred_on": ago(days), "payload": {"type": "HEAT", **payload}},
    )
    assert response.status_code == 201, response.text


async def board(api: AsyncClient, account: Account, **params: str) -> dict[str, Any]:
    response = await api.get("/api/dashboard", headers=account.headers(), params=params)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def ids(rows: list[dict[str, Any]]) -> list[str]:
    return [row["control_id"] for row in rows]


async def test_the_heat_watch_splits_first_cycles_from_later_ones(
    tenant_api: AsyncClient, owner: Account
) -> None:
    # The default window is 7 days around each 21-day cycle: days 18-24, 39-45, 60-66…
    await fresh(tenant_api, owner, "primero", 21)
    await fresh(tenant_api, owner, "primero-abre", 18)
    await fresh(tenant_api, owner, "primero-cierra", 24)
    await fresh(tenant_api, owner, "segundo", 42)
    await fresh(tenant_api, owner, "sexto", 126)
    await fresh(tenant_api, owner, "antes", 17)
    await fresh(tenant_api, owner, "entre-ciclos", 25)
    # Asked for on her first cycle and not seen: the next one is a follow-up.
    missed = await fresh(tenant_api, owner, "no-observado", 42)
    await heat(tenant_api, owner, missed, 21, outcome="NOT_OBSERVED")
    # In her return-to-heat watch, but served: that one stays in Tareas.
    bull = await add(tenant_api, owner, "Toro 1", sex="MACHO")
    served = await fresh(tenant_api, owner, "servida", 81)
    await heat(
        tenant_api, owner, served, 21, outcome="INSEMINATED", clean=True, bull_id=bull, method="IA"
    )

    body = await board(tenant_api, owner)

    assert ids(body["heat"]["first"]) == ["primero", "primero-abre", "primero-cierra"]
    assert ids(body["heat"]["later"]) == ["no-observado", "segundo", "sexto"]
    # Together, every cow whose own page says her expected heat includes today.
    due = set()
    rows = await tenant_api.get(
        "/api/animals", headers=owner.headers(), params={"kind": "VACA", "page_size": 100}
    )
    for row in rows.json()["items"]:
        detail = await tenant_api.get(f"/api/animals/{row['id']}", headers=owner.headers())
        window = detail.json()["projection"]["next_heat"]
        if window and window["start"] <= TODAY.isoformat() <= window["end"]:
            due.add(row["control_id"])
    assert due == set(ids(body["heat"]["first"]) + ids(body["heat"]["later"]))


async def test_the_split_follows_the_ranch_cycle_settings(
    tenant_api: AsyncClient, owner: Account, tenant_db: AsyncSession
) -> None:
    settings = await tenant_db.get_one(RanchSettings, owner.ranch_id)
    settings.heat_cycle_days = 30
    settings.heat_window_days = 3
    await tenant_db.commit()
    for days in (21, 29, 42, 60):
        await fresh(tenant_api, owner, str(days), days)

    body = await board(tenant_api, owner)

    assert ids(body["heat"]["first"]) == ["29"]
    assert ids(body["heat"]["later"]) == ["60"]


async def test_heifers_have_their_own_board(tenant_api: AsyncClient, owner: Account) -> None:
    # Heat alerts start at 13 months: Oct 18 is her first window, Sep 27 the one before last.
    await add(tenant_api, owner, "primer-celo", birth_date="2025-10-18")
    await add(tenant_api, owner, "segundo-celo", birth_date="2025-09-27")
    await fresh(tenant_api, owner, "vaca", 21)

    body = await board(tenant_api, owner, category="VAQUILLA")

    assert ids(body["heat"]["first"]) == ["primer-celo"]
    assert ids(body["heat"]["later"]) == ["segundo-celo"]
    assert body["counts"] == {"VACA": 1, "VAQUILLA": 2, "TORO": 0}
    assert body["distribution"] == {"total": 2, "pregnant": 0, "served": 0, "open": 2}


async def test_pregnancies_are_followed_toward_calving(
    tenant_api: AsyncClient, owner: Account
) -> None:
    await pregnant(tenant_api, owner, "lejos", 100)
    await pregnant(tenant_api, owner, "en-ventana", 281)
    await pregnant(tenant_api, owner, "atrasada", 290)
    await pregnant(tenant_api, owner, "seca", 240)
    # Dry at registration, with no date to count from: still pregnant, listed last.
    await add(tenant_api, owner, "sin-fecha", lactation_number=1, repro_stage="SECA")
    await add(
        tenant_api,
        owner,
        "sin-confirmar",
        lactation_number=1,
        repro_stage="SERVIDA",
        repro_stage_date=ago(38),
    )

    body = await board(tenant_api, owner)

    rows = body["pregnancies"]
    assert [(r["control_id"], r["days_to_calving"], r["due_now"]) for r in rows] == [
        ("atrasada", -7, False),
        ("en-ventana", 2, True),
        ("seca", 43, False),
        ("lejos", 183, False),
        ("sin-fecha", None, False),
    ]
    assert rows[1]["expected_calving_date"] == ago(-2)
    assert rows[1]["calving_window"] == {"start": ago(1), "end": ago(-5)}
    assert {r["repro_state"] for r in rows} == {"GESTANTE", "SECA"}
    assert body["distribution"] == {"total": 6, "pregnant": 5, "served": 1, "open": 0}


async def test_a_pregnancy_is_due_on_every_day_of_her_window_and_no_other(
    tenant_api: AsyncClient, owner: Account
) -> None:
    for served in (279, 280, 286, 287):  # 283 days of gestation, give or take 3.
        await pregnant(tenant_api, owner, str(served), served)
    rows = (await board(tenant_api, owner))["pregnancies"]
    assert {r["control_id"] for r in rows if r["due_now"]} == {"280", "286"}


async def test_the_donuts_filters_list_what_it_counts(
    tenant_api: AsyncClient, owner: Account
) -> None:
    await pregnant(tenant_api, owner, "prenada", 100)
    await fresh(tenant_api, owner, "abierta-1", 100)
    await fresh(tenant_api, owner, "abierta-2", 10)
    split = (await board(tenant_api, owner))["distribution"]
    for group, count in (("PRENADAS", split["pregnant"]), ("ABIERTAS", split["open"])):
        listed = await tenant_api.get(
            "/api/animals", headers=owner.headers(), params={"kind": "VACA", "repro_group": group}
        )
        assert listed.status_code == 200, listed.text
        assert listed.json()["total"] == count
    assert (split["pregnant"], split["open"]) == (1, 2)


@pytest.mark.parametrize("kind", [AnimalKind.VACA, AnimalKind.VAQUILLA])
async def test_every_tile_matches_the_fixture_herd_and_its_list(
    session: AsyncSession, kind: AnimalKind
) -> None:
    await seed_fixture_herd(session, TODAY)
    ranch_id = (await session.scalars(select(Ranch.id))).one()

    body = await dashboard.load(session, ranch_id, kind, TODAY)

    async def listed(**filters: Any) -> int:
        return (await list_animals(session, ranch_id, AnimalFilters(**filters)))[1]

    for counted, total in body.counts.items():
        assert await listed(kind=counted) == total > 0
    counts = await herd_counts.count_day(session, ranch_id, TODAY)
    assert body.counts[AnimalKind.VACA] == counts.active_cows
    assert body.counts[AnimalKind.VAQUILLA] == counts.heifers
    split = body.distribution
    assert await listed(kind=kind, health="ENFERMA") == body.sick
    assert await listed(kind=kind) == split.total
    assert await listed(kind=kind, repro_group="PRENADAS") == split.pregnant
    assert await listed(kind=kind, repro=ReproState.SERVIDA) == split.served
    assert await listed(kind=kind, repro_group="ABIERTAS") == split.open
    assert split.pregnant + split.served + split.open == split.total
    assert len(body.pregnancies) == split.pregnant

    # And each animal's own projection agrees.
    herd = [
        (animal, await projection_of(session, animal, TODAY))
        for animal in (await session.scalars(select(Animal).where(Animal.kind == kind))).all()
        if animal.removed_reason is None
    ]
    heats = {
        animal.id
        for animal, p in herd
        if p.next_heat and p.next_heat.start <= TODAY <= p.next_heat.end
    }
    watched = [row.id for row in (*body.heat.first, *body.heat.later)]
    assert len(watched) == len(set(watched))
    assert set(watched) == heats
    assert body.sick == sum(p.is_sick for _, p in herd)
    due = {a.id for a, p in herd if p.calving and p.calving.start <= TODAY <= p.calving.end}
    assert {row.id for row in body.pregnancies if row.due_now} == due
    if kind is AnimalKind.VACA:
        assert body.heat.first and body.heat.later  # Both halves of the tile have cows.
        assert due and body.sick and split.served and split.open


async def test_removed_animals_leave_the_board(tenant_api: AsyncClient, owner: Account) -> None:
    cow = await fresh(tenant_api, owner, "vendida", 21)
    await tenant_api.post(
        f"/api/animals/{cow}/removal", headers=owner.headers(), json={"reason": "VENTA_RASTRO"}
    )
    body = DashboardOut.model_validate(await board(tenant_api, owner))
    assert body.counts[AnimalKind.VACA] == body.distribution.total == 0
    assert body.heat.first == body.heat.later == []


async def test_a_board_shows_only_the_active_ranch(
    tenant_api: AsyncClient, ranch_pair: RanchPair
) -> None:
    headers = ranch_pair.owner.headers(ranch_pair.ranch_a)
    body = {
        "control_id": "0001",
        "birth_date": "2021-01-15",
        "last_calving_date": ago(21),
        "lactation_number": 1,
    }
    created = await tenant_api.post("/api/animals", headers=headers, json=body)
    assert created.status_code == 201, created.text

    in_a = await tenant_api.get("/api/dashboard", headers=headers)
    in_b = await tenant_api.get(
        "/api/dashboard", headers=ranch_pair.owner.headers(ranch_pair.ranch_b)
    )

    assert len(in_a.json()["heat"]["first"]) == 1
    assert in_b.json()["counts"]["VACA"] == 0
    assert in_b.json()["heat"]["first"] == []


async def test_the_board_needs_reports_view(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    member = await sign_up(tenant_api, "member")
    await add_member(tenant_db, member, owner.ranch_id, Role.TECNICO_CAMPO)
    answers = []
    for permission in ("ANIMALS_VIEW", "REPORTS_VIEW"):
        await tenant_db.execute(
            update(Membership)
            .where(Membership.user_id == member.user_id)
            .values(permissions=[permission])
        )
        await tenant_db.commit()
        answer = await tenant_api.get("/api/dashboard", headers=member.headers(owner.ranch_id))
        answers.append(answer.status_code)
    assert answers == [403, 200]


async def test_bulls_have_no_board(tenant_api: AsyncClient, owner: Account) -> None:
    response = await tenant_api.get(
        "/api/dashboard", headers=owner.headers(), params={"category": "TORO"}
    )
    assert response.status_code == 422
