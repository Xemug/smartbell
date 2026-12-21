"""The herd diet and feed cost overview (`herd-diet-and-feed-cost-overview`), on a hand-built herd.

Two Monday-start weeks, W1 = Nov 2-8 and W2 = Nov 9-15, all before today (Nov 20):

- A: "Alta producción", $50 and 20 kg a day, from Oct 20. Moved to P1 on Oct 1.
- B: "  alta   PRODUCCIÓN " (the same diet, spelt otherwise), $50 and 20 kg, from Nov 5 (so three
  days of W1 without a diet). Moved to P1 on Oct 1.
- C: "Seca", no cost, 10 kg, from Oct 1. In P1 from Oct 1, moved to P2 on Nov 9.
- D: never on a diet, never moved: her potrero is today's.
- E: "Alta producción" made alongside an illness, $40 and no kg, from Oct 1. In P1; removed
  Nov 12, so counted Nov 9-11 of W2.

Herd logs on Nov 3 (100 L) and Nov 4 (200 L); none in W2.
"""

import datetime as dt
import uuid
from decimal import Decimal
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import (
    AnimalStatus,
    BullAvailability,
    EventType,
    GroupPreset,
    MilkDestination,
    RemovalReason,
    Role,
)
from smartbell.models import Animal, Event, Group, Membership, MilkCowLog, MilkHerdLog
from smartbell.routes.animals import get_today
from smartbell.services.groups import ensure_general
from tests.conftest import Account, RanchPair, add_member, sign_up

TODAY = dt.date(2026, 11, 20)
OCT_1 = dt.date(2026, 10, 1)
W1 = {"granularity": "WEEK", "start": "2026-11-02", "end": "2026-11-15"}


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def add_cow(api: AsyncClient, account: Account, control_id: str) -> uuid.UUID:
    body = {
        "control_id": control_id,
        "birth_date": "2022-01-15",
        "last_calving_date": "2026-06-01",
        "lactation_number": 2,
    }
    response = await api.post("/api/animals", headers=account.headers(), json=body)
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["id"])


async def add_group(api: AsyncClient, account: Account, name: str) -> uuid.UUID:
    response = await api.post("/api/groups", headers=account.headers(), json={"name": name})
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["id"])


def event(
    ranch_id: uuid.UUID, animal_id: uuid.UUID, kind: EventType, on: dt.date, **payload: Any
) -> Event:
    return Event(
        id=uuid.uuid4(),
        ranch_id=ranch_id,
        animal_id=animal_id,
        type=kind,
        occurred_on=on,
        payload={"type": kind.value, **payload},
    )


def diet(on: dt.date, name: str, kg: float | None = None, cost: float | None = None) -> Any:
    details: dict[str, Any] = {"reason": "OTRA", "diet": name}
    if kg is not None:
        details["daily_kg"] = kg
    if cost is not None:
        details["daily_cost"] = cost
    return details


def move(to: uuid.UUID, frm: uuid.UUID | None = None) -> dict[str, Any]:
    return {"to_group_id": str(to)} | ({"from_group_id": str(frm)} if frm else {})


@pytest.fixture
async def herd(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> dict[str, uuid.UUID]:
    ranch = owner.ranch_id
    ids = {name: await add_cow(tenant_api, owner, name) for name in "ABCDE"}
    p1 = await add_group(tenant_api, owner, "Potrero 1")
    p2 = await add_group(tenant_api, owner, "Potrero 2")
    # Registered long ago: their ALTA (recorded today by the API) moves back to Oct 1.
    await tenant_db.execute(
        update(Event).where(Event.type == EventType.ALTA).values(occurred_on=OCT_1)
    )
    a, b, c, d, e = (ids[name] for name in "ABCDE")
    del d  # D has no record but her ALTA.
    tenant_db.add_all(
        [
            event(ranch, a, EventType.GROUP_CHANGE, OCT_1, **move(p1)),
            event(ranch, b, EventType.GROUP_CHANGE, OCT_1, **move(p1)),
            event(ranch, c, EventType.GROUP_CHANGE, OCT_1, **move(p1)),
            event(ranch, e, EventType.GROUP_CHANGE, OCT_1, **move(p1)),
            event(ranch, c, EventType.GROUP_CHANGE, dt.date(2026, 11, 9), **move(p2, p1)),
            event(
                ranch,
                a,
                EventType.DIET_CHANGE,
                dt.date(2026, 10, 20),
                **diet(OCT_1, "Alta producción", kg=20, cost=50),
            ),
            event(
                ranch,
                b,
                EventType.DIET_CHANGE,
                dt.date(2026, 11, 5),
                **diet(OCT_1, "  alta   PRODUCCIÓN ", kg=20, cost=50),
            ),
            event(ranch, c, EventType.DIET_CHANGE, OCT_1, **diet(OCT_1, "Seca", kg=10)),
            event(
                ranch,
                e,
                EventType.ILLNESS,
                OCT_1,
                illness="MASTITIS",
                treatment={
                    "type": "ANTIBIOTICO",
                    "presentation": "INYECCION",
                    "start_date": "2026-10-01",
                    "duration_days": 0,
                },
                diet_change=diet(OCT_1, "Alta producción", cost=40),
            ),
            event(
                ranch,
                e,
                EventType.REMOVAL,
                dt.date(2026, 11, 12),
                reason=RemovalReason.VENTA_RASTRO.value,
            ),
            MilkHerdLog(
                ranch_id=ranch,
                date=dt.date(2026, 11, 3),
                total_liters=Decimal(100),
                tanque_liters=Decimal(100),
                becerras_liters=0,
                antibioticos_liters=0,
            ),
            MilkHerdLog(
                ranch_id=ranch,
                date=dt.date(2026, 11, 4),
                total_liters=Decimal(200),
                tanque_liters=Decimal(200),
                becerras_liters=0,
                antibioticos_liters=0,
            ),
        ]
    )
    for name, group in (("A", p1), ("B", p1), ("C", p2), ("E", p1)):
        await tenant_db.execute(update(Animal).where(Animal.id == ids[name]).values(group_id=group))
    await tenant_db.execute(
        update(Animal)
        .where(Animal.id == e)
        .values(status=AnimalStatus.REMOVED, removed_reason=RemovalReason.VENTA_RASTRO)
    )
    await tenant_db.commit()
    return ids | {"P1": p1, "P2": p2}


async def get(api: AsyncClient, account: Account, **params: Any) -> Any:
    response = await api.get("/api/diet/overview", headers=account.headers(), params=params)
    assert response.status_code == 200, response.text
    return response.json()


async def test_buckets_add_up_on_the_hand_built_herd(
    tenant_api: AsyncClient, owner: Account, herd: dict[str, uuid.UUID]
) -> None:
    body = await get(tenant_api, owner, **W1)
    w1, w2 = body["buckets"]

    assert body["liters_source"] == "HERD_LOG"
    assert (w1["start"], w1["end"], w1["days_counted"]) == ("2026-11-02", "2026-11-08", 7)
    assert {key: w1[key] for key in w1 if key not in ("diets", "potreros")} == {
        "start": "2026-11-02",
        "end": "2026-11-08",
        "days_counted": 7,
        "avg_animals": "5.00",  # 35 animal-days
        "avg_animals_without_diet": "1.43",  # B 3 days + D 7
        "avg_animals_without_cost": "1.00",  # C
        "avg_animals_without_kg": "1.00",  # E
        "avg_animals_group_from_current": "1.00",  # D
        "avg_daily_cost": "118.57",  # (50*7 + 50*4 + 40*7) / 7
        "avg_daily_kg": "41.43",  # (20*7 + 20*4 + 10*7) / 7
        "total_liters": "300.00",
        "days_with_milk": 2,
        "avg_daily_liters": "150.00",
        "cost_per_liter": "0.6000",  # $90 on each milk day (B not on it yet) / 300 L
    }
    # W2 has no milk log, and E is gone from Nov 12.
    assert (w2["avg_animals"], w2["avg_daily_cost"], w2["avg_daily_kg"]) == (
        "4.43",  # 31 animal-days
        "117.14",  # (350 + 350 + 40*3) / 7
        "50.00",
    )
    assert (w2["avg_animals_without_kg"], w2["avg_animals_without_diet"]) == ("0.43", "1.00")
    assert (w2["total_liters"], w2["days_with_milk"]) == ("0.00", 0)
    assert w2["avg_daily_liters"] is None and w2["cost_per_liter"] is None


async def test_diet_spellings_merge_under_the_most_used_one(
    tenant_api: AsyncClient, owner: Account, herd: dict[str, uuid.UUID]
) -> None:
    w1 = (await get(tenant_api, owner, **W1))["buckets"][0]

    assert w1["diets"] == [
        {
            "diet": "Alta producción",  # 2 uses against 1 of "alta PRODUCCIÓN"
            "diet_type": None,
            "avg_animals": "2.57",  # A 7 + B 4 + E 7
            "avg_daily_cost": "118.57",
            "avg_daily_kg": "31.43",
            "avg_animals_without_cost": "0.00",
            "avg_animals_without_kg": "1.00",
        },
        {
            "diet": "Seca",
            "diet_type": None,
            "avg_animals": "1.00",
            "avg_daily_cost": "0.00",
            "avg_daily_kg": "10.00",
            "avg_animals_without_cost": "1.00",
            "avg_animals_without_kg": "0.00",
        },
    ]


async def test_a_diet_type_keeps_diets_apart(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, herd: dict[str, uuid.UUID]
) -> None:
    tenant_db.add(
        event(
            owner.ranch_id,
            herd["D"],
            EventType.DIET_CHANGE,
            OCT_1,
            **diet(OCT_1, "alta producción") | {"diet_type": "Pastoreo"},
        )
    )
    await tenant_db.commit()

    w1 = (await get(tenant_api, owner, **W1))["buckets"][0]

    assert [(row["diet"], row["diet_type"], row["avg_animals"]) for row in w1["diets"]] == [
        ("Alta producción", None, "2.57"),
        ("alta producción", "Pastoreo", "1.00"),
        ("Seca", None, "1.00"),
    ]


async def test_potreros_use_each_days_group(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, herd: dict[str, uuid.UUID]
) -> None:
    general = await tenant_db.scalar(
        select(Group.id).where(
            Group.ranch_id == owner.ranch_id, Group.preset == GroupPreset.GENERAL
        )
    )
    w1, w2 = (await get(tenant_api, owner, **W1))["buckets"]

    rows = {row["group_id"]: row for row in w1["potreros"]}
    assert set(rows) == {str(herd["P1"]), str(general) if general else None}
    p1 = rows[str(herd["P1"])]
    assert (p1["name"], p1["avg_animals"], p1["avg_daily_cost"]) == ("Potrero 1", "4.00", "118.57")
    assert (p1["avg_animals_without_diet"], p1["avg_animals_without_cost"]) == ("0.43", "1.00")
    # C moved to P2 on Nov 9.
    later = {row["name"]: row["avg_animals"] for row in w2["potreros"] if row["name"]}
    assert later["Potrero 1"] == "2.43" and later["Potrero 2"] == "1.00"


async def test_group_filter_narrows_to_one_potrero_with_its_cow_logs(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, herd: dict[str, uuid.UUID]
) -> None:
    nov_3 = dt.date(2026, 11, 3)
    tenant_db.add_all(
        [
            MilkCowLog(
                ranch_id=owner.ranch_id,
                animal_id=herd[name],
                date=nov_3,
                liters=liters,
                destination=MilkDestination.TANQUE,
            )
            for name, liters in (("A", Decimal(10)), ("C", Decimal(5)), ("D", Decimal(7)))
        ]
    )
    await tenant_db.commit()

    body = await get(tenant_api, owner, **W1, group_id=str(herd["P1"]))
    w1, w2 = body["buckets"]

    assert body["liters_source"] == "COW_LOGS" and body["group_id"] == str(herd["P1"])
    assert (w1["avg_animals"], w1["avg_daily_cost"]) == ("4.00", "118.57")
    # A and C were in P1 on Nov 3 (15 L); D's litres are General's. Feed that day: A $50 + E $40.
    assert (w1["total_liters"], w1["cost_per_liter"]) == ("15.00", "6.0000")
    assert [row["group_id"] for row in w1["potreros"]] == [str(herd["P1"])]
    assert [row["diet"] for row in w2["diets"]] == ["Alta producción"]  # C left for P2


async def test_buckets_after_today_count_no_days(
    tenant_api: AsyncClient, owner: Account, herd: dict[str, uuid.UUID]
) -> None:
    body = await get(tenant_api, owner, granularity="DAY", start="2026-11-20", end="2026-11-21")
    today, tomorrow = body["buckets"]

    assert (today["days_counted"], today["avg_animals"]) == (1, "4.00")  # E is gone
    assert tomorrow["days_counted"] == 0
    assert tomorrow["avg_animals"] is None and tomorrow["avg_daily_cost"] is None
    assert tomorrow["diets"] == [] and tomorrow["potreros"] == []


async def test_range_refusals(tenant_api: AsyncClient, owner: Account) -> None:
    backwards = await tenant_api.get(
        "/api/diet/overview",
        headers=owner.headers(),
        params={"start": "2026-11-10", "end": "2026-11-01"},
    )
    too_long = await tenant_api.get(
        "/api/diet/overview",
        headers=owner.headers(),
        params={"granularity": "DAY", "start": "2025-01-01", "end": "2026-11-01"},
    )

    assert backwards.status_code == 422
    assert backwards.json()["detail"][0]["type"] == "start_after_end"
    assert too_long.status_code == 422
    assert too_long.json()["detail"][0]["type"] == "range_too_long"


# --- Access ------------------------------------------------------------------------------------


async def test_reading_takes_reports_view(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    reader = await sign_up(tenant_api, "reader")
    other = await sign_up(tenant_api, "other")
    for account, permissions in ((reader, ["REPORTS_VIEW"]), (other, ["EVENTS_RECORD"])):
        await add_member(tenant_db, account, owner.ranch_id, Role.TECNICO_CAMPO)
        await tenant_db.execute(
            update(Membership)
            .where(Membership.user_id == account.user_id, Membership.ranch_id == owner.ranch_id)
            .values(permissions=permissions)
        )
    await tenant_db.commit()

    allowed = await tenant_api.get("/api/diet/overview", headers=reader.headers(owner.ranch_id))
    refused = await tenant_api.get("/api/diet/overview", headers=other.headers(owner.ranch_id))

    assert allowed.status_code == 200
    assert refused.status_code == 403


async def test_another_ranch_sees_none_of_the_herd(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    ranch_pair: RanchPair,
) -> None:
    owner = ranch_pair.owner
    cow = await add_cow(tenant_api, owner, "A")
    group = await add_group(tenant_api, owner, "Potrero 1")
    tenant_db.add_all(
        [
            event(
                ranch_pair.ranch_a, cow, EventType.DIET_CHANGE, TODAY, **diet(TODAY, "X", cost=9)
            ),
            MilkHerdLog(
                ranch_id=ranch_pair.ranch_a,
                date=TODAY,
                total_liters=Decimal(50),
                tanque_liters=Decimal(50),
                becerras_liters=0,
                antibioticos_liters=0,
            ),
        ]
    )
    await tenant_db.commit()
    params = {"granularity": "DAY", "start": TODAY.isoformat(), "end": TODAY.isoformat()}

    mine = await tenant_api.get(
        "/api/diet/overview", headers=ranch_pair.member_a.headers(ranch_pair.ranch_a), params=params
    )
    theirs = await tenant_api.get(
        "/api/diet/overview", headers=ranch_pair.member_b.headers(ranch_pair.ranch_b), params=params
    )
    probe = await tenant_api.get(
        "/api/diet/overview",
        headers=ranch_pair.member_b.headers(ranch_pair.ranch_b),
        params=params | {"group_id": str(group)},
    )

    assert mine.json()["buckets"][0]["avg_daily_cost"] == "9.00"
    (bucket,) = theirs.json()["buckets"]
    assert (bucket["avg_animals"], bucket["avg_daily_cost"], bucket["total_liters"]) == (
        "0.00",
        "0.00",
        "0.00",
    )
    assert bucket["diets"] == [] and bucket["cost_per_liter"] is None
    assert probe.status_code == 404 and probe.json()["detail"] == "group_not_found"


async def test_general_holds_animals_with_no_group_and_unrecorded_moves(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, herd: dict[str, uuid.UUID]
) -> None:
    general = await ensure_general(tenant_db, owner.ranch_id)
    # D has no group; A is sent back to General from her profile, which writes no event.
    await tenant_db.execute(update(Animal).where(Animal.id == herd["D"]).values(group_id=None))
    await tenant_db.execute(
        update(Animal).where(Animal.id == herd["A"]).values(group_id=general.id)
    )
    await tenant_db.commit()

    (past,) = (
        await get(tenant_api, owner, granularity="WEEK", start="2026-11-02", end="2026-11-02")
    )["buckets"]
    (now,) = (
        await get(tenant_api, owner, granularity="DAY", start="2026-11-20", end="2026-11-20")
    )["buckets"]
    general_only = await get(
        tenant_api,
        owner,
        granularity="DAY",
        start="2026-11-20",
        end="2026-11-20",
        group_id=str(general.id),
    )

    def rows(bucket: Any) -> dict[Any, tuple[str, str]]:
        return {
            row["name"]: (row["avg_animals"], row["avg_daily_cost"]) for row in bucket["potreros"]
        }

    assert rows(past) == {"General": ("1.00", "0.00"), "Potrero 1": ("4.00", "118.57")}
    assert rows(now) == {
        "General": ("2.00", "50.00"),  # D, and A from today
        "Potrero 1": ("1.00", "50.00"),  # B
        "Potrero 2": ("1.00", "0.00"),  # C
    }
    assert general_only["buckets"][0]["avg_animals"] == "2.00"


async def test_semen_only_bulls_are_not_on_the_ranch(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account, herd: dict[str, uuid.UUID]
) -> None:
    bull = await tenant_api.post(
        "/api/animals",
        headers=owner.headers(),
        json={"control_id": "T1", "birth_date": "2020-01-01", "sex": "MACHO"},
    )
    assert bull.status_code == 201, bull.text
    params = {"granularity": "DAY", "start": "2026-11-20", "end": "2026-11-20"}
    before = (await get(tenant_api, owner, **params))["buckets"][0]["avg_animals"]
    await tenant_db.execute(
        update(Animal)
        .where(Animal.id == uuid.UUID(bull.json()["id"]))
        .values(bull_availability=BullAvailability.SEMEN)
    )
    await tenant_db.commit()
    after = (await get(tenant_api, owner, **params))["buckets"][0]["avg_animals"]

    assert (before, after) == ("5.00", "4.00")
