"""Cows in production over time (`track-cows-in-production-over-time`): the daily job's herd counts,
litres per cow from each day's count, `GET /herd/counts` and the backfill from events."""

import datetime as dt
import uuid
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from smartbell.db import make_sessionmaker
from smartbell.enums import Role
from smartbell.jobs import backfill_herd_counts
from smartbell.jobs.daily import run_all, run_ranch
from smartbell.models import HerdDailyCount, Membership, Ranch
from smartbell.routes.animals import get_today
from smartbell.services import herd_counts
from smartbell.services.herd_counts import HerdCounts
from tests.conftest import Account, add_member, sign_up

TODAY = dt.date(2026, 11, 20)  # A Friday.
START = dt.date(2026, 11, 1)


def day(n: int) -> dt.date:
    return START + dt.timedelta(days=n - 1)


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    on(tenant_app, TODAY)


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


def on(app: FastAPI, today: dt.date) -> None:
    app.dependency_overrides[get_today] = lambda: today


async def animal(api: AsyncClient, account: Account, control_id: str, **fields: Any) -> uuid.UUID:
    body = {"control_id": control_id, "birth_date": "2022-01-15"} | fields
    response = await api.post("/api/animals", headers=account.headers(), json=body)
    assert response.status_code == 201, response.text
    return uuid.UUID(response.json()["id"])


async def cow(api: AsyncClient, account: Account, control_id: str, **fields: Any) -> uuid.UUID:
    return await animal(
        api,
        account,
        control_id,
        **{"last_calving_date": "2026-06-01", "lactation_number": 2} | fields,
    )


async def pregnant(
    api: AsyncClient, account: Account, control_id: str, served: dt.date, **fields: Any
) -> uuid.UUID:
    return await animal(
        api,
        account,
        control_id,
        repro_stage="GESTANTE",
        repro_stage_date=(served + dt.timedelta(days=40)).isoformat(),
        last_service_date=served.isoformat(),
        **fields,
    )


async def event(
    api: AsyncClient, account: Account, animal_id: uuid.UUID, when: dt.date, payload: Any
) -> None:
    response = await api.post(
        f"/api/animals/{animal_id}/events",
        headers=account.headers(),
        json={"occurred_on": when.isoformat(), "payload": payload},
    )
    assert response.status_code == 201, response.text


async def rows_of(db: AsyncSession, ranch_id: uuid.UUID) -> dict[dt.date, HerdCounts]:
    rows = await db.scalars(
        select(HerdDailyCount)
        .where(HerdDailyCount.ranch_id == ranch_id)
        .order_by(HerdDailyCount.day)
        .execution_options(populate_existing=True)
    )
    return {
        row.day: HerdCounts(**{name: getattr(row, name) for name in herd_counts.COUNT_NAMES})
        for row in rows
    }


async def put_row(db: AsyncSession, ranch_id: uuid.UUID, when: dt.date, lactating: int) -> None:
    db.add(
        HerdDailyCount(
            ranch_id=ranch_id,
            day=when,
            lactating=lactating,
            dry=0,
            sick=0,
            in_withdrawal=0,
            active_cows=lactating,
            heifers=0,
            bulls_on_ranch=0,
        )
    )
    await db.commit()


# --- A herd that changes over the month ---------------------------------------------------------

# Cow "Seca": pregnant, dries off at expected calving - 60 days, on day 8.
DRY_OFF = day(8)
SECA_SERVED = DRY_OFF + dt.timedelta(days=60) - dt.timedelta(days=283)
# Heifer "Primeriza": pregnant, calves on day 10 and becomes a lactating cow.
FIRST_CALVING = day(10)
HEIFER_SERVED = FIRST_CALVING - dt.timedelta(days=282)
ILL_ON = day(4)  # Cow "A": mastitis with an antibiotic, so 5 days + 7 of withdrawal.
WITHDRAWAL_END = ILL_ON + dt.timedelta(days=12)
REMOVED_ON = day(12)  # Cow "Muerte" dies.


async def changing_herd(
    app: FastAPI, api: AsyncClient, db: AsyncSession, account: Account, *, run_job: bool
) -> dict[str, uuid.UUID]:
    """Drive the herd day by day through November, running the daily job after each day's
    records when `run_job` (as at 05:00 the next morning, the job sees them)."""
    ids: dict[str, uuid.UUID] = {}
    for n in range(1, 20):
        today = day(n)
        on(app, today)
        if n == 1:
            ids["a"] = await cow(api, account, "A")
            ids["seca"] = await pregnant(
                api, account, "Seca", SECA_SERVED, last_calving_date="2025-09-01"
            )
            ids["primeriza"] = await pregnant(
                api, account, "Primeriza", HEIFER_SERVED, birth_date="2024-12-01"
            )
            ids["muerte"] = await cow(api, account, "Muerte")
            ids["vaquilla"] = await animal(api, account, "Vaquilla", birth_date="2025-05-01")
            for name, availability in (("Toro", "EN_RANCHO"), ("Pajilla", "SEMEN")):
                ids[name] = await animal(
                    api,
                    account,
                    name,
                    sex="MACHO",
                    birth_date="2020-01-01",
                    development_stage="TORO",
                    bull_availability=availability,
                )
        if today == ILL_ON:
            treatment = {
                "type": "ANTIBIOTICO",
                "presentation": "INYECCION",
                "start_date": ILL_ON.isoformat(),
            }
            await event(
                api,
                account,
                ids["a"],
                ILL_ON,
                {"type": "ILLNESS", "illness": "MASTITIS", "treatment": treatment},
            )
        if today == FIRST_CALVING:
            await event(
                api,
                account,
                ids["primeriza"],
                FIRST_CALVING,
                {"type": "CALVING", "calf_registered": False},
            )
        if today == REMOVED_ON:
            response = await api.post(
                f"/api/animals/{ids['muerte']}/removal",
                headers=account.headers(),
                json={"reason": "MUERTE"},
            )
            assert response.status_code == 200, response.text
        if run_job:
            await run_ranch(db, account.ranch_id, today)
            await db.commit()
    on(app, TODAY)
    return ids


def expected(n: int) -> HerdCounts:
    when = day(n)
    calved = when >= FIRST_CALVING
    alive = when < REMOVED_ON
    lactating = 1 + (when < DRY_OFF) + calved + alive  # A, Seca, Primeriza, Muerte
    return HerdCounts(
        lactating=lactating,
        dry=int(when >= DRY_OFF),
        sick=int(when >= ILL_ON),
        in_withdrawal=int(ILL_ON <= when <= WITHDRAWAL_END),
        active_cows=2 + calved + alive,
        heifers=1 + (not calved),
        bulls_on_ranch=1,  # The semen-only bull isn't on the ranch.
    )


async def test_the_daily_job_records_one_row_per_ranch_per_day(
    tenant_app: FastAPI,
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
) -> None:
    neighbour = await sign_up(tenant_api, "neighbour")
    await changing_herd(tenant_app, tenant_api, tenant_db, owner, run_job=True)

    recorded = await rows_of(tenant_db, owner.ranch_id)
    assert recorded == {day(n): expected(n) for n in range(1, 20)}

    # Run the whole job twice on one day: one row per ranch, rewritten, not duplicated.
    now = dt.datetime.combine(TODAY, dt.time(5), tzinfo=dt.UTC) + dt.timedelta(hours=7)
    await run_all(make_sessionmaker(schema), now)
    await run_all(make_sessionmaker(schema), now)
    rows = (
        await tenant_db.execute(
            select(HerdDailyCount.ranch_id, func.count())
            .where(HerdDailyCount.day == TODAY)
            .group_by(HerdDailyCount.ranch_id)
        )
    ).all()
    assert dict(rows) == {owner.ranch_id: 1, neighbour.ranch_id: 1}
    assert (await rows_of(tenant_db, neighbour.ranch_id))[TODAY] == HerdCounts()


async def test_the_backfill_rebuilds_what_the_job_would_have_recorded(
    tenant_app: FastAPI,
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    schema: AsyncEngine,
    owner: Account,
) -> None:
    await changing_herd(tenant_app, tenant_api, tenant_db, owner, run_job=False)
    sessions = make_sessionmaker(schema)

    [first] = await backfill_herd_counts.run(sessions, TODAY, owner.ranch_id)
    [second] = await backfill_herd_counts.run(sessions, TODAY, owner.ranch_id)

    assert (first.start, first.end) == (day(1), day(19))  # From the first registration.
    assert (first.written, first.kept, first.unknown) == (19, 0, 0)
    assert (second.written, second.kept, second.unknown) == (0, 19, 0)
    assert await rows_of(tenant_db, owner.ranch_id) == {day(n): expected(n) for n in range(1, 20)}


async def test_the_backfill_keeps_existing_rows_and_leaves_unknown_days_empty(
    tenant_app: FastAPI, tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    on(tenant_app, day(1))
    await cow(tenant_api, owner, "A")
    on(tenant_app, day(6))
    await cow(tenant_api, owner, "Comprada")  # Born long ago, registered on day 6.
    await animal(tenant_api, owner, "Becerra", birth_date=day(6).isoformat())
    await put_row(tenant_db, owner.ranch_id, day(8), lactating=7)

    result = await herd_counts.backfill(tenant_db, owner.ranch_id, TODAY, end=day(9))
    await tenant_db.commit()

    # Days 1-5 can't be known: "Comprada" was alive but not yet registered.
    assert (result.written, result.kept, result.unknown) == (3, 1, 5)
    recorded = await rows_of(tenant_db, owner.ranch_id)
    assert sorted(recorded) == [day(6), day(7), day(8), day(9)]
    assert recorded[day(6)] == HerdCounts(lactating=2, active_cows=2, heifers=1)
    assert recorded[day(8)].lactating == 7  # The existing row is never replaced.


async def test_a_registration_error_is_never_counted(
    tenant_app: FastAPI, tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    on(tenant_app, day(1))
    await cow(tenant_api, owner, "A")
    wrong = await cow(tenant_api, owner, "Error")
    on(tenant_app, day(3))
    response = await tenant_api.post(
        f"/api/animals/{wrong}/removal",
        headers=owner.headers(),
        json={"reason": "ERROR_REGISTRO"},
    )
    assert response.status_code == 204, response.text

    await herd_counts.backfill(tenant_db, owner.ranch_id, day(5))
    await tenant_db.commit()

    recorded = await rows_of(tenant_db, owner.ranch_id)
    assert {when: counts.lactating for when, counts in recorded.items()} == {
        day(1): 1,
        day(2): 1,
        day(3): 1,
        day(4): 1,
    }


# --- Litres per cow from each day's count -------------------------------------------------------


async def herd_log(api: AsyncClient, account: Account, when: dt.date, liters: str) -> None:
    response = await api.post(
        "/api/milk/herd-logs",
        headers=account.headers(),
        json={"date": when.isoformat(), "total_liters": liters},
    )
    assert response.status_code == 200, response.text


async def summary(api: AsyncClient, account: Account, **params: str) -> dict[str, Any]:
    response = await api.get("/api/milk/summary", headers=account.headers(), params=params)
    assert response.status_code == 200, response.text
    result: dict[str, Any] = response.json()
    return result


async def test_litres_per_cow_divide_by_each_periods_lactating_count(
    tenant_app: FastAPI, tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    on(tenant_app, TODAY)
    for name in ("A", "B", "C", "D"):
        await cow(tenant_api, owner, name)  # 4 cows lactating today.
    # October: 10 cows lactating; November 2: 5; November 3 has no count.
    for when in (dt.date(2026, 10, 5), dt.date(2026, 10, 6)):
        await herd_log(tenant_api, owner, when, "200")
        await put_row(tenant_db, owner.ranch_id, when, lactating=10)
    await herd_log(tenant_api, owner, dt.date(2026, 11, 2), "100")
    await put_row(tenant_db, owner.ranch_id, dt.date(2026, 11, 2), lactating=5)
    await herd_log(tenant_api, owner, dt.date(2026, 11, 3), "100")
    await herd_log(tenant_api, owner, dt.date(2026, 11, 19), "120")
    await put_row(tenant_db, owner.ranch_id, dt.date(2026, 11, 19), lactating=3)

    monthly = await summary(
        tenant_api, owner, granularity="MONTH", start="2026-10-01", end="2026-11-20"
    )

    assert monthly["lactating_cows"] == 4  # Today's, from the projection.
    october, november = monthly["buckets"]
    assert (october["avg_lactating_cows"], october["lactating_fallback_days"]) == ("10.00", 0)
    assert october["avg_liters_per_cow"] == "20.00"  # 200 L a day ÷ 10 cows, not ÷ 4.
    # Nov 2 (5 cows), Nov 3 (no count: today's 4) and Nov 19 (3): 4 cows on average.
    assert (november["avg_lactating_cows"], november["lactating_fallback_days"]) == ("4.00", 1)
    assert november["avg_daily_liters"] == "106.67"
    assert november["avg_liters_per_cow"] == "26.67"
    # The KPI tile divides the latest day by that day's count.
    assert monthly["latest"] == {
        "date": "2026-11-19",
        "total_liters": "120.00",
        "liters_per_cow": "40.00",
        "lactating_cows": 3,
        "lactating_fallback": False,
        "tank_liters": "120.00",  # Logged as a total: all tank.
        "tank_liters_per_cow": "40.00",
    }

    daily = await summary(
        tenant_api, owner, granularity="DAY", start="2026-11-02", end="2026-11-03"
    )
    assert [
        (b["avg_liters_per_cow"], b["avg_lactating_cows"], b["lactating_fallback_days"])
        for b in daily["buckets"]
    ] == [("20.00", "5.00", 0), ("25.00", "4.00", 1)]
    assert daily["latest"]["lactating_fallback"] is True  # Nov 3 has no count.
    assert daily["latest"]["lactating_cows"] == 4


# --- GET /herd/counts ---------------------------------------------------------------------------


async def counts(api: AsyncClient, headers: dict[str, str], **params: str) -> Any:
    return await api.get("/api/herd/counts", headers=headers, params=params)


@pytest.mark.parametrize(
    ("granularity", "start", "end", "buckets"),
    [
        ("DAY", "2026-11-02", "2026-11-04", [("2026-11-02", "2026-11-02", 1)]),
        ("WEEK", "2026-11-04", "2026-11-12", [("2026-11-02", "2026-11-08", 2)]),
        ("MONTH", "2026-10-15", "2026-11-20", [("2026-10-01", "2026-10-31", 1)]),
        ("QUARTER", "2026-08-01", "2026-11-20", [("2026-07-01", "2026-09-30", 0)]),
        ("SEMESTER", "2026-01-01", "2026-12-31", [("2026-01-01", "2026-06-30", 0)]),
        ("YEAR", "2025-06-01", "2026-11-20", [("2025-01-01", "2025-12-31", 0)]),
    ],
)
async def test_counts_come_in_the_milk_summarys_buckets(
    tenant_api: AsyncClient,
    tenant_db: AsyncSession,
    owner: Account,
    granularity: str,
    start: str,
    end: str,
    buckets: list[tuple[str, str, int]],
) -> None:
    await put_row(tenant_db, owner.ranch_id, dt.date(2026, 10, 20), lactating=9)
    await put_row(tenant_db, owner.ranch_id, dt.date(2026, 11, 2), lactating=4)
    await put_row(tenant_db, owner.ranch_id, dt.date(2026, 11, 5), lactating=7)
    await put_row(tenant_db, owner.ranch_id, dt.date(2026, 11, 10), lactating=6)

    response = await counts(
        tenant_api, owner.headers(), granularity=granularity, start=start, end=end
    )
    milk = await summary(tenant_api, owner, granularity=granularity, start=start, end=end)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["granularity"] == granularity
    # The same buckets as the milk summary, every one present.
    assert [(b["start"], b["end"]) for b in body["buckets"]] == [
        (b["start"], b["end"]) for b in milk["buckets"]
    ]
    first = body["buckets"][0]
    assert [(first["start"], first["end"], first["days_recorded"])] == buckets
    by_start = {b["start"]: b for b in body["buckets"]}
    if granularity == "WEEK":
        week = by_start["2026-11-02"]
        assert week["average"]["lactating"] == "5.50"  # (4 + 7) ÷ 2 recorded days.
        assert (week["last_date"], week["last"]["lactating"]) == ("2026-11-05", 7)
        assert by_start["2026-11-09"]["days_recorded"] == 1
    if granularity == "DAY":
        assert [b["days_recorded"] for b in body["buckets"]] == [1, 0, 0]
        assert body["buckets"][1]["average"] is None  # Left empty, not guessed.
        assert body["buckets"][1]["last"] is None
    if granularity == "MONTH":
        november = by_start["2026-11-01"]
        # Three recorded days plus today, counted live (no cows registered here).
        assert november["days_recorded"] == 4
        assert november["average"]["lactating"] == "4.25"


async def test_counts_default_to_the_last_week_and_refuse_bad_ranges(
    tenant_api: AsyncClient, owner: Account
) -> None:
    default = await counts(tenant_api, owner.headers())
    backwards = await counts(tenant_api, owner.headers(), start="2026-11-10", end="2026-11-01")
    too_long = await counts(
        tenant_api, owner.headers(), granularity="DAY", start="2025-01-01", end="2026-11-20"
    )

    assert default.status_code == 200
    body = default.json()
    assert (body["granularity"], body["start"], body["end"]) == ("DAY", "2026-11-14", "2026-11-20")
    assert len(body["buckets"]) == 7
    assert backwards.status_code == 422
    assert backwards.json()["detail"][0]["type"] == "start_after_end"
    assert too_long.status_code == 422
    assert too_long.json()["detail"][0]["type"] == "range_too_long"


async def test_counts_need_reports_view(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    member = await sign_up(tenant_api, "member")
    await add_member(tenant_db, member, owner.ranch_id, Role.TECNICO_CAMPO)
    headers = member.headers(owner.ranch_id)

    await tenant_db.execute(
        update(Membership).where(Membership.user_id == member.user_id).values(permissions=[])
    )
    await tenant_db.commit()
    refused = await counts(tenant_api, headers)

    await tenant_db.execute(
        update(Membership)
        .where(Membership.user_id == member.user_id)
        .values(permissions=["REPORTS_VIEW"])
    )
    await tenant_db.commit()
    allowed = await counts(tenant_api, headers)

    assert refused.status_code == 403
    assert allowed.status_code == 200


async def test_counts_stay_in_their_ranch(
    tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    neighbour = await sign_up(tenant_api, "neighbour")
    await put_row(tenant_db, owner.ranch_id, TODAY - dt.timedelta(days=1), lactating=12)

    mine = await counts(tenant_api, owner.headers())
    theirs = await counts(tenant_api, neighbour.headers())
    probing = await counts(tenant_api, neighbour.headers(owner.ranch_id))

    assert mine.json()["buckets"][-2]["last"]["lactating"] == 12
    assert all(b["last"] is None or b["last"]["lactating"] == 0 for b in theirs.json()["buckets"])
    assert probing.status_code in (403, 404)


async def test_deleting_a_ranch_takes_its_counts(
    tenant_db: AsyncSession, owner: Account, enforced_fks: None
) -> None:
    await put_row(tenant_db, owner.ranch_id, TODAY, lactating=1)

    await tenant_db.execute(delete(Ranch).where(Ranch.id == owner.ranch_id))
    await tenant_db.commit()

    assert await rows_of(tenant_db, owner.ranch_id) == {}


def test_herd_counts_values_cover_every_column() -> None:
    assert tuple(HerdCounts().values()) == herd_counts.COUNT_NAMES
    assert set(herd_counts.COUNT_NAMES) <= set(HerdDailyCount.__table__.columns.keys())


# --- Corrections: late events, today, late calves ------------------------------------------------


async def test_the_job_corrects_past_days_after_a_back_dated_event(
    tenant_app: FastAPI, tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    on(tenant_app, day(1))
    heifer = await pregnant(tenant_api, owner, "Primeriza", HEIFER_SERVED, birth_date="2024-12-01")
    for n in range(1, 13):
        await run_ranch(tenant_db, owner.ranch_id, day(n))
        await tenant_db.commit()
    assert (await rows_of(tenant_db, owner.ranch_id))[FIRST_CALVING].lactating == 0

    # On day 12 the calving of day 10 is entered; the next morning's job corrects days 10-11.
    on(tenant_app, day(12))
    await event(
        tenant_api, owner, heifer, FIRST_CALVING, {"type": "CALVING", "calf_registered": False}
    )
    await run_ranch(tenant_db, owner.ranch_id, day(13))
    await tenant_db.commit()

    recorded = await rows_of(tenant_db, owner.ranch_id)
    assert [recorded[day(n)].lactating for n in range(8, 14)] == [0, 0, 1, 1, 1, 1]
    assert recorded[day(9)].heifers == 1 and recorded[day(10)].heifers == 0


async def test_today_is_counted_live(
    tenant_app: FastAPI, tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    on(tenant_app, TODAY)
    await cow(tenant_api, owner, "A")
    await put_row(tenant_db, owner.ranch_id, TODAY, lactating=9)  # The morning's snapshot.
    await herd_log(tenant_api, owner, TODAY, "30")

    milk = await summary(tenant_api, owner)
    herd = (await counts(tenant_api, owner.headers())).json()

    # One cow lactating now, whatever the snapshot said.
    assert milk["latest"]["lactating_cows"] == 1
    assert milk["latest"]["liters_per_cow"] == "30.00"
    assert milk["buckets"][-1]["avg_lactating_cows"] == "1.00"
    assert herd["buckets"][-1]["last"]["lactating"] == 1


async def test_a_calf_registered_late_does_not_empty_the_days_before(
    tenant_app: FastAPI, tenant_api: AsyncClient, tenant_db: AsyncSession, owner: Account
) -> None:
    on(tenant_app, day(1))
    await cow(tenant_api, owner, "A")
    on(tenant_app, day(5))
    await animal(tenant_api, owner, "Becerro", sex="MACHO", birth_date=day(2).isoformat())

    result = await herd_counts.backfill(tenant_db, owner.ranch_id, day(6))
    await tenant_db.commit()

    assert (result.written, result.unknown) == (5, 0)
    assert all(c.lactating == 1 for c in (await rows_of(tenant_db, owner.ranch_id)).values())
