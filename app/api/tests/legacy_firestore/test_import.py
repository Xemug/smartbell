"""The legacy import end to end, from export files to rows: dry run, real run, re-runs."""

import datetime as dt
import json
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from google.protobuf.timestamp_pb2 import Timestamp  # type: ignore[import-untyped]
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.exc import FlushError

from smartbell.enums import (
    AnimalKind,
    AnimalStatus,
    Breed,
    CrossbreedLevel,
    EventType,
    GroupPreset,
    MilkDestination,
    RemovalReason,
    Role,
    Sex,
)
from smartbell.legacy_firestore.__main__ import _target_allowed
from smartbell.legacy_firestore.export import Export, file_name
from smartbell.legacy_firestore.importer import (
    HERD_MILK,
    MOVE_TO_GONE_POTRERO,
    OWNER_DELETED,
    SAME_EMAIL,
    TEST_OWNED,
    TEST_USERS,
    Importer,
    run_import,
)
from smartbell.legacy_firestore.reader import read
from smartbell.legacy_firestore.report import Report, anon
from smartbell.models import (
    Animal,
    Event,
    Group,
    LegacyImportMap,
    Membership,
    MilkCowLog,
    MilkHerdLog,
    MilkPrice,
    OneSignalOutbox,
    Ranch,
    RanchSettings,
    Task,
    User,
)
from smartbell.services.ranches import create_ranch
from smartbell.services.revenuecat import RevenueCatUnavailable, Subscriber

TODAY = dt.date(2026, 12, 1)


def ts(day: str, hour: int = 18) -> dict[str, str]:
    return {"$ts": f"{day}T{hour:02d}:00:00+00:00"}


def ref(path: str) -> dict[str, str]:
    return {"$ref": path}


def doc(collection: str, doc_id: str, created: str | None = None, **data: Any) -> dict[str, Any]:
    return {
        "collection": collection,
        "id": doc_id,
        "path": f"{collection}/{doc_id}",
        "create_time": f"{created}T12:00:00+00:00" if created else None,
        "data": data,
    }


def herd_log(ranch: str, doc_id: str, **data: Any) -> dict[str, Any]:
    return {
        "collection": "Ranches/productionPerDays",
        "id": doc_id,
        "path": f"Ranches/{ranch}/productionPerDays/{doc_id}",
        "create_time": None,
        "data": data,
    }


def write_export(root: Path, docs: list[dict[str, Any]]) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    by_file: dict[str, list[str]] = {}
    for item in docs:
        line = {key: value for key, value in item.items() if key != "collection"}
        by_file.setdefault(file_name(item["collection"]), []).append(json.dumps(line))
    for name, lines in by_file.items():
        (root / name).write_text("\n".join(lines) + "\n", encoding="utf-8")
    return root


R1 = "Ranches/r1"


def legacy_docs() -> list[dict[str, Any]]:
    return [
        doc(
            "Users",
            "uid-owner",
            email="Dueno@Example.com",
            display_name="Ana López",
            phone_number="+525512345678",
            premium=True,
        ),
        doc("Users", "uid-vet", email="vet@example.com", userName="Luis"),
        doc("Users", "uid-boss", email="boss@example.com", userName="Pepe"),
        doc("Users", "uid-nomail", userName="Sin correo"),
        doc(
            "Ranches",
            "r1",
            ranch_name="La Joya ",
            user_id=ref("Users/uid-owner"),
            location="LatLng(lat: 19.43, lng: -99.13)",
            total_cows=40,
            siniigaNumbers=True,
            workesList=[
                {"user": ref("Users/uid-owner"), "rol": "Dueño"},
                {"user": ref("Users/uid-vet"), "rol": "Veterinary "},
                {"user": ref("Users/uid-boss"), "rol": "Encargado "},
            ],
        ),
        doc(
            "Ranches",
            "r2",
            ranch_name="El Alto",
            user_id=ref("Users/uid-owner"),
            location="somewhere near the river",
        ),
        doc("Groups", "g-secas-1", "2025-01-01", name="Secas", ranch_id=ref(R1)),
        doc("Groups", "g-secas-2", "2025-02-01", name="secas ", ranch_id=ref(R1)),
        doc("Groups", "g-general", "2025-01-05", name="general", ranch_id=ref(R1)),
        doc("Groups", "g-lote", "2025-01-06", name="Lote 1", ranch_id=ref(R1)),
        doc(
            "Cows",
            "c1",
            Cow_Internall_ID="101 ",
            Birthday=ts("2021-03-01"),
            Breed="Holstein ",
            CrossBreed_Level="F4 (93.5% 15/16) ",
            CrossBreed="Jersey",
            AgeClass_Cow="Cow ",
            SINIIGA="484-00-14-1234-5678",
            ranch_id=ref(R1),
            groups=ref("Groups/g-secas-2"),
            LactatingCycle=2,
            LastCalving=ts("2026-09-01"),
            created_by=ref("Users/uid-owner"),
        ),
        doc(
            "Cows",
            "c2",
            Cow_Internall_ID="102",
            Birthday=ts("2024-06-01"),
            Breed="Cebú",
            AgeClass_Cow="Vaquilla",
            SINIIGA="12-34",
            ranch_id=ref(R1),
            Mother=ref("Cows/c1"),
            Father=ref("Bulls/b1"),
        ),
        doc(
            "Cows",
            "c3",
            Cow_Internall_ID="103",
            Birthday=ts("2020-01-01"),
            isDead=True,
            delete_Reason="Died",
            DeleteAt=ts("2026-05-01"),
            ranch_id=ref(R1),
        ),
        doc(
            "Cows",
            "c4",
            Cow_Internall_ID="104",
            Birthday=ts("2020-01-01"),
            delete_Reason="Data error at log",
            ranch_id=ref(R1),
        ),
        doc(
            "Cows",
            "c5",
            Cow_Internall_ID="101",
            Birthday=ts("2022-01-01"),
            SINIIGA="1599999999",
            ranch_id=ref(R1),
        ),
        doc(
            "Cows",
            "c6",
            Cow_Internall_ID="106",
            Birthday=ts("2022-01-01"),
            SINIIGA="1599999999",
            ranch_id=ref(R1),
        ),
        doc(
            "Bulls",
            "b1",
            Bull_Internal_ID="T1",
            Birthday=ts("2019-01-01"),
            AgeClass_Bull="Bull",
            ranch_id=ref(R1),
        ),
        doc(
            "CowWeightHeight",
            "w1",
            cow_id=ref("Cows/c1"),
            weight=520,
            height=140,
            weight_atBirth=38,
            dateTime=ts("2026-10-01"),
        ),
        doc(
            "CowsDietChanges",
            "d1",
            cow_id=ref("Cows/c1"),
            feed_type="Silo de maíz",
            feed_amount=22,
            feed_cost=180,
            feed_change_date=ts("2026-10-02"),
        ),
        doc(
            "Group_cow_changes",
            "gc1",
            cow_id=ref("Cows/c1"),
            groups_id=ref("Groups/g-lote"),
            group_change_date=ts("2026-09-10"),
        ),
        doc(
            "Group_cow_changes",
            "gc2",
            cow_id=ref("Cows/c1"),
            groups_id=ref("Groups/g-secas-2"),
            group_change_date=ts("2026-10-10"),
        ),
        herd_log(
            "r1",
            "p1",
            milk=300,
            milkHeifers=20,
            milkAntibiotics=5,
            dateTime=ts("2026-11-01", 14),
            user_id="uid-owner",
        ),
        herd_log("r1", "p2", milk=280, dateTime=ts("2026-11-01", 23), user_id="uid-owner"),
        herd_log("r1", "p3", milk=310, dateTime=ts("2026-11-02")),
        doc(
            "cowProductionPerDay",
            "cp1",
            cow_id=ref("Cows/c1"),
            milk=20,
            milkAntibiotics=3,
            dateTime=ts("2026-11-01"),
        ),
        doc(
            "MilkPrices", "mp1", ranch_id=ref(R1), milkPrice=8.5, milkPriceDate=ts("2026-10-01", 14)
        ),
        doc(
            "MilkPrices",
            "mp2",
            ranch_id=ref(R1),
            milkPrice=8.75,
            milkPriceDate=ts("2026-10-01", 20),
        ),
        doc(
            "Tasks",
            "t1",
            ranch_id=ref(R1),
            task_name="Vacunar",
            task_category="Health",
            task_due_date=ts("2026-12-05"),
        ),
        doc("Cows_In_Production_change", "x1", cow_in_production_log_change=30),
        # Review round 1: each of these once broke a run or a re-run.
        doc(
            "Group_cow_changes",
            "gc3",
            cow_id=ref("Cows/c1"),
            groups_id=ref("Groups/g-secas-2"),
            group_change_date=ts("2026-11-01"),
        ),
        doc(
            "cowProductionPerDay",
            "cp2",
            cow_id=ref("Cows/c1"),
            milk="150000",
            dateTime=ts("2026-11-02"),
        ),
        doc(
            "Cows",
            "c7",
            Cow_Internall_ID="107",
            Birthday=ts("2018-01-01"),
            isDead=True,
            updated_time=ts("2024-02-01"),
            ranch_id=ref(R1),
        ),
        doc(
            "Cows",
            "c8",
            Cow_Internall_ID="108",
            Birthday=ts("2020-01-01"),
            SINIIGA="1412345678",
            ranch_id=ref("Ranches/r-orphan"),
        ),
    ]


@pytest.fixture
def export(tmp_path: Path) -> Export:
    return Export(write_export(tmp_path / "export", legacy_docs()))


def skipped_moves(report: Report) -> set[str]:
    """The moves the report lists as anomalies, by document id."""
    prefix = "Group_cow_changes "
    return {
        line.removeprefix(prefix).split(":")[0]
        for line in report.anomalies
        if line.startswith(prefix)
    }


async def count(session: AsyncSession, model: Any) -> int:
    return await session.scalar(select(func.count()).select_from(model)) or 0


async def test_dry_run_prints_counts_and_unmapped_values_and_saves_nothing(
    session: AsyncSession, export: Export
) -> None:
    report = await run_import(session, export, dry_run=True, today=TODAY)
    text = report.render()

    assert await count(session, User) == 0
    assert await count(session, LegacyImportMap) == 0
    assert report.tally("Cows").read == 8
    assert report.tally("Cows").created == 6  # c4 was a data error, c8 has no ranch
    assert report.tally("Users").skipped == 1  # no email
    assert "Cows.Breed: 'Cebú' x1" in text
    assert "workesList.rol" not in text  # "Encargado" is Admin now
    assert "Ranches.location" not in text
    assert "Ranches with an unreadable location: imported with no location: 1" in text
    assert "Cows_In_Production_change" in text
    assert 'el potrero "secas" se unió al potrero "Secas" porque estaba repetido' in text
    assert 'el potrero "general" se unió al potrero General' in text
    assert "Owners of more than one ranch: 1" in text
    # Rule 4: counts and anonymous tags only.
    assert "@" not in text and "+52" not in text and "Ana" not in text
    assert anon("uid-nomail") in text


async def test_import_maps_the_herd(session: AsyncSession, export: Export) -> None:
    await run_import(session, export, dry_run=False, today=TODAY)

    owner = await session.scalar(select(User).where(User.firebase_uid == "uid-owner"))
    assert owner is not None
    assert (owner.email, owner.first_name, owner.last_name) == ("dueno@example.com", "Ana", "López")
    assert await session.scalar(select(User).where(User.firebase_uid == "uid-nomail")) is None

    ranch = await session.scalar(select(Ranch).where(Ranch.name == "La Joya"))
    assert ranch is not None
    assert (ranch.latitude, ranch.longitude, ranch.has_siniiga_numbers) == (19.43, -99.13, True)
    other = await session.scalar(select(Ranch).where(Ranch.name == "El Alto"))
    assert other is not None and other.has_siniiga_numbers is False  # missing is false
    assert (other.latitude, other.longitude) == (None, None)  # unreadable: no location
    settings = await session.get_one(RanchSettings, ranch.id)
    assert settings.target_cow_count == 40

    roles = {
        m.user_id: m.role
        for m in await session.scalars(select(Membership).where(Membership.ranch_id == ranch.id))
    }
    vet = await session.scalar(select(User.id).where(User.firebase_uid == "uid-vet"))
    boss = await session.scalar(select(User.id).where(User.firebase_uid == "uid-boss"))
    assert roles == {owner.id: Role.DUENO, vet: Role.MEDICO, boss: Role.ADMINISTRADOR}

    groups = {
        g.name: g for g in await session.scalars(select(Group).where(Group.ranch_id == ranch.id))
    }
    assert set(groups) == {"General", "Secas", "Lote 1"}  # the two "Secas" are one
    assert groups["Secas"].preset is GroupPreset.SECAS_RETO
    assert groups["General"].preset is GroupPreset.GENERAL

    animals = {
        a.control_id: a
        for a in await session.scalars(select(Animal).where(Animal.ranch_id == ranch.id))
    }
    assert set(animals) == {"101", "102", "103", "101 (2)", "106", "107", "T1"}  # no 104
    cow = animals["101"]
    assert (cow.sex, cow.kind, cow.breed) == (Sex.HEMBRA, AnimalKind.VACA, Breed.HOLSTEIN)
    assert (cow.crossbreed_level, cow.contributing_breed) == (CrossbreedLevel.F4, Breed.JERSEY)
    assert cow.siniiga == "MX-00-14-1234-5678" and cow.legacy_siniiga is None
    assert cow.group_id == groups["Secas"].id  # she was in the second "secas"
    assert cow.lactation_number == 2 and cow.last_calving_date == dt.date(2026, 9, 1)
    assert cow.weight_birth_kg == 38
    heifer = animals["102"]
    assert heifer.breed is Breed.OTRA
    assert (heifer.siniiga, heifer.legacy_siniiga) == (None, "12-34")
    assert (heifer.dam_id, heifer.sire_id) == (cow.id, animals["T1"].id)
    dead = animals["103"]
    assert (dead.status, dead.removed_reason) == (AnimalStatus.REMOVED, RemovalReason.MUERTE)
    # Two active animals shared a number, with no history and no dates: the first by id keeps it.
    assert animals["101 (2)"].siniiga == "MX-00-15-9999-9999"
    assert (animals["106"].siniiga, animals["106"].legacy_siniiga) == (None, "1599999999")
    assert animals["T1"].sex is Sex.MACHO and animals["T1"].kind is AnimalKind.TORO
    # A removal with no DeleteAt keeps the live app's last date, not the import's.
    old_removal = await session.scalar(
        select(Event).where(Event.animal_id == animals["107"].id, Event.type == EventType.REMOVAL)
    )
    assert old_removal is not None and old_removal.occurred_on == dt.date(2024, 2, 1)

    events = {
        e.type: e for e in await session.scalars(select(Event).where(Event.animal_id == cow.id))
    }
    assert set(events) >= {
        EventType.ALTA,
        EventType.CALVING,
        EventType.WEIGHT,
        EventType.DIET_CHANGE,
        EventType.GROUP_CHANGE,
    }
    assert events[EventType.WEIGHT].payload["kg"] == 520
    assert events[EventType.DIET_CHANGE].payload["daily_cost"] == 180
    removal = await session.scalar(
        select(Event).where(Event.animal_id == dead.id, Event.type == EventType.REMOVAL)
    )
    assert removal is not None and removal.occurred_on == dt.date(2026, 5, 1)
    moves = list(
        await session.scalars(
            select(Event)
            .where(Event.animal_id == cow.id, Event.type == EventType.GROUP_CHANGE)
            .order_by(Event.occurred_on)
        )
    )
    assert moves[1].payload["from_group_id"] == str(groups["Lote 1"].id)
    assert len(moves) == 2  # gc3 moved her into the potrero she was already in

    herd = {m.date: m.total_liters for m in await session.scalars(select(MilkHerdLog))}
    # Two logs on 1 Nov (Mexico City days) add up: 325 + 280.
    assert herd == {dt.date(2026, 11, 1): 605, dt.date(2026, 11, 2): 310}
    # The old app's split is kept: milk → tank, milkHeifers → becerras, milkAntibiotics.
    split = {
        m.date: (m.tanque_liters, m.becerras_liters, m.antibioticos_liters)
        for m in await session.scalars(select(MilkHerdLog))
    }
    D = Decimal
    assert split == {
        dt.date(2026, 11, 1): (D(580), D(20), D(5)),
        dt.date(2026, 11, 2): (D(310), D(0), D(0)),
    }
    cow_milk = {m.destination: m.liters for m in await session.scalars(select(MilkCowLog))}
    assert cow_milk == {MilkDestination.TANQUE: 20, MilkDestination.ANTIBIOTICOS: 3}
    [price] = list(await session.scalars(select(MilkPrice)))
    assert (price.effective_on, price.price_per_liter) == (dt.date(2026, 10, 1), Decimal("8.75"))
    [task] = list(await session.scalars(select(Task)))
    assert (task.title, task.due_date) == ("Vacunar", dt.date(2026, 12, 5))


async def test_a_rerun_creates_no_duplicates(session: AsyncSession, export: Export) -> None:
    await run_import(session, export, dry_run=False, today=TODAY)
    tables = (
        User,
        Ranch,
        Membership,
        Group,
        Animal,
        Event,
        MilkHerdLog,
        MilkCowLog,
        MilkPrice,
        Task,
    )
    before = {model.__name__: await count(session, model) for model in tables}

    report = await run_import(session, export, dry_run=False, today=TODAY)

    assert {model.__name__: await count(session, model) for model in tables} == before
    assert all(tally.created == 0 for tally in report.tallies.values())
    assert report.tally("Cows").already == 6
    assert report.potreros == []


async def test_rerun_after_go_live_numbers_a_clashing_potrero_and_keeps_new_app_edits(
    session: AsyncSession, tmp_path: Path
) -> None:
    first = legacy_docs()
    await run_import(
        session, Export(write_export(tmp_path / "a", first)), dry_run=False, today=TODAY
    )
    ranch = await session.scalar(select(Ranch).where(Ranch.name == "La Joya"))
    assert ranch is not None
    # After go-live the rancher makes "Lote 5", renames a cow, deletes another, logs a day.
    session.add(Group(ranch_id=ranch.id, name="Lote 5", type="CUSTOM"))
    renamed = await session.scalar(select(Animal).where(Animal.control_id == "102"))
    deleted = await session.scalar(select(Animal).where(Animal.control_id == "106"))
    assert renamed is not None and deleted is not None
    renamed.control_id = "Lucera"
    await session.delete(deleted)
    session.add(
        MilkHerdLog(
            ranch_id=ranch.id,
            date=dt.date(2026, 11, 3),
            total_liters=99,
            tanque_liters=99,
            becerras_liters=0,
            antibioticos_liters=0,
        )
    )
    await session.commit()

    later = [
        *first,
        doc("Groups", "g-lote5", "2025-03-01", name="Lote 5", ranch_id=ref(R1)),
        herd_log("r1", "p4", milk=400, dateTime=ts("2026-11-03")),
    ]
    report = await run_import(
        session, Export(write_export(tmp_path / "b", later)), dry_run=False, today=TODAY
    )

    names = set(await session.scalars(select(Group.name).where(Group.ranch_id == ranch.id)))
    assert {"Lote 5", "Lote 5 (2)", "Secas"} <= names
    assert report.potreros == [
        'Rancho La Joya: el potrero "Lote 5" se importó como "Lote 5 (2)" porque ya había uno'
        " con ese nombre."
    ]
    assert await session.scalar(select(Animal).where(Animal.control_id == "Lucera")) is not None
    assert await session.scalar(select(Animal).where(Animal.control_id == "106")) is None
    day = await session.scalar(select(MilkHerdLog).where(MilkHerdLog.date == dt.date(2026, 11, 3)))
    assert day is not None and day.total_liters == 99
    assert any("already has a log in the new app" in line for line in report.anomalies)


async def test_a_user_who_signed_in_already_is_linked_not_duplicated(
    session: AsyncSession, export: Export
) -> None:
    session.add(User(firebase_uid="uid-vet", first_name="Luis", email="vet@example.com"))
    await session.commit()
    await run_import(session, export, dry_run=False, today=TODAY)
    assert await count(session, User) == 3  # owner, vet (linked), boss


async def test_revenuecat_sets_pro_and_counts_free_multi_ranch_owners(
    session: AsyncSession, export: Export
) -> None:
    asked: list[str] = []

    async def no_pro(uid: str) -> Subscriber | None:
        asked.append(uid)
        return None

    report = await run_import(session, export, dry_run=False, today=TODAY, fetch_subscriber=no_pro)
    assert asked == ["uid-owner"]
    assert report.free_multi_ranch_owners == 1
    assert "of them without an active Pro: 1" in report.render()
    assert await count(session, OneSignalOutbox) == 0, "nobody is told about the past"


class _Snap:
    def __init__(self, path: str, data: dict[str, Any], create_time: Any = None):
        self.id = path.rsplit("/", 1)[-1]
        self.create_time = create_time or dt.datetime(2025, 1, 1, tzinfo=dt.UTC)
        self.reference = type("R", (), {"path": path})()
        self._data = data

    def to_dict(self) -> dict[str, Any]:
        return self._data


def _proto_time(moment: dt.datetime) -> Timestamp:
    stamp = Timestamp()
    stamp.FromDatetime(moment)
    return stamp


class _Query:
    def __init__(self, snaps: list[_Snap]):
        self.snaps = snaps

    def stream(self) -> list[_Snap]:
        return self.snaps


class _ReadOnlyFake:
    """Has only the two reads; any write attempt would raise AttributeError."""

    def __init__(self, data: dict[str, list[_Snap]]):
        self.data = data

    def collection(self, path: str) -> _Query:
        return _Query(self.data.get(path, []))

    def collection_group(self, collection_id: str) -> _Query:
        return _Query(self.data.get(collection_id, []))


async def test_the_reader_writes_an_export_the_import_reads(
    session: AsyncSession, tmp_path: Path
) -> None:
    user_ref = type("Ref", (), {"path": "Users/u1", "id": "u1"})()
    fake = _ReadOnlyFake(
        {
            "Users": [_Snap("Users/u1", {"email": "a@example.com", "display_name": "Ana"})],
            "Ranches": [_Snap("Ranches/r1", {"ranch_name": "R", "user_id": user_ref})],
            "productionPerDays": [
                _Snap(
                    "Ranches/r1/productionPerDays/p1",
                    {"milk": 10, "dateTime": dt.datetime(2026, 11, 1, 18, tzinfo=dt.UTC)},
                    # A collection-group query gives a protobuf Timestamp, not a datetime.
                    create_time=_proto_time(dt.datetime(2025, 1, 2, tzinfo=dt.UTC)),
                )
            ],
        }
    )
    counts = read(fake, tmp_path / "out")
    assert counts["Users"] == 1 and counts["Ranches/productionPerDays"] == 1
    [line] = (tmp_path / "out" / "Ranches__productionPerDays.jsonl").read_text().splitlines()
    assert json.loads(line)["create_time"] == "2025-01-02T00:00:00+00:00"

    await run_import(session, Export(tmp_path / "out"), dry_run=False, today=TODAY)
    log = await session.scalar(select(MilkHerdLog))
    assert log is not None and log.total_liters == 10


async def test_the_imported_owner_sees_the_herd_and_milk_history_in_the_api(
    tenant_api: AsyncClient, tenant_db: AsyncSession, export: Export
) -> None:
    await run_import(tenant_db, export, dry_run=False, today=TODAY)
    ranch_id = await tenant_db.scalar(select(Ranch.id).where(Ranch.name == "La Joya"))
    headers = {"Authorization": "Bearer uid-owner", "X-Ranch-Id": str(ranch_id)}

    signed_in = await tenant_api.post("/api/auth/session", headers=headers)
    assert signed_in.status_code == 200, signed_in.text
    assert {r["name"] for r in signed_in.json()["ranches"]} >= {"La Joya", "El Alto"}

    animals = await tenant_api.get("/api/animals", headers=headers)
    assert animals.status_code == 200, animals.text
    body = animals.json()
    items = body["items"] if isinstance(body, dict) else body
    assert {a["control_id"] for a in items} >= {"101", "102", "T1"}

    milk = await tenant_api.get(
        "/api/milk/herd-logs",
        headers=headers,
        params={"start": "2026-11-01", "end": "2026-11-07"},
    )
    assert milk.status_code == 200, milk.text
    assert {(m["date"], float(m["total_liters"])) for m in milk.json()} == {
        ("2026-11-01", 605.0),
        ("2026-11-02", 310.0),
    }


async def test_a_rerun_records_no_new_move_and_starts_from_the_last_imported_potrero(
    session: AsyncSession, tmp_path: Path
) -> None:
    first = legacy_docs()
    await run_import(
        session, Export(write_export(tmp_path / "a", first)), dry_run=False, today=TODAY
    )
    later = [
        *first,
        doc(
            "Group_cow_changes",
            "gc4",
            cow_id=ref("Cows/c1"),
            groups_id=ref("Groups/g-lote"),
            group_change_date=ts("2026-11-20"),
        ),
    ]
    await run_import(
        session, Export(write_export(tmp_path / "b", later)), dry_run=False, today=TODAY
    )

    cow = await session.scalar(select(Animal).where(Animal.control_id == "101"))
    assert cow is not None
    moves = list(
        await session.scalars(
            select(Event)
            .where(Event.animal_id == cow.id, Event.type == EventType.GROUP_CHANGE)
            .order_by(Event.occurred_on)
        )
    )
    secas = await session.scalar(select(Group.id).where(Group.name == "Secas"))
    assert len(moves) == 3
    assert moves[-1].payload["from_group_id"] == str(secas)


async def test_moves_find_their_potrero_by_old_name_as_the_live_app_stored_them(
    session: AsyncSession, tmp_path: Path
) -> None:
    # The live app's moves carry `group_name`, not a reference to the potrero.
    def move(doc_id: str, name: str, on: str) -> dict[str, Any]:
        return doc(
            "Group_cow_changes",
            doc_id,
            cow_id=ref("Cows/c1"),
            ranch_id=ref(R1),
            group_name=name,
            group_change_date=ts(on),
        )

    docs = [
        *legacy_docs(),
        doc("Groups", "g-lote2-a", "2025-01-07", name="Lote 2", ranch_id=ref(R1)),
        doc("Groups", "g-lote2-b", "2025-01-08", name="lote 2", ranch_id=ref(R1)),
        move("by-name", " lote 1", "2026-11-10"),
        move("general", "General", "2026-11-11"),
        move("merged", "secas", "2026-11-12"),  # "Secas" and "secas " are one potrero now
        move("two-share-it", "Lote 2", "2026-11-13"),  # "Lote 2" and "Lote 2 (2)": which?
        move("deleted", "Ordeña", "2026-11-14"),  # No potrero by that name any more
    ]
    report = await run_import(
        session, Export(write_export(tmp_path, docs)), dry_run=False, today=TODAY
    )

    cow = await session.scalar(select(Animal).where(Animal.control_id == "101"))
    assert cow is not None
    moves = list(
        await session.scalars(
            select(Event)
            .where(Event.animal_id == cow.id, Event.type == EventType.GROUP_CHANGE)
            .order_by(Event.occurred_on)
        )
    )
    lote = await session.scalar(select(Group.id).where(Group.name == "Lote 1"))
    general = await session.scalar(select(Group.id).where(Group.preset == GroupPreset.GENERAL))
    secas = await session.scalar(select(Group.id).where(Group.name == "Secas"))
    assert [m.payload["to_group_id"] for m in moves[-3:]] == [str(lote), str(general), str(secas)]
    assert skipped_moves(report) == {"two-share-it"}
    # The founder's decision: a move into a potrero that no longer exists is skipped, not an
    # anomaly, and the cow keeps the potrero she is in.
    assert report.decisions[MOVE_TO_GONE_POTRERO] == 1
    assert cow.group_id == secas


async def test_a_move_is_not_placed_in_a_namesake_or_another_ranchs_potrero(
    session: AsyncSession, tmp_path: Path
) -> None:
    first = legacy_docs()
    await run_import(
        session, Export(write_export(tmp_path / "a", first)), dry_run=False, today=TODAY
    )
    # After go-live the rancher deletes "Lote 1"; the old app later gets a new "Lote 1".
    lote = await session.scalar(select(Group).where(Group.name == "Lote 1"))
    assert lote is not None
    await session.execute(update(Animal).where(Animal.group_id == lote.id).values(group_id=None))
    await session.delete(lote)
    await session.commit()

    def move(doc_id: str, ranch: str, name: str, on: str) -> dict[str, Any]:
        return doc(
            "Group_cow_changes",
            doc_id,
            cow_id=ref("Cows/c1"),
            ranch_id=ref(ranch),
            group_name=name,
            group_change_date=ts(on),
        )

    later = [
        *first,
        doc("Groups", "g-lote-new", "2026-11-01", name="Lote 1", ranch_id=ref(R1)),
        move("old-lote", R1, "Lote 1", "2026-11-15"),  # Can't tell the old Lote 1 from the new
        move("other-ranch", "Ranches/r2", "General", "2026-11-16"),  # Made in El Alto
    ]
    report = await run_import(
        session, Export(write_export(tmp_path / "b", later)), dry_run=False, today=TODAY
    )

    assert skipped_moves(report) == {"old-lote", "other-ranch"}


def test_the_reader_stops_on_a_create_time_it_cannot_read(tmp_path: Path) -> None:
    fake = _ReadOnlyFake({"Users": [_Snap("Users/u1", {}, create_time="2025-01-01")]})
    with pytest.raises(TypeError, match="create_time"):
        read(fake, tmp_path / "out")


async def test_out_of_range_values_are_skipped_not_fatal(
    session: AsyncSession, export: Export
) -> None:
    report = await run_import(session, export, dry_run=False, today=TODAY)
    assert any("out of range" in line for line in report.anomalies)
    assert report.tally("cowProductionPerDay").skipped == 1
    assert await count(session, Animal) == 7


async def test_a_unique_siniiga_is_kept_when_only_a_skipped_animal_shares_it(
    session: AsyncSession, export: Export
) -> None:
    await run_import(session, export, dry_run=False, today=TODAY)
    cow = await session.scalar(select(Animal).where(Animal.control_id == "101"))
    assert cow is not None and cow.siniiga == "MX-00-14-1234-5678"


async def test_revenuecat_down_for_one_owner_does_not_lose_the_import(
    session: AsyncSession, export: Export
) -> None:
    async def down(uid: str) -> Subscriber | None:
        raise RevenueCatUnavailable("RevenueCat returned 503")

    report = await run_import(session, export, dry_run=False, today=TODAY, fetch_subscriber=down)
    assert await count(session, Animal) == 7
    assert f"Pro not checked for {anon('uid-owner')}" in "\n".join(report.anomalies)


async def test_a_dry_run_refuses_to_ask_revenuecat(session: AsyncSession, export: Export) -> None:
    async def never(uid: str) -> Subscriber | None:
        raise AssertionError("asked")

    with pytest.raises(ValueError, match="dry run"):
        await run_import(session, export, dry_run=True, today=TODAY, fetch_subscriber=never)


@pytest.mark.parametrize(
    ("url", "env", "remote", "approved", "allowed"),
    [
        ("postgresql+asyncpg://u@localhost/db", "dev", None, False, True),
        ("postgresql+asyncpg://u@127.0.0.1/db", "prod", None, False, False),  # proxy to prod
        ("postgresql+asyncpg://u@127.0.0.1/db", "prod", None, True, True),
        ("postgresql+asyncpg://u@/db?host=/cloudsql/x", "dev", None, False, False),  # socket
        ("postgresql+asyncpg://u@staging.db/db", "dev", None, False, False),
        ("postgresql+asyncpg://u@staging.db/db", "dev", "staging.db", False, True),
        ("postgresql+asyncpg://u@prod.db/db", "prod", "prod.db", False, False),
    ],
)
def test_the_command_runs_only_on_local_or_named_staging_databases(
    url: str, env: str, remote: str | None, approved: bool, allowed: bool
) -> None:
    refusal = _target_allowed(url, env, remote_host=remote, production_ok=approved)
    assert (refusal is None) is allowed


async def test_a_ranch_whose_owner_deleted_their_account_stays_behind_with_all_of_it(
    session: AsyncSession, tmp_path: Path
) -> None:
    gone = "Ranches/r-gone"
    docs = [
        *legacy_docs(),
        # The owner's Users document is gone: they deleted their account in the old app.
        doc("Ranches", "r-gone", ranch_name="Abandonado", user_id=ref("Users/uid-deleted")),
        doc("Groups", "g-gone", name="Lote 9", ranch_id=ref(gone)),
        doc(
            "Cows", "c-gone", Cow_Internall_ID="900", Birthday=ts("2020-01-01"), ranch_id=ref(gone)
        ),
        doc("CowWeightHeight", "w-gone", cow_id=ref("Cows/c-gone"), weight=500),
        doc("Tasks", "t-gone", ranch_id=ref(gone), task_name="Vacunar"),
        herd_log("r-gone", "p-gone", milk=100, dateTime=ts("2026-11-01")),
        # This owner exists but wasn't imported (no email): still an anomaly, not the decision.
        doc("Ranches", "r-nomail", ranch_name="Sin correo", user_id=ref("Users/uid-nomail")),
    ]
    report = await run_import(
        session, Export(write_export(tmp_path, docs)), dry_run=False, today=TODAY
    )

    assert await session.scalar(select(Ranch).where(Ranch.name == "Abandonado")) is None
    assert await session.scalar(select(Animal).where(Animal.control_id == "900")) is None
    assert report.decisions == {
        "Ranches whose owner deleted their account: skipped": 1,
        f"Groups {OWNER_DELETED}": 1,
        f"Cows {OWNER_DELETED}": 1,
        f"CowWeightHeight {OWNER_DELETED}": 1,
        f"Tasks {OWNER_DELETED}": 1,
        f"Ranches/productionPerDays {OWNER_DELETED}": 1,
        "Ranches with an unreadable location: imported with no location": 1,
    }
    assert not [line for line in report.anomalies if "gone" in line]
    assert "Ranches r-nomail: its owner wasn't imported; skipped." in report.anomalies
    assert report.tally("Ranches").skipped == 2


async def test_smartbell_test_accounts_and_the_ranches_only_they_own_stay_behind(
    session: AsyncSession, tmp_path: Path
) -> None:
    mine = "Ranches/r-test"
    docs = [
        *legacy_docs(),
        doc("Users", "uid-test", email=" Test07@Smartbell.com", userName="Usuario"),
        # Not the throwaway pattern: imported like anyone.
        doc("Users", "uid-team", email="tester@smartbell.com", userName="Equipo"),
        doc("Ranches", "r-test", ranch_name="Prueba", user_id=ref("Users/uid-test")),
        doc(
            "Cows", "c-test", Cow_Internall_ID="700", Birthday=ts("2020-01-01"), ranch_id=ref(mine)
        ),
        doc("Tasks", "t-test", ranch_id=ref(mine), task_name="Vacunar"),
        # A test account owns this one, but a real person works it: support looks.
        doc(
            "Ranches",
            "r-test-worked",
            ranch_name="Prueba trabajada",
            user_id=ref("Users/uid-test"),
            workesList=[{"user": ref("Users/uid-vet"), "rol": "Veterinario"}],
        ),
        # The test account works a real ranch: left out of it, no anomaly.
        doc(
            "Ranches",
            "r-real",
            ranch_name="Real",
            user_id=ref("Users/uid-boss"),
            workesList=[{"user": ref("Users/uid-test"), "rol": "Veterinario"}],
        ),
    ]
    report = await run_import(
        session, Export(write_export(tmp_path, docs)), dry_run=False, today=TODAY
    )

    emails = set(await session.scalars(select(User.email)))
    assert "test07@smartbell.com" not in emails
    assert "tester@smartbell.com" in emails
    assert await session.scalar(select(Ranch).where(Ranch.name == "Prueba")) is None
    assert await session.scalar(select(Ranch).where(Ranch.name == "Real")) is not None
    assert await session.scalar(select(Animal).where(Animal.control_id == "700")) is None
    assert report.decisions[TEST_USERS] == 1
    assert report.decisions["Ranches owned by a Smartbell test account: skipped"] == 1
    assert report.decisions[f"Cows {TEST_OWNED}"] == 1
    assert report.decisions[f"Tasks {TEST_OWNED}"] == 1
    assert report.decisions["Ranches/workesList: a Smartbell test account, left out"] == 1
    assert (
        "Ranches r-test-worked: its owner is a test account, but it has members; skipped."
        in report.anomalies
    )
    assert not [line for line in report.anomalies if anon("uid-test") in line]


def siniiga_pair(**second: Any) -> list[dict[str, Any]]:
    """The fixture herd with two more active cows sharing a SINIIGA, written two ways."""
    return [
        *legacy_docs(),
        doc(
            "Cows",
            "s1",
            Cow_Internall_ID="201",
            Birthday=ts("2021-01-01"),
            SINIIGA="1423456789",
            ranch_id=ref(R1),
            created_time=ts("2023-01-01"),
        ),
        doc(
            "Cows",
            "s2",
            Cow_Internall_ID="202",
            Birthday=ts("2021-01-01"),
            SINIIGA="484-00-14-2345-6789",
            ranch_id=ref(R1),
            **second,
        ),
    ]


async def siniigas(session: AsyncSession) -> dict[str, tuple[str | None, str | None]]:
    rows = await session.scalars(select(Animal).where(Animal.control_id.in_(["201", "202"])))
    return {a.control_id: (a.siniiga, a.legacy_siniiga) for a in rows}


async def test_a_shared_siniiga_stays_with_the_animal_with_more_history(
    session: AsyncSession, tmp_path: Path
) -> None:
    # 202 was registered later, but has a weight, a milk log and a diet change.
    docs = [
        *siniiga_pair(created_time=ts("2024-01-01")),
        doc(
            "CowWeightHeight", "w-s2", cow_id=ref("Cows/s2"), weight=480, dateTime=ts("2026-10-01")
        ),
        doc(
            "cowProductionPerDay",
            "cp-s2",
            cow_id=ref("Cows/s2"),
            milk=18,
            dateTime=ts("2026-11-01"),
        ),
        doc(
            "CowsDietChanges",
            "d-s2",
            cow_id=ref("Cows/s2"),
            feed_type="Pasto",
            feed_change_date=ts("2026-10-02"),
        ),
    ]
    report = await run_import(
        session, Export(write_export(tmp_path, docs)), dry_run=False, today=TODAY
    )

    assert await siniigas(session) == {
        "201": (None, "1423456789"),
        "202": ("MX-00-14-2345-6789", None),
    }
    assert report.siniiga_to_fix == [
        # The fixture's own pair: nothing tells them apart but the document id.
        "Rancho La Joya: el animal 106 (Cows c6) se importó sin su SINIIGA porque lo conserva el"
        " animal 101 (2) (Cows c5).",
        "Rancho La Joya: el animal 201 (Cows s1) se importó sin su SINIIGA porque lo conserva el"
        " animal 202 (Cows s2), que tiene más historial.",
    ]
    assert "SINIIGA para corregir en la app (2):" in report.render()


async def test_with_equal_history_the_shared_siniiga_stays_with_the_first_registered(
    session: AsyncSession, tmp_path: Path
) -> None:
    docs = siniiga_pair(created_time=ts("2022-06-01"))  # 202 was registered first
    report = await run_import(
        session, Export(write_export(tmp_path, docs)), dry_run=False, today=TODAY
    )

    assert await siniigas(session) == {
        "201": (None, "1423456789"),
        "202": ("MX-00-14-2345-6789", None),
    }
    assert report.siniiga_to_fix[-1].endswith(
        "lo conserva el animal 202 (Cows s2), que se registró antes."
    )


async def test_an_owner_is_only_taken_for_deleted_when_nobody_has_their_account(
    session: AsyncSession, tmp_path: Path
) -> None:
    # Signed in to the new app, though their old Users document is gone from the export.
    session.add(User(firebase_uid="uid-moved", first_name="Mara", email="mara@example.com"))
    await session.commit()
    docs = [
        *legacy_docs(),
        doc("Ranches", "r-moved", ranch_name="Mudado", user_id=ref("Users/uid-moved")),
        # Deleted, but the vet still works this ranch: support has to look at it.
        doc(
            "Ranches",
            "r-worked",
            ranch_name="Trabajado",
            user_id=ref("Users/uid-deleted"),
            workesList=[{"user": ref("Users/uid-vet"), "rol": "Veterinario"}],
        ),
    ]
    report = await run_import(
        session, Export(write_export(tmp_path, docs)), dry_run=True, today=TODAY
    )

    assert "Ranches whose owner deleted their account: skipped" not in report.decisions
    assert "Ranches r-moved: its owner wasn't imported; skipped." in report.anomalies
    assert (
        "Ranches r-worked: its owner deleted their account, but it has members; skipped."
        in report.anomalies
    )


async def test_after_a_move_that_cannot_be_placed_the_next_one_has_no_source(
    session: AsyncSession, tmp_path: Path
) -> None:
    docs = [
        *legacy_docs(),
        doc(
            "Group_cow_changes",
            "to-gone",
            cow_id=ref("Cows/c1"),
            ranch_id=ref(R1),
            group_name="Ordeña",
            group_change_date=ts("2026-11-10"),
        ),
        doc(
            "Group_cow_changes",
            "not-imported",
            cow_id=ref("Cows/c1"),
            groups_id=ref("Groups/never-read"),
            group_change_date=ts("2026-11-11"),
        ),
        doc(
            "Group_cow_changes",
            "to-lote",
            cow_id=ref("Cows/c1"),
            groups_id=ref("Groups/g-lote"),
            group_change_date=ts("2026-11-12"),
        ),
    ]
    report = await run_import(
        session, Export(write_export(tmp_path, docs)), dry_run=False, today=TODAY
    )

    cow = await session.scalar(select(Animal).where(Animal.control_id == "101"))
    assert cow is not None
    last = await session.scalar(
        select(Event)
        .where(Event.animal_id == cow.id, Event.type == EventType.GROUP_CHANGE)
        .order_by(Event.occurred_on.desc())
        .limit(1)
    )
    assert last is not None and "from_group_id" not in last.payload
    assert skipped_moves(report) == {"not-imported"}
    assert report.decisions[MOVE_TO_GONE_POTRERO] == 1


async def test_of_two_old_accounts_with_one_email_the_one_with_the_ranch_is_imported(
    session: AsyncSession, tmp_path: Path
) -> None:
    docs = [
        *legacy_docs(),
        # One person: an empty old account first, then the one whose ranch they use.
        doc("Users", "uid-empty", email="pablo@example.com", userName="Pablo"),
        doc("Users", "uid-pablo", email=" Pablo@example.com", userName="Pablo"),
        doc("Ranches", "r-pablo", ranch_name="Segundo", user_id=ref("Users/uid-pablo")),
        # Both have a ranch: not decided here, so the later one stays an anomaly.
        doc("Users", "uid-twin-1", email="twin@example.com"),
        doc("Ranches", "r-twin-1", ranch_name="Gemelo uno", user_id=ref("Users/uid-twin-1")),
        doc("Users", "uid-twin-2", email="twin@example.com"),
        doc("Ranches", "r-twin-2", ranch_name="Gemelo dos", user_id=ref("Users/uid-twin-2")),
    ]
    report = await run_import(
        session, Export(write_export(tmp_path, docs)), dry_run=False, today=TODAY
    )

    # The login the person uses owns their ranch; the empty account isn't imported.
    pablo = await session.scalar(select(User.id).where(User.firebase_uid == "uid-pablo"))
    ranch = await session.scalar(select(Ranch).where(Ranch.name == "Segundo"))
    assert ranch is not None and ranch.owner_user_id == pablo
    assert await session.scalar(select(User).where(User.firebase_uid == "uid-empty")) is None
    assert report.decisions[SAME_EMAIL] == 1
    assert await session.scalar(select(Ranch).where(Ranch.name == "Gemelo dos")) is None
    assert f"Users {anon('uid-twin-2')}: the email is already on another account" in "\n".join(
        report.anomalies
    )

    again = await run_import(
        session, Export(write_export(tmp_path / "again", docs)), dry_run=False, today=TODAY
    )
    assert again.tally("Ranches").created == 0 and again.tally("Users").created == 0


def two_ranches_with_milk() -> list[dict[str, Any]]:
    """The herd, plus a milk log in El Alto: two ranch steps that write, La Joya's first."""
    return [*legacy_docs(), herd_log("r2", "p-alto", milk=50, dateTime=ts("2026-11-03"))]


async def test_a_run_dropped_mid_ranch_resumes_where_it_stopped(
    session: AsyncSession, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    export = Export(write_export(tmp_path, two_ranches_with_milk()))
    whole = await run_import(session, export, dry_run=True, today=TODAY)
    herd_milk = Importer._herd_milk

    async def drop_in_el_alto(self: Importer) -> None:
        if any(doc.id == "p-alto" for doc in self.export[HERD_MILK]):
            raise ConnectionResetError("connection was closed in the middle of operation")
        await herd_milk(self)

    monkeypatch.setattr(Importer, "_herd_milk", drop_in_el_alto)
    lines: list[str] = []
    partial = Report(dry_run=False)
    with pytest.raises(ConnectionResetError):
        await run_import(
            session, export, dry_run=False, today=TODAY, progress=lines.append, report=partial
        )

    # What the saved steps found is kept for the operator: a re-run won't list it again.
    assert partial.tally("Users").created == whole.tally("Users").created
    assert partial.potreros == whole.potreros
    assert partial.siniiga_to_fix == whole.siniiga_to_fix != []  # La Joya's, saved

    # The steps before the drop stayed saved; El Alto's step rolled back whole.
    assert lines[0] == "users, ranches, members and potreros: saved"
    assert lines[1].startswith("ranch 1/") and lines[1].endswith("(r1): saved")
    assert len(lines) == 2
    assert (
        await count(session, Animal) == whole.tally("Cows").created + whole.tally("Bulls").created
    )
    alto = await session.scalar(select(Ranch.id).where(Ranch.name == "El Alto"))
    assert alto is not None
    assert await session.scalar(select(MilkHerdLog).where(MilkHerdLog.ranch_id == alto)) is None
    assert await session.get(LegacyImportMap, (HERD_MILK, "p-alto")) is None
    la_joya = await count(session, MilkHerdLog)
    assert la_joya > 0

    monkeypatch.setattr(Importer, "_herd_milk", herd_milk)
    resumed = await run_import(session, export, dry_run=False, today=TODAY)

    # Together the two runs did what one run would have: nothing twice, nothing missing.
    assert resumed.tally(HERD_MILK).created == 1
    assert resumed.tally("Cows").created == 0
    assert resumed.tally("Cows").already == whole.tally("Cows").created
    alto_logs = list(
        await session.scalars(select(MilkHerdLog.total_liters).where(MilkHerdLog.ranch_id == alto))
    )
    assert alto_logs == [Decimal("50.00")]
    assert await count(session, MilkHerdLog) == la_joya + 1
    again = await run_import(session, export, dry_run=False, today=TODAY)
    assert all(tally.created == 0 for tally in again.tallies.values())


async def test_a_run_that_fails_in_a_flush_keeps_the_saved_ranches_report(
    session: AsyncSession, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A failed flush rolls the session back and expires every row it holds, the saved
    # ranches' animals too: their SINIIGA lines must not need them.
    export = Export(write_export(tmp_path, two_ranches_with_milk()))
    whole = await run_import(session, export, dry_run=True, today=TODAY)
    herd_milk = Importer._herd_milk

    async def clash_in_el_alto(self: Importer) -> None:
        if any(doc.id == "p-alto" for doc in self.export[HERD_MILK]):
            user = next(iter(self.full["Users"])).id
            self.session.add(LegacyImportMap(collection="Users", doc_id=user, target_id=uuid4()))
            await self.session.flush()
        await herd_milk(self)

    monkeypatch.setattr(Importer, "_herd_milk", clash_in_el_alto)
    partial = Report(dry_run=False)
    with pytest.raises((IntegrityError, FlushError)):
        await run_import(session, export, dry_run=False, today=TODAY, report=partial)

    assert partial.siniiga_to_fix == whole.siniiga_to_fix != []


async def test_a_dry_run_saves_nothing_in_any_step(session: AsyncSession, tmp_path: Path) -> None:
    lines: list[str] = []
    report = await run_import(
        session,
        Export(write_export(tmp_path, two_ranches_with_milk())),
        dry_run=True,
        today=TODAY,
        progress=lines.append,
    )

    assert report.tally(HERD_MILK).created > 0
    assert lines and all(line.endswith("done (dry run, nothing saved)") for line in lines)
    for model in (User, Ranch, Membership, Group, Animal, Event, MilkHerdLog, MilkPrice, Task):
        assert await count(session, model) == 0, model.__name__
    assert await count(session, LegacyImportMap) == 0


async def test_pro_is_set_from_revenuecat_read_again_under_the_owners_lock(
    session: AsyncSession, export: Export
) -> None:
    answers: list[Subscriber | None] = [
        # The read up front says Pro, so the owner's ranches must change...
        {"entitlements": {"Pro": {"expires_date": None, "product_identifier": "pro_life"}}},
        # ...but by the time the import holds the owner's row, a webhook had taken it away.
        None,
    ]

    async def changing(uid: str) -> Subscriber | None:
        return answers.pop(0)

    report = await run_import(
        session, export, dry_run=False, today=TODAY, fetch_subscriber=changing
    )

    assert answers == []
    plans = set(await session.scalars(select(Ranch.plan_id)))
    assert plans == {None}
    assert report.free_multi_ranch_owners == 1


async def test_a_demo_ranch_does_not_make_a_pro_owner_look_changed(
    session: AsyncSession, export: Export
) -> None:
    asked: list[str] = []

    async def pro(uid: str) -> Subscriber | None:
        asked.append(uid)
        return {"entitlements": {"Pro": {"expires_date": None, "product_identifier": "pro_life"}}}

    await run_import(session, export, dry_run=False, today=TODAY, fetch_subscriber=pro)
    owners = set(await session.scalars(select(Ranch.owner_user_id)))
    for owner_id in owners:
        await create_ranch(session, await session.get_one(User, owner_id), "Ejemplo", demo=True)
    await session.commit()
    asked.clear()

    await run_import(session, export, dry_run=False, today=TODAY, fetch_subscriber=pro)

    assert len(asked) == len(set(asked)) > 0  # Read once each: nothing to write.
    demos = await session.scalars(select(Ranch.plan_id).where(Ranch.is_demo))
    assert set(demos) == {None}
