import datetime as dt
import json
import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import Connection, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection

from smartbell import models  # noqa: F401 - registers every table on Base.metadata
from smartbell.db import Base
from smartbell.enums import TaskKind

ALEMBIC_INI = Path(__file__).resolve().parents[1] / "alembic.ini"


def _config(connection: Connection) -> Config:
    config = Config(str(ALEMBIC_INI))
    config.attributes["connection"] = connection
    return config


def _upgrade_head(connection: Connection) -> None:
    command.upgrade(_config(connection), "head")


def _downgrade_base(connection: Connection) -> None:
    command.downgrade(_config(connection), "base")


def _tables(connection: Connection) -> set[str]:
    return set(inspect(connection).get_table_names())


def _schema_drift(connection: Connection) -> list[object]:
    return list(compare_metadata(MigrationContext.configure(connection), Base.metadata))


async def test_upgrade_head_on_empty_database(db_conn: AsyncConnection) -> None:
    await db_conn.run_sync(_upgrade_head)

    version = (await db_conn.execute(text("SELECT version_num FROM alembic_version"))).scalar_one()
    assert version == "0025"


async def test_upgrade_creates_every_model_table(db_conn: AsyncConnection) -> None:
    await db_conn.run_sync(_upgrade_head)

    assert set(Base.metadata.tables) <= await db_conn.run_sync(_tables)


async def test_downgrade_base_removes_every_table(db_conn: AsyncConnection) -> None:
    await db_conn.run_sync(_upgrade_head)
    await db_conn.run_sync(_downgrade_base)

    assert await db_conn.run_sync(_tables) == {"alembic_version"}


async def test_migration_matches_the_models(db_conn: AsyncConnection, db_backend: str) -> None:
    if db_backend != "postgresql":
        pytest.skip("types and partial indexes only compare cleanly on Postgres")

    await db_conn.run_sync(_upgrade_head)

    assert await db_conn.run_sync(_schema_drift) == []


async def test_0007_numbers_existing_history_in_its_old_order(
    db_conn: AsyncConnection, db_backend: str
) -> None:
    if db_backend != "postgresql":
        pytest.skip("the backfill is Postgres SQL")
    await db_conn.run_sync(lambda c: command.upgrade(_config(c), "0006"))
    ranch_id, owner_id = uuid.uuid4(), uuid.uuid4()
    await db_conn.execute(
        text("INSERT INTO users (id, first_name, email) VALUES (:id, 'Ana', 'ana@example.com')"),
        {"id": owner_id},
    )
    await db_conn.execute(
        text("INSERT INTO ranches (id, name, owner_user_id) VALUES (:id, 'El Roble', :owner)"),
        {"id": ranch_id, "owner": owner_id},
    )
    # All tie on created_at, so the old order is by id.
    ids = sorted(uuid.uuid4() for _ in range(5))
    for entry_id in reversed(ids):
        await db_conn.execute(
            text(
                "INSERT INTO history_entries (id, ranch_id, category, event_key, created_at)"
                " VALUES (:id, :ranch_id, 'RANCHO', 'x', '2026-01-01T00:00:00Z')"
            ),
            {"id": entry_id, "ranch_id": ranch_id},
        )

    await db_conn.run_sync(_upgrade_head)

    rows = await db_conn.execute(text("SELECT id FROM history_entries ORDER BY seq"))
    assert [row.id for row in rows] == ids
    next_seq = await db_conn.scalar(
        text(
            "INSERT INTO history_entries (id, ranch_id, category, event_key)"
            " VALUES (:id, :ranch_id, 'RANCHO', 'x') RETURNING seq"
        ),
        {"id": uuid.uuid4(), "ranch_id": ranch_id},
    )
    assert next_seq == 6


async def test_0008_puts_existing_males_on_the_ranch(
    db_conn: AsyncConnection, db_backend: str
) -> None:
    if db_backend != "postgresql":
        pytest.skip("checked on Postgres, as CI runs it")
    await db_conn.run_sync(lambda c: command.upgrade(_config(c), "0007"))
    ranch_id, owner_id = uuid.uuid4(), uuid.uuid4()
    await db_conn.execute(
        text("INSERT INTO users (id, first_name, email) VALUES (:id, 'Ana', 'ana@example.com')"),
        {"id": owner_id},
    )
    await db_conn.execute(
        text("INSERT INTO ranches (id, name, owner_user_id) VALUES (:id, 'El Roble', :owner)"),
        {"id": ranch_id, "owner": owner_id},
    )
    for control_id, sex, kind in (("T1", "MACHO", "TORO"), ("V1", "HEMBRA", "VACA")):
        await db_conn.execute(
            text(
                "INSERT INTO animals (id, ranch_id, sex, kind, control_id, birth_date)"
                " VALUES (:id, :ranch_id, :sex, :kind, :control_id, '2020-01-01')"
            ),
            {
                "id": uuid.uuid4(),
                "ranch_id": ranch_id,
                "sex": sex,
                "kind": kind,
                "control_id": control_id,
            },
        )

    await db_conn.run_sync(_upgrade_head)

    rows = await db_conn.execute(
        text("SELECT control_id, bull_availability FROM animals ORDER BY control_id")
    )
    assert [tuple(row) for row in rows] == [("T1", "EN_RANCHO"), ("V1", None)]
    with pytest.raises(IntegrityError):
        async with db_conn.begin_nested():
            await db_conn.execute(
                text("UPDATE animals SET bull_availability = NULL WHERE control_id = 'T1'")
            )


async def test_0009_renames_duplicate_group_names_then_refuses_new_ones(
    db_conn: AsyncConnection, db_backend: str
) -> None:
    if db_backend != "postgresql":
        pytest.skip("checked on Postgres, as CI runs it")
    await db_conn.run_sync(lambda c: command.upgrade(_config(c), "0008"))
    owner_id = uuid.uuid4()
    await db_conn.execute(
        text("INSERT INTO users (id, first_name, email) VALUES (:id, 'Ana', 'ana@example.com')"),
        {"id": owner_id},
    )
    ranch_id, neighbour_id = uuid.uuid4(), uuid.uuid4()
    for ranch, name in ((ranch_id, "El Roble"), (neighbour_id, "La Ceiba")):
        await db_conn.execute(
            text("INSERT INTO ranches (id, name, owner_user_id) VALUES (:id, :name, :owner)"),
            {"id": ranch, "name": name, "owner": owner_id},
        )
    long_name = "x" * 60
    seeded = [  # (ranch, name, preset, created_at), oldest first within a name
        (ranch_id, "enfermas", None, "2026-01-01"),
        (ranch_id, "Enfermas", "ENFERMAS", "2026-01-02"),  # a preset keeps its name
        (ranch_id, "Lote", None, "2026-01-01"),
        (ranch_id, "LOTE", None, "2026-01-02"),
        (ranch_id, "lote", None, "2026-01-03"),
        (ranch_id, "Lote (2)", None, "2026-01-04"),  # already taken, so the copies skip it
        (ranch_id, long_name, None, "2026-01-01"),
        (ranch_id, long_name, None, "2026-01-02"),
        (neighbour_id, "Lote", None, "2026-01-01"),  # another ranch may share it
    ]
    ids = []
    for ranch, name, preset, created_at in seeded:
        group_id = uuid.uuid4()
        ids.append(group_id)
        await db_conn.execute(
            text(
                "INSERT INTO groups (id, ranch_id, name, type, preset, selection, created_at)"
                " VALUES (:id, :ranch, :name, :type, :preset, 'MANUAL', :created_at)"
            ),
            {
                "id": group_id,
                "ranch": ranch,
                "name": name,
                "type": "PRESET" if preset else "CUSTOM",
                "preset": preset,
                "created_at": dt.datetime.fromisoformat(f"{created_at}T00:00:00+00:00"),
            },
        )

    await db_conn.run_sync(_upgrade_head)

    names = {row.id: row.name for row in await db_conn.execute(text("SELECT id, name FROM groups"))}
    assert [names[group_id] for group_id in ids] == [
        "enfermas (2)",
        "Enfermas",
        "Lote",
        "LOTE (3)",
        "lote (4)",
        "Lote (2)",
        long_name,
        "x" * 56 + " (2)",
        "Lote",
    ]
    with pytest.raises(IntegrityError):
        async with db_conn.begin_nested():
            await db_conn.execute(
                text(
                    "INSERT INTO groups (id, ranch_id, name, type, selection)"
                    " VALUES (:id, :ranch, 'lOtE', 'CUSTOM', 'MANUAL')"
                ),
                {"id": uuid.uuid4(), "ranch": ranch_id},
            )


async def test_0009_downgrade_drops_the_name_index(db_conn: AsyncConnection) -> None:
    await db_conn.run_sync(_upgrade_head)
    await db_conn.run_sync(lambda c: command.downgrade(_config(c), "0008"))

    indexes = await db_conn.run_sync(lambda c: inspect(c).get_indexes("groups"))
    assert "uq_groups_ranch_id_lower_name" not in {index["name"] for index in indexes}


CREATED_AT = dt.datetime(2026, 1, 1, tzinfo=dt.UTC)  # SQLite has no now() for the server default


def _new_id(db_backend: str) -> object:
    """A fresh id SQLite can bind: it stores UUIDs as strings and can't bind uuid.UUID."""
    new_id = uuid.uuid4()
    return new_id if db_backend == "postgresql" else str(new_id)


async def _insert_group(
    db_conn: AsyncConnection, db_backend: str, ranch_id: object, name: str
) -> None:
    await db_conn.execute(
        text(
            "INSERT INTO groups (id, ranch_id, name, type, selection, created_at)"
            " VALUES (:id, :ranch, :name, 'CUSTOM', 'MANUAL', :created_at)"
        ),
        {"id": _new_id(db_backend), "ranch": ranch_id, "name": name, "created_at": CREATED_AT},
    )


async def test_group_names_stay_unique_through_0010(
    db_conn: AsyncConnection, db_backend: str
) -> None:
    """0010 rebuilds `groups` on SQLite; 0009's lower(name) index must survive it both ways."""
    await db_conn.run_sync(_upgrade_head)
    owner_id, ranch_id = _new_id(db_backend), _new_id(db_backend)
    await db_conn.execute(
        text(
            "INSERT INTO users (id, first_name, email, created_at)"
            " VALUES (:id, 'Ana', 'ana@example.com', :created_at)"
        ),
        {"id": owner_id, "created_at": CREATED_AT},
    )
    await db_conn.execute(
        text(
            "INSERT INTO ranches (id, name, owner_user_id, created_at)"
            " VALUES (:id, 'El Roble', :owner, :created_at)"
        ),
        {"id": ranch_id, "owner": owner_id, "created_at": CREATED_AT},
    )
    await _insert_group(db_conn, db_backend, ranch_id, "Lote")

    with pytest.raises(IntegrityError):  # at head
        async with db_conn.begin_nested():
            await _insert_group(db_conn, db_backend, ranch_id, "lOtE")

    await db_conn.run_sync(lambda c: command.downgrade(_config(c), "0009"))

    with pytest.raises(IntegrityError):  # after 0010's downgrade rebuilt the table again
        async with db_conn.begin_nested():
            await _insert_group(db_conn, db_backend, ranch_id, "lOtE")


async def test_0016_makes_every_existing_herd_log_all_tank(
    db_conn: AsyncConnection, db_backend: str
) -> None:
    # Logs typed before destinations, and the imported legacy ones, read the same after it.
    if db_backend != "postgresql":
        pytest.skip("checked on Postgres, as CI runs it")
    await db_conn.run_sync(lambda c: command.upgrade(_config(c), "0015"))
    ranch_id, owner_id = uuid.uuid4(), uuid.uuid4()
    await db_conn.execute(
        text("INSERT INTO users (id, first_name, email) VALUES (:id, 'Ana', 'ana@example.com')"),
        {"id": owner_id},
    )
    await db_conn.execute(
        text("INSERT INTO ranches (id, name, owner_user_id) VALUES (:id, 'El Roble', :owner)"),
        {"id": ranch_id, "owner": owner_id},
    )
    for day, liters in ((dt.date(2026, 11, 1), "480.50"), (dt.date(2026, 11, 2), "0")):
        await db_conn.execute(
            text(
                "INSERT INTO milk_herd_logs (id, ranch_id, date, total_liters)"
                " VALUES (:id, :ranch_id, :date, :liters)"
            ),
            {"id": uuid.uuid4(), "ranch_id": ranch_id, "date": day, "liters": liters},
        )

    await db_conn.run_sync(_upgrade_head)

    rows = await db_conn.execute(
        text(
            "SELECT total_liters, tanque_liters, becerras_liters, antibioticos_liters"
            " FROM milk_herd_logs ORDER BY date"
        )
    )
    assert [tuple(str(value) for value in row) for row in rows] == [
        ("480.50", "480.50", "0.00", "0.00"),
        ("0.00", "0.00", "0.00", "0.00"),
    ]
    # The total must stay the sum of the destinations.
    with pytest.raises(IntegrityError):
        async with db_conn.begin_nested():
            await db_conn.execute(text("UPDATE milk_herd_logs SET becerras_liters = 5"))

    await db_conn.run_sync(lambda c: command.downgrade(_config(c), "0015"))
    columns = await db_conn.run_sync(
        lambda c: {column["name"] for column in inspect(c).get_columns("milk_herd_logs")}
    )
    assert "tanque_liters" not in columns


async def test_0018_lets_existing_tecnicos_register_animals(
    db_conn: AsyncConnection, db_backend: str
) -> None:
    await db_conn.run_sync(lambda c: command.upgrade(_config(c), "0017"))

    def new_id() -> object:
        # As sa.Uuid stores it, since the migration looks the rows up by id.
        return uuid.uuid4() if db_backend == "postgresql" else uuid.uuid4().hex

    ranch_id = new_id()
    people = {
        name: new_id()
        for name in ("owner", "admin", "trimmed_admin", "tecnico", "custom", "nutriologo")
    }
    for name, user_id in people.items():
        await db_conn.execute(
            text(
                "INSERT INTO users (id, first_name, email, created_at)"
                " VALUES (:id, :name, :email, :created_at)"
            ),
            {
                "id": user_id,
                "name": name,
                "email": f"{name}@example.com",
                "created_at": CREATED_AT,
            },
        )
    await db_conn.execute(
        text(
            "INSERT INTO ranches (id, name, owner_user_id, created_at)"
            " VALUES (:id, 'El Roble', :owner, :created_at)"
        ),
        {"id": ranch_id, "owner": people["owner"], "created_at": CREATED_AT},
    )
    for name, role, codes in (
        ("owner", "DUENO", "[]"),  # The Dueño has every code, whatever is stored.
        ("admin", "ADMINISTRADOR", '["ANIMALS_CREATE", "USERS_ADD"]'),
        ("trimmed_admin", "ADMINISTRADOR", '["USERS_ADD", "ANIMALS_VIEW"]'),
        ("tecnico", "TECNICO_CAMPO", '["ANIMALS_VIEW", "ANIMALS_EDIT"]'),
        ("custom", "TECNICO_CAMPO", '["EVENTS_RECORD"]'),
        ("nutriologo", "NUTRIOLOGO", '["ANIMALS_VIEW"]'),
    ):
        await db_conn.execute(
            text(
                "INSERT INTO memberships (user_id, ranch_id, role, permissions)"
                " VALUES (:user, :ranch, :role, :codes)"
            ),
            {"user": people[name], "ranch": ranch_id, "role": role, "codes": codes},
        )
    for name, role, sender, accepted_at in (
        ("open", "TECNICO_CAMPO", "owner", None),
        ("open_from_admin", "TECNICO_CAMPO", "admin", None),
        ("ungrantable", "TECNICO_CAMPO", "trimmed_admin", None),
        ("sender_gone", "TECNICO_CAMPO", None, None),
        ("used", "TECNICO_CAMPO", "owner", CREATED_AT),
        ("other_role", "NUTRIOLOGO", "owner", None),
    ):
        await db_conn.execute(
            text(
                "INSERT INTO invitations (id, ranch_id, email, first_name, role, permissions,"
                " token_hash, invited_by_user_id, created_at, expires_at, accepted_at)"
                " VALUES (:id, :ranch, :email, :name, :role, '[\"ANIMALS_VIEW\"]',"
                " :name, :sender, :created_at, :created_at, :accepted_at)"
            ),
            {
                "id": new_id(),
                "ranch": ranch_id,
                "email": f"{name}@example.com",
                "name": name,
                "role": role,
                "sender": people[sender] if sender else None,
                "created_at": CREATED_AT,
                "accepted_at": accepted_at,
            },
        )

    async def stored(table: str) -> dict[str, list[str]]:
        source = (
            "memberships JOIN users ON users.id = memberships.user_id"
            if table == "memberships"
            else table
        )
        rows = await db_conn.execute(text(f"SELECT first_name, permissions FROM {source}"))
        return {
            row.first_name: row.permissions
            if isinstance(row.permissions, list)
            else json.loads(row.permissions)
            for row in rows
        }

    members_before = await stored("memberships")
    invitations_before = await stored("invitations")

    await db_conn.run_sync(_upgrade_head)

    assert await stored("memberships") == {
        **members_before,
        "tecnico": ["ANIMALS_CREATE", "ANIMALS_VIEW", "ANIMALS_EDIT"],
        "custom": ["ANIMALS_CREATE", "EVENTS_RECORD"],
    }
    # Accepting an invitation its sender can't fully grant is refused, so that one is left alone.
    assert await stored("invitations") == {
        **invitations_before,
        "open": ["ANIMALS_CREATE", "ANIMALS_VIEW"],
        "open_from_admin": ["ANIMALS_CREATE", "ANIMALS_VIEW"],
    }

    await db_conn.run_sync(lambda c: command.downgrade(_config(c), "0017"))

    assert await stored("memberships") == members_before
    assert await stored("invitations") == invitations_before


async def test_0019_takes_missing_siniiga_tasks_and_undoes_cleanly(
    db_conn: AsyncConnection, db_backend: str
) -> None:
    await db_conn.run_sync(_upgrade_head)
    ids = {
        name: uuid.uuid4() if db_backend == "postgresql" else uuid.uuid4().hex
        for name in ("owner", "ranch", *TaskKind)
    }
    await db_conn.execute(
        text(
            "INSERT INTO users (id, first_name, email, created_at)"
            " VALUES (:owner, 'Ana', 'ana@example.com', :created_at)"
        ),
        {"owner": ids["owner"], "created_at": CREATED_AT},
    )
    await db_conn.execute(
        text(
            "INSERT INTO ranches (id, name, owner_user_id, created_at)"
            " VALUES (:ranch, 'El Roble', :owner, :created_at)"
        ),
        {"ranch": ids["ranch"], "owner": ids["owner"], "created_at": CREATED_AT},
    )

    async def add_task(kind: str) -> None:
        await db_conn.execute(
            text(
                "INSERT INTO tasks (id, ranch_id, source, kind, title, due_date, created_at)"
                " VALUES (:id, :ranch, 'SYSTEM', :kind, 'x', '2026-12-22', :created_at)"
            ),
            {"id": ids[kind], "ranch": ids["ranch"], "kind": kind, "created_at": CREATED_AT},
        )

    for kind in TaskKind:  # The rebuilt check still takes every kind.
        await add_task(kind)

    await db_conn.run_sync(lambda c: command.downgrade(_config(c), "0018"))

    kinds = (await db_conn.execute(text("SELECT kind FROM tasks"))).scalars().all()
    assert set(kinds) == set(TaskKind) - {
        "MISSING_SINIIGA",
        "SINIIGA_TRANSFER",
        "SINIIGA_TRANSFER_UPDATE",
    }
    indexes = await db_conn.run_sync(lambda c: {i["name"] for i in inspect(c).get_indexes("tasks")})
    assert "uq_tasks_open_alert_id" in indexes
    with pytest.raises(IntegrityError):
        async with db_conn.begin_nested():
            await add_task("MISSING_SINIIGA")
    await db_conn.run_sync(_upgrade_head)


async def test_0023_keeps_ranches_real_and_its_downgrade_drops_the_demos(
    db_conn: AsyncConnection, db_backend: str
) -> None:
    if db_backend != "postgresql":
        pytest.skip("checked on Postgres, as CI runs it")
    await db_conn.run_sync(lambda c: command.upgrade(_config(c), "0022"))
    owner_id = uuid.uuid4()
    await db_conn.execute(
        text("INSERT INTO users (id, first_name, email) VALUES (:id, 'Ana', 'ana@example.com')"),
        {"id": owner_id},
    )
    ranch = "INSERT INTO ranches (id, name, owner_user_id{0}) VALUES (:id, :name, :owner{1})"
    await db_conn.execute(
        text(ranch.format("", "")), {"id": uuid.uuid4(), "name": "El Roble", "owner": owner_id}
    )

    await db_conn.run_sync(_upgrade_head)
    await db_conn.execute(
        text(ranch.format(", is_demo", ", true")),
        {"id": uuid.uuid4(), "name": "Rancho de ejemplo", "owner": owner_id},
    )
    rows = await db_conn.execute(text("SELECT name, is_demo FROM ranches ORDER BY name"))
    assert [tuple(row) for row in rows] == [("El Roble", False), ("Rancho de ejemplo", True)]

    await db_conn.run_sync(lambda c: command.downgrade(_config(c), "0022"))
    assert list(await db_conn.scalars(text("SELECT name FROM ranches"))) == ["El Roble"]
