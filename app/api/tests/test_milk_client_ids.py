"""Client ids on milk-log creates (docs/roadmap/idempotent-event-create-with-client-ids.md): the
offline queue replays a POST safely, and a second device's log of the same day keeps today's
last-write-wins rule."""

import datetime as dt
import uuid
from collections.abc import Sequence
from decimal import Decimal
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.models import MilkCowLog, MilkHerdLog
from smartbell.routes.animals import get_today
from smartbell.services import milk as milk_service
from tests.conftest import Account, sign_up
from tests.test_milk import add_cow

TODAY = dt.date(2026, 11, 20)
DAY = dt.date(2026, 11, 18)


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def herd(
    api: AsyncClient, account: Account, liters: str, log_id: uuid.UUID | str | None
) -> Response:
    body: dict[str, Any] = {"date": DAY.isoformat(), "total_liters": liters}
    if log_id is not None:
        body["id"] = str(log_id)
    return await api.post("/api/milk/herd-logs", headers=account.headers(), json=body)


async def cows(
    api: AsyncClient,
    account: Account,
    entries: Sequence[tuple[uuid.UUID | None, uuid.UUID, str, str]],
    day: dt.date = DAY,
    *,
    replace_day: bool | None = None,
) -> Response:
    body: dict[str, Any] = {
        "date": day.isoformat(),
        "entries": [
            {"animal_id": str(animal), "destination": destination, "liters": liters}
            | ({"id": str(row_id)} if row_id is not None else {})
            for row_id, animal, destination, liters in entries
        ],
    }
    if replace_day is not None:
        body["replace_day"] = replace_day
    return await api.post("/api/milk/cow-logs", headers=account.headers(), json=body)


async def herd_rows(db: AsyncSession) -> list[tuple[dt.date, Decimal]]:
    rows = await db.scalars(select(MilkHerdLog).execution_options(populate_existing=True))
    return [(row.date, row.total_liters) for row in rows]


async def cow_rows(db: AsyncSession) -> list[tuple[str, uuid.UUID, Decimal]]:
    rows = await db.scalars(
        select(MilkCowLog)
        .order_by(MilkCowLog.destination)
        .execution_options(populate_existing=True)
    )
    return [(row.destination.value, row.animal_id, row.liters) for row in rows]


# --- Herd log ----------------------------------------------------------------------------------


async def test_a_herd_log_replay_does_not_undo_a_correction_made_since(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    queued = uuid.uuid4()
    first = await herd(tenant_api, owner, "480", queued)
    corrected = await herd(tenant_api, owner, "512", uuid.uuid4())

    replay = await herd(tenant_api, owner, "480", queued)

    assert first.status_code == corrected.status_code == replay.status_code == 200
    assert replay.json()["total_liters"] == "512.00"
    assert await herd_rows(tenant_db) == [(DAY, Decimal("512.00"))]


async def test_a_second_devices_herd_log_of_the_same_day_overwrites_it(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """Two phones log the same day offline, each with its own id: the last to arrive wins, as
    with any re-post."""
    first_id, second_id = uuid.uuid4(), uuid.uuid4()
    await herd(tenant_api, owner, "480", first_id)

    second = await herd(tenant_api, owner, "500", second_id)

    assert second.json()["total_liters"] == "500.00"
    assert await herd_rows(tenant_db) == [(DAY, Decimal("500.00"))]


async def test_a_herd_log_id_of_another_day_or_ranch_is_a_conflict(
    tenant_api: AsyncClient, owner: Account
) -> None:
    log_id = uuid.uuid4()
    await herd(tenant_api, owner, "480", log_id)
    other = await sign_up(tenant_api, "neighbour")

    other_day = await tenant_api.post(
        "/api/milk/herd-logs",
        headers=owner.headers(),
        json={"id": str(log_id), "date": "2026-11-19", "total_liters": "1"},
    )
    other_ranch = await herd(tenant_api, other, "1", log_id)

    assert other_day.status_code == other_ranch.status_code == 409
    assert other_ranch.json() == {"detail": {"code": "milk_log_id_conflict", "reason": "other_log"}}
    assert "480" not in other_ranch.text


async def test_a_milk_log_id_must_be_a_uuid(tenant_api: AsyncClient, owner: Account) -> None:
    response = await herd(tenant_api, owner, "480", "123")

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "id"]


# --- Cow logs ----------------------------------------------------------------------------------


async def test_a_cow_log_replay_answers_the_stored_rows_without_writing(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    ids = [uuid.uuid4(), uuid.uuid4()]
    body = [(ids[0], cow, "TANQUE", "20"), (ids[1], cow, "BECERRAS", "4")]
    first = await cows(tenant_api, owner, body)
    # Corrected since, from another screen with its own ids: the rows keep theirs.
    correction = [(uuid.uuid4(), cow, "TANQUE", "22"), (uuid.uuid4(), cow, "BECERRAS", "4")]
    corrected = await cows(tenant_api, owner, correction)

    replay = await cows(tenant_api, owner, body)

    assert first.status_code == corrected.status_code == replay.status_code == 200
    assert replay.json()["logs"] == corrected.json()["logs"]
    assert sorted(await cow_rows(tenant_db)) == sorted(
        [("TANQUE", cow, Decimal("22.00")), ("BECERRAS", cow, Decimal("4.00"))]
    )


async def test_a_partly_stored_cow_log_body_writes_only_its_new_cows(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """Replays are judged per cow: a queued body that gained a cow before its retry writes the
    new cow and leaves the cow it already logged as she is now, correction included."""
    first_cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    second_cow = await add_cow(tenant_api, tenant_db, owner, "0101")
    ids = [uuid.uuid4(), uuid.uuid4()]
    await cows(tenant_api, owner, [(ids[0], first_cow, "TANQUE", "20")])
    await cows(tenant_api, owner, [(uuid.uuid4(), first_cow, "TANQUE", "17")])

    both = await cows(
        tenant_api,
        owner,
        [(ids[0], first_cow, "TANQUE", "20"), (ids[1], second_cow, "TANQUE", "18")],
    )

    assert both.status_code == 200, both.text
    assert sorted(await cow_rows(tenant_db)) == sorted(
        [("TANQUE", first_cow, Decimal("17.00")), ("TANQUE", second_cow, Decimal("18.00"))]
    )
    assert sorted((log["animal_id"], log["liters"]) for log in both.json()["logs"]) == sorted(
        [(str(first_cow), "17.00"), (str(second_cow), "18.00")]
    )


async def test_a_partly_stored_body_does_not_bring_back_a_dropped_destination(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    first_cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    second_cow = await add_cow(tenant_api, tenant_db, owner, "0101")
    stored = [(uuid.uuid4(), first_cow, "TANQUE", "20"), (uuid.uuid4(), first_cow, "BECERRAS", "4")]
    await cows(tenant_api, owner, stored)
    await cows(tenant_api, owner, [(uuid.uuid4(), first_cow, "TANQUE", "24")])

    retry = await cows(tenant_api, owner, [*stored, (uuid.uuid4(), second_cow, "TANQUE", "18")])

    assert retry.status_code == 200, retry.text
    assert sorted(await cow_rows(tenant_db)) == sorted(
        [("TANQUE", first_cow, Decimal("24.00")), ("TANQUE", second_cow, Decimal("18.00"))]
    )


async def test_a_cow_with_one_new_entry_has_her_day_replaced_whole(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """A cow with any new entry is fresh input for her: the body replaces her day, as before."""
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    tank = (uuid.uuid4(), cow, "TANQUE", "20")
    await cows(tenant_api, owner, [tank])

    response = await cows(tenant_api, owner, [tank, (uuid.uuid4(), cow, "BECERRAS", "3")])

    assert response.status_code == 200, response.text
    assert sorted(await cow_rows(tenant_db)) == sorted(
        [("TANQUE", cow, Decimal("20.00")), ("BECERRAS", cow, Decimal("3.00"))]
    )


async def test_a_partly_stored_body_answers_a_cow_removed_since(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """The removed cow is only replayed, so she doesn't refuse the new cow's log."""
    removed_cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    new_cow = await add_cow(tenant_api, tenant_db, owner, "0101")
    stored = (uuid.uuid4(), removed_cow, "TANQUE", "20")
    await cows(tenant_api, owner, [stored])
    removed = await tenant_api.post(
        f"/api/animals/{removed_cow}/removal",
        headers=owner.headers(),
        json={"reason": "VENTA_OTRO_RANCHO"},
    )
    assert removed.status_code in (200, 204), removed.text

    retry = await cows(tenant_api, owner, [stored, (uuid.uuid4(), new_cow, "TANQUE", "18")])

    assert retry.status_code == 200, retry.text
    assert sorted(await cow_rows(tenant_db)) == sorted(
        [("TANQUE", removed_cow, Decimal("20.00")), ("TANQUE", new_cow, Decimal("18.00"))]
    )


async def test_a_replay_of_a_cow_deleted_as_a_mistake_is_answered(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """ERROR_REGISTRO deletes the cow: a replay of her log is answered, not a 500."""
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    body = [(uuid.uuid4(), cow, "TANQUE", "20")]
    await cows(tenant_api, owner, body)
    deleted = await tenant_api.post(
        f"/api/animals/{cow}/removal",
        headers=owner.headers(),
        json={"reason": "ERROR_REGISTRO"},
    )
    assert deleted.status_code in (200, 204), deleted.text

    replay = await cows(tenant_api, owner, body)

    assert replay.status_code == 200, replay.text
    assert replay.json()["warnings"] == []


async def test_two_devices_interleaved_retries_keep_the_latest_correction(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """Device A logs a cow, device B logs her and a second cow, someone corrects both, then both
    devices retry: A's queued body has gained a third cow by then. Only that cow is written."""
    first_cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    second_cow = await add_cow(tenant_api, tenant_db, owner, "0101")
    third_cow = await add_cow(tenant_api, tenant_db, owner, "0102")
    device_a = [(uuid.uuid4(), first_cow, "TANQUE", "20")]
    device_b = [
        (uuid.uuid4(), first_cow, "TANQUE", "21"),
        (uuid.uuid4(), second_cow, "TANQUE", "15"),
    ]
    await cows(tenant_api, owner, device_a)
    await cows(tenant_api, owner, device_b)
    await cows(
        tenant_api,
        owner,
        [(uuid.uuid4(), first_cow, "TANQUE", "19"), (uuid.uuid4(), second_cow, "TANQUE", "16")],
    )

    retry_b = await cows(tenant_api, owner, device_b)
    retry_a = await cows(tenant_api, owner, [*device_a, (uuid.uuid4(), third_cow, "TANQUE", "12")])
    retry_b_again = await cows(tenant_api, owner, device_b)

    assert retry_b.status_code == retry_a.status_code == retry_b_again.status_code == 200
    assert sorted(await cow_rows(tenant_db)) == sorted(
        [
            ("TANQUE", first_cow, Decimal("19.00")),
            ("TANQUE", second_cow, Decimal("16.00")),
            ("TANQUE", third_cow, Decimal("12.00")),
        ]
    )


async def test_a_second_devices_cow_log_replaces_her_day(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    first_id, second_id = uuid.uuid4(), uuid.uuid4()
    await cows(tenant_api, owner, [(first_id, cow, "TANQUE", "20")])

    second = await cows(tenant_api, owner, [(second_id, cow, "TANQUE", "21")])

    assert second.status_code == 200
    assert await cow_rows(tenant_db) == [("TANQUE", cow, Decimal("21.00"))]


async def test_a_cow_log_id_of_another_row_or_ranch_is_a_conflict(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    other_cow = await add_cow(tenant_api, tenant_db, owner, "0101")
    row_id = uuid.uuid4()
    await cows(tenant_api, owner, [(row_id, cow, "TANQUE", "20")])
    neighbour = await sign_up(tenant_api, "neighbour")
    their_cow = await add_cow(tenant_api, tenant_db, neighbour, "0100")

    on_other_cow = await cows(tenant_api, owner, [(row_id, other_cow, "TANQUE", "20")])
    on_other_destination = await cows(tenant_api, owner, [(row_id, cow, "BECERRAS", "20")])
    on_other_day = await cows(tenant_api, owner, [(row_id, cow, "TANQUE", "20")], TODAY)
    on_other_ranch = await cows(tenant_api, neighbour, [(row_id, their_cow, "TANQUE", "20")])

    for response in (on_other_cow, on_other_destination, on_other_day, on_other_ranch):
        assert response.status_code == 409, response.text
        assert response.json()["detail"] == {"code": "milk_log_id_conflict", "reason": "other_log"}
    assert await cow_rows(tenant_db) == [("TANQUE", cow, Decimal("20.00"))]


async def test_an_id_twice_in_one_body_is_refused(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    row_id = uuid.uuid4()

    response = await cows(
        tenant_api, owner, [(row_id, cow, "TANQUE", "20"), (row_id, cow, "BECERRAS", "2")]
    )

    assert response.status_code == 422
    assert response.json()["detail"][0]["type"] == "duplicate_id"


async def test_a_cow_log_replay_answers_even_after_the_cow_was_removed(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    body = [(uuid.uuid4(), cow, "TANQUE", "20")]
    first = await cows(tenant_api, owner, body)
    removed = await tenant_api.post(
        f"/api/animals/{cow}/removal",
        headers=owner.headers(),
        json={"reason": "VENTA_OTRO_RANCHO"},
    )
    assert removed.status_code in (200, 204), removed.text

    replay = await cows(tenant_api, owner, body)
    new = await cows(tenant_api, owner, [(uuid.uuid4(), cow, "TANQUE", "20")])

    assert replay.status_code == 200, replay.text
    assert replay.json()["logs"] == first.json()["logs"]
    assert new.status_code == 409
    assert new.json() == {"detail": "animal_removed"}


async def test_a_cow_log_id_inserted_elsewhere_at_the_same_moment_is_a_conflict(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The lookup ran before the other insert committed: the primary key catches it, and the
    answer is the 409 the lookup would have given, not a 500."""
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    other_cow = await add_cow(tenant_api, tenant_db, owner, "0101")
    row_id = uuid.uuid4()
    await cows(tenant_api, owner, [(row_id, cow, "TANQUE", "20")])
    real = milk_service._stored_cow_log_ids
    calls = 0

    async def blind_then_real(*args: Any, **kwargs: Any) -> Any:
        nonlocal calls
        calls += 1
        return set() if calls == 1 else await real(*args, **kwargs)

    monkeypatch.setattr(milk_service, "_stored_cow_log_ids", blind_then_real)

    response = await cows(tenant_api, owner, [(row_id, other_cow, "TANQUE", "20")])

    assert calls == 2
    assert response.status_code == 409, response.text
    assert response.json()["detail"] == {"code": "milk_log_id_conflict", "reason": "other_log"}
    assert await cow_rows(tenant_db) == [("TANQUE", cow, Decimal("20.00"))]


async def test_a_second_devices_late_herd_retry_does_not_undo_a_correction(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """Every accepted id is kept, not only the one the row was created with."""
    await herd(tenant_api, owner, "480", uuid.uuid4())
    second_device = uuid.uuid4()
    await herd(tenant_api, owner, "500", second_device)
    await herd(tenant_api, owner, "512", uuid.uuid4())

    retry = await herd(tenant_api, owner, "500", second_device)

    assert retry.status_code == 200, retry.text
    assert retry.json()["total_liters"] == "512.00"
    assert await herd_rows(tenant_db) == [(DAY, Decimal("512.00"))]


async def test_a_replay_of_a_deleted_herd_log_does_not_bring_it_back(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    log_id = uuid.uuid4()
    await herd(tenant_api, owner, "480", log_id)
    deleted = await tenant_api.delete(f"/api/milk/herd-logs/{DAY}", headers=owner.headers())
    assert deleted.status_code == 204

    replay = await herd(tenant_api, owner, "480", log_id)

    assert replay.status_code == 409
    assert replay.json()["detail"] == {"code": "milk_log_id_conflict", "reason": "deleted"}
    assert await herd_rows(tenant_db) == []


async def test_a_second_devices_late_cow_retry_does_not_undo_a_correction(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    await cows(tenant_api, owner, [(uuid.uuid4(), cow, "TANQUE", "20")])
    second_device = [(uuid.uuid4(), cow, "TANQUE", "21")]
    await cows(tenant_api, owner, second_device)
    await cows(tenant_api, owner, [(uuid.uuid4(), cow, "TANQUE", "18")])

    retry = await cows(tenant_api, owner, second_device)

    assert retry.status_code == 200, retry.text
    assert await cow_rows(tenant_db) == [("TANQUE", cow, Decimal("18.00"))]


async def test_a_cow_log_replay_does_not_bring_back_a_destination_dropped_since(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    body = [(uuid.uuid4(), cow, "TANQUE", "20"), (uuid.uuid4(), cow, "BECERRAS", "4")]
    await cows(tenant_api, owner, body)
    await cows(tenant_api, owner, [(uuid.uuid4(), cow, "TANQUE", "24")])

    replay = await cows(tenant_api, owner, body)

    assert replay.status_code == 200, replay.text
    assert await cow_rows(tenant_db) == [("TANQUE", cow, Decimal("24.00"))]


async def test_a_replayed_cow_is_warned_about_her_rows_as_they_are_now(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """Her tank litres were moved to ANTIBIOTICOS since: no tank warning for rows that are gone."""
    treated = await add_cow(
        tenant_api, tenant_db, owner, "0100", withdrawal_until=DAY + dt.timedelta(days=2)
    )
    new_cow = await add_cow(tenant_api, tenant_db, owner, "0101")
    stored = (uuid.uuid4(), treated, "TANQUE", "12")
    first = await cows(tenant_api, owner, [stored])
    await cows(tenant_api, owner, [(uuid.uuid4(), treated, "ANTIBIOTICOS", "12")])

    retry = await cows(tenant_api, owner, [stored, (uuid.uuid4(), new_cow, "TANQUE", "20")])

    assert first.json()["warnings"] == [{"animal_id": str(treated), "code": "WITHDRAWAL_TO_TANK"}]
    assert retry.status_code == 200, retry.text
    assert retry.json()["warnings"] == []


async def test_a_refusal_after_a_replayed_cow_names_its_index_in_the_body(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    bull = (
        await tenant_api.post(
            "/api/animals",
            headers=owner.headers(),
            json={"control_id": "Toro 1", "birth_date": "2022-01-15", "sex": "MACHO"},
        )
    ).json()["id"]
    stored = (uuid.uuid4(), cow, "TANQUE", "20")
    await cows(tenant_api, owner, [stored])

    response = await cows(
        tenant_api, owner, [stored, (uuid.uuid4(), uuid.UUID(bull), "TANQUE", "1")]
    )

    assert response.status_code == 422, response.text
    error = response.json()["detail"][0]
    assert (error["loc"], error["type"]) == (["body", "entries", "1", "animal_id"], "not_a_cow")


async def test_a_cow_replay_after_deleting_one_destination_leaves_it_deleted(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    # The profile deletes one row; the original write, still queued, replays later.
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    queued = [(uuid.uuid4(), cow, "TANQUE", "20"), (uuid.uuid4(), cow, "BECERRAS", "2")]
    await cows(tenant_api, owner, queued)
    deleted = await tenant_api.delete(
        f"/api/milk/cow-logs/{cow}/{DAY}/BECERRAS", headers=owner.headers()
    )
    assert deleted.status_code == 204

    replay = await cows(tenant_api, owner, queued)

    assert replay.status_code == 200, replay.text
    assert await cow_rows(tenant_db) == [("TANQUE", cow, Decimal("20.00"))]


async def test_an_old_shape_replay_keeps_a_split_made_since(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    # An older client queued `total_liters`; the day was then corrected by destination.
    log_id = uuid.uuid4()
    await herd(tenant_api, owner, "480", log_id)
    body = {"date": DAY.isoformat(), "by_destination": {"TANQUE": "400", "BECERRAS": "20"}}
    await tenant_api.post("/api/milk/herd-logs", headers=owner.headers(), json=body)

    replay = await herd(tenant_api, owner, "480", log_id)

    assert replay.status_code == 200, replay.text
    assert replay.json()["by_destination"]["BECERRAS"] == "20.00"
    log = (
        await tenant_db.scalars(select(MilkHerdLog).execution_options(populate_existing=True))
    ).one()
    assert (log.tanque_liters, log.becerras_liters) == (Decimal("400.00"), Decimal("20.00"))


# --- Cow logs, one destination at a time (replace_day: false) ------------------------------------


async def test_a_late_merge_keeps_the_destination_another_device_logged(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    await cows(tenant_api, owner, [(uuid.uuid4(), cow, "ANTIBIOTICOS", "4")])

    late = await cows(tenant_api, owner, [(uuid.uuid4(), cow, "TANQUE", "20")], replace_day=False)

    assert late.status_code == 200, late.text
    assert sorted((log["destination"], log["liters"]) for log in late.json()["logs"]) == [
        ("ANTIBIOTICOS", "4.00"),
        ("TANQUE", "20.00"),
    ]
    assert sorted(await cow_rows(tenant_db)) == [
        ("ANTIBIOTICOS", cow, Decimal("4.00")),
        ("TANQUE", cow, Decimal("20.00")),
    ]


async def test_a_merge_overwrites_the_destination_it_names(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    await cows(tenant_api, owner, [(uuid.uuid4(), cow, "TANQUE", "20")])

    response = await cows(
        tenant_api, owner, [(uuid.uuid4(), cow, "TANQUE", "22")], replace_day=False
    )

    assert response.status_code == 200, response.text
    assert await cow_rows(tenant_db) == [("TANQUE", cow, Decimal("22.00"))]


async def test_a_merge_replay_does_not_undo_a_correction_or_a_delete(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    body = [(uuid.uuid4(), cow, "TANQUE", "20")]
    await cows(tenant_api, owner, body, replace_day=False)
    await cows(tenant_api, owner, [(uuid.uuid4(), cow, "TANQUE", "22")], replace_day=False)

    corrected = await cows(tenant_api, owner, body, replace_day=False)

    assert corrected.status_code == 200, corrected.text
    assert [log["liters"] for log in corrected.json()["logs"]] == ["22.00"]
    assert await cow_rows(tenant_db) == [("TANQUE", cow, Decimal("22.00"))]

    deleted = await tenant_api.delete(
        f"/api/milk/cow-logs/{cow}/{DAY}/TANQUE", headers=owner.headers()
    )
    assert deleted.status_code == 204

    gone = await cows(tenant_api, owner, body, replace_day=False)

    assert gone.status_code == 200, gone.text
    assert gone.json()["logs"] == []
    assert await cow_rows(tenant_db) == []


async def test_a_merge_judges_replays_per_entry(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    """A stored entry next to a new one of the same cow keeps its correction."""
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    tank = (uuid.uuid4(), cow, "TANQUE", "20")
    await cows(tenant_api, owner, [tank], replace_day=False)
    await cows(tenant_api, owner, [(uuid.uuid4(), cow, "TANQUE", "22")], replace_day=False)

    response = await cows(
        tenant_api, owner, [tank, (uuid.uuid4(), cow, "BECERRAS", "3")], replace_day=False
    )

    assert response.status_code == 200, response.text
    assert sorted(await cow_rows(tenant_db)) == [
        ("BECERRAS", cow, Decimal("3.00")),
        ("TANQUE", cow, Decimal("22.00")),
    ]


async def test_a_merge_keeps_the_refusals(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    cow = await add_cow(tenant_api, tenant_db, owner, "0100")
    row_id = uuid.uuid4()
    await cows(tenant_api, owner, [(row_id, cow, "TANQUE", "20")], replace_day=False)
    neighbour = await sign_up(tenant_api, "neighbour")

    other_destination = await cows(
        tenant_api, owner, [(row_id, cow, "BECERRAS", "3")], replace_day=False
    )
    twice = await cows(
        tenant_api,
        owner,
        [(None, cow, "TANQUE", "1"), (None, cow, "TANQUE", "2")],
        replace_day=False,
    )
    other_ranch = await cows(tenant_api, neighbour, [(None, cow, "TANQUE", "1")], replace_day=False)

    assert other_destination.status_code == 409
    assert twice.status_code == 422
    assert other_ranch.status_code == 404
    assert await cow_rows(tenant_db) == [("TANQUE", cow, Decimal("20.00"))]
