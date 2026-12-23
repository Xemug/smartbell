"""GET /api/reports/basic: the KPI engine over real rows (its formulas are in domain/test_kpis)."""

import datetime as dt
import uuid
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient

from smartbell.enums import AlertStatus
from smartbell.routes.animals import get_today
from smartbell.services.reports import _dropped
from tests.conftest import Account, RanchPair, sign_up

TODAY = dt.date(2026, 3, 31)
BULL_BODY = {"control_id": "Toro 1", "sex": "MACHO", "birth_date": "2020-01-01"}


@pytest.fixture(autouse=True)
def pinned_today(tenant_app: FastAPI) -> None:
    tenant_app.dependency_overrides[get_today] = lambda: TODAY


@pytest.fixture
async def owner(tenant_api: AsyncClient) -> Account:
    return await sign_up(tenant_api, "owner")


async def add(api: AsyncClient, account: Account, body: dict[str, Any]) -> str:
    response = await api.post("/api/animals", headers=account.headers(), json=body)
    assert response.status_code == 201, response.text
    animal_id: str = response.json()["id"]
    return animal_id


async def event(
    api: AsyncClient, account: Account, animal_id: str, on: str, payload: dict[str, Any]
) -> None:
    response = await api.post(
        f"/api/animals/{animal_id}/events",
        headers=account.headers(),
        json={"occurred_on": on, "payload": payload},
    )
    assert response.status_code == 201, response.text


async def report(api: AsyncClient, account: Account, **params: str) -> dict[str, Any]:
    response = await api.get("/api/reports/basic", headers=account.headers(), params=params)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def kpis(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {kpi["key"]: kpi for kpi in body["kpis"]}


async def test_month_report_from_recorded_events(tenant_api: AsyncClient, owner: Account) -> None:
    bull = await add(tenant_api, owner, BULL_BODY)
    cow = await add(
        tenant_api,
        owner,
        {
            "control_id": "0001",
            "birth_date": "2021-01-01",
            "last_calving_date": "2026-01-01",
            "lactation_number": 1,
        },
    )
    served = {
        "type": "HEAT",
        "outcome": "INSEMINATED",
        "clean": True,
        "bull_id": bull,
        "method": "IA",
    }
    await event(tenant_api, owner, cow, "2026-02-20", served)  # 50 d: first service, Feb.
    await event(tenant_api, owner, cow, "2026-03-12", served)  # A return: service 2, March.
    check = {"type": "PREGNANCY_CHECK", "method": "TACTO", "result": "POSITIVE"}
    await event(tenant_api, owner, cow, "2026-03-30", check)

    body = await report(tenant_api, owner)  # Default: March 2026 so far.
    assert body["period"] == {"start": "2026-03-01", "end": "2026-03-31"}
    assert body["previous_period"] == {"start": "2026-01-29", "end": "2026-02-28"}
    assert body["category"] == "VACA"
    assert body["category_counts"] == {"VACA": 1, "VAQUILLA": 0, "TORO": 1}
    by_key = kpis(body)
    assert len(by_key) == 18

    services = by_key["services_performed"]
    assert (services["value"], services["expected"], services["previous"]) == (1, 1, 1)
    assert services["delta_pct"] == 0.0
    assert services["animal_ids"] == [cow]
    first = by_key["days_to_first_service"]
    assert (first["value"], first["previous"], first["band"]) == (None, 50.0, None)
    per = by_key["services_per_conception"]
    assert per["value"] == 2.0  # Conceived on her 2nd service, settled on March 30.
    assert next(b for b in per["distribution"] if b["label"] == "2")["animal_ids"] == [cow]
    second = next(b for b in per["distribution"] if b["label"] == "2")
    assert second["measures"] == [{"animal_id": cow, "value": 2.0, "on": "2026-03-12"}]
    assert body["animals"] == [
        {
            "id": cow,
            "control_id": "0001",
            "breed": "HOLSTEIN",
            "repro_state": "GESTANTE",
            "lactation_state": "LACTANDO",
            "group_id": None,
            "removed": False,
        }
    ]
    rate = by_key["first_service_conception_rate"]
    assert (rate["value"], rate["previous"]) == (0.0, None)  # Her 1st failed on Mar 12.
    assert rate["band"] == "MALO"
    assert rate["scale"] == {"edges": [50.0, 55.0, 65.0], "alt_edges": None}
    assert by_key["calving_interval"]["scale"]["alt_edges"] == [14.8, 14.3, 13.8]
    assert by_key["heats"]["scale"] is None
    dim = by_key["dim"]
    assert (dim["value"], dim["unit"]) == (89.0, "DAYS")
    assert by_key["culled_repro"]["value"] == 0

    february = kpis(await report(tenant_api, owner, start="2026-02-01", end="2026-02-28"))
    assert february["days_to_first_service"]["value"] == 50.0
    assert february["days_to_first_service"]["band"] == "EXCELENTE"
    assert february["first_service_conception_rate"]["value"] is None  # Settled in March.

    response = await tenant_api.get("/api/reports/basic/series", headers=owner.headers())
    assert response.status_code == 200, response.text
    trend = response.json()
    assert (trend["period"], trend["step"]) == (body["period"], "WEEK")
    assert trend["points"][1] == {"start": "2026-03-08", "end": "2026-03-14"}
    values = {kpi["key"]: kpi["values"] for kpi in trend["kpis"]}
    assert set(values) == set(by_key)
    assert values["services_performed"][1] == {"value": 1, "alt_value": None, "expected": 1}
    assert [v["value"] for v in values["services_per_conception"]] == [None] * 4 + [2.0]
    assert [v["value"] for v in values["animals_in_system"]] == [1] * 5
    response = await tenant_api.get(
        "/api/reports/basic/series", headers=owner.headers(), params={"category": "VAQUILLA"}
    )
    heifer_trend = response.json()
    assert heifer_trend["category"] == "VAQUILLA"
    herd = next(k for k in heifer_trend["kpis"] if k["key"] == "animals_in_system")
    assert [v["value"] for v in herd["values"]] == [None] * 5  # No heifer yet.

    heifers = await report(tenant_api, owner, category="VAQUILLA")
    assert kpis(heifers)["animals_in_system"]["value"] == 0


async def test_repro_cull_from_the_baja(tenant_api: AsyncClient, owner: Account) -> None:
    body = {"control_id": "0009", "birth_date": "2021-01-01", "lactation_number": 2}
    culled = await add(tenant_api, owner, body)
    unasked = await add(tenant_api, owner, body | {"control_id": "0010"})
    removal = await tenant_api.post(
        f"/api/animals/{culled}/removal",
        headers=owner.headers(),
        json={"reason": "VENTA_RASTRO", "repro_cull": True},
    )
    assert removal.status_code in (200, 201), removal.text
    by_key = kpis(await report(tenant_api, owner))
    assert by_key["culled_total"]["value"] == 1
    assert by_key["culled_repro"]["value"] == 1

    await tenant_api.post(
        f"/api/animals/{unasked}/removal", headers=owner.headers(), json={"reason": "MUERTE"}
    )
    by_key = kpis(await report(tenant_api, owner))
    assert by_key["culled_total"]["value"] == 2
    assert by_key["culled_repro"]["value"] == 1  # Asked for one of them: that one counts.


async def test_only_culls_never_asked_report_no_data(
    tenant_api: AsyncClient, owner: Account
) -> None:
    cow = await add(tenant_api, owner, {"control_id": "0011", "birth_date": "2021-01-01"})
    await tenant_api.post(
        f"/api/animals/{cow}/removal", headers=owner.headers(), json={"reason": "MUERTE"}
    )
    culled = kpis(await report(tenant_api, owner))["culled_repro"]
    assert (culled["value"], culled["reason"]) == (None, "sin_datos")


@pytest.mark.parametrize(
    ("params", "field", "code"),
    [
        ({"end": "2026-04-01"}, "end", "date_in_future"),
        ({"start": "2026-04-01"}, "start", "date_in_future"),
        ({"start": "2026-03-10", "end": "2026-03-01"}, "start", "start_after_end"),
        ({"start": "1999-12-31"}, "start", "date_out_of_range"),
        ({"start": "2019-03-01"}, "start", "range_too_long"),
        ({"category": "NOVILLO"}, "category", "category_invalid"),
    ],
)
@pytest.mark.parametrize("path", ["/api/reports/basic", "/api/reports/basic/series"])
async def test_refusals(
    tenant_api: AsyncClient,
    owner: Account,
    path: str,
    params: dict[str, str],
    field: str,
    code: str,
) -> None:
    response = await tenant_api.get(path, headers=owner.headers(), params=params)
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["query", field]
    assert response.json()["detail"][0]["type"] == code


async def test_seven_years_in_one_report(tenant_api: AsyncClient, owner: Account) -> None:
    body = await report(tenant_api, owner, start="2019-04-01", end="2026-03-31")
    assert body["period"] == {"start": "2019-04-01", "end": "2026-03-31"}


async def test_a_removed_animal_is_still_named(tenant_api: AsyncClient, owner: Account) -> None:
    bull = await add(tenant_api, owner, BULL_BODY)
    cow = await add(
        tenant_api,
        owner,
        {"control_id": "0001", "birth_date": "2021-01-01", "last_calving_date": "2026-01-01",
         "lactation_number": 1},
    )  # fmt: skip
    served = {"type": "HEAT", "outcome": "INSEMINATED", "clean": True, "bull_id": bull,
              "method": "IA"}  # fmt: skip
    await event(tenant_api, owner, cow, "2026-03-05", served)
    await tenant_api.post(
        f"/api/animals/{cow}/removal", headers=owner.headers(), json={"reason": "MUERTE"}
    )
    body = await report(tenant_api, owner)
    assert [(a["control_id"], a["removed"]) for a in body["animals"]] == [("0001", True)]


async def test_a_trend_in_the_toggles_second_unit(tenant_api: AsyncClient, owner: Account) -> None:
    cow = await add(
        tenant_api,
        owner,
        {"control_id": "0001", "birth_date": "2021-01-01", "last_calving_date": "2025-02-15",
         "lactation_number": 1},
    )  # fmt: skip
    calving = {"type": "CALVING", "calf_registered": False}
    await event(tenant_api, owner, cow, "2026-03-05", calving)
    response = await tenant_api.get("/api/reports/basic/series", headers=owner.headers())
    values = {kpi["key"]: kpi["values"] for kpi in response.json()["kpis"]}
    first = values["calving_interval"][0]
    assert (first["value"], first["alt_value"]) == (383.0, 12.6)


async def test_another_ranchs_trend_is_not_shown(
    tenant_api: AsyncClient, ranch_pair: RanchPair
) -> None:
    owner, url = ranch_pair.owner, "/api/reports/basic/series"
    await add(tenant_api, owner, {"control_id": "0001", "birth_date": "2021-01-01"})

    async def last_herd(ranch: uuid.UUID) -> int | None:
        response = await tenant_api.get(url, headers=owner.headers(ranch))
        values = {kpi["key"]: kpi["values"] for kpi in response.json()["kpis"]}
        herd: int | None = values["animals_in_system"][-1]["value"]
        return herd

    assert await last_herd(ranch_pair.ranch_a) == 1
    assert await last_herd(ranch_pair.ranch_b) is None
    outsider = await tenant_api.get(url, headers=ranch_pair.member_b.headers(ranch_pair.ranch_a))
    assert outsider.status_code == 403


async def test_another_ranchs_herd_is_not_counted(
    tenant_api: AsyncClient, ranch_pair: RanchPair
) -> None:
    owner = ranch_pair.owner
    await add(tenant_api, owner, {"control_id": "0001", "birth_date": "2021-01-01",
                                   "lactation_number": 1})  # fmt: skip
    a = await tenant_api.get("/api/reports/basic", headers=owner.headers(ranch_pair.ranch_a))
    b = await tenant_api.get("/api/reports/basic", headers=owner.headers(ranch_pair.ranch_b))
    assert a.json()["category_counts"]["VACA"] == 1
    assert b.json()["category_counts"]["VACA"] == 0
    outsider = await tenant_api.get(
        "/api/reports/basic", headers=ranch_pair.member_b.headers(ranch_pair.ranch_a)
    )
    assert outsider.status_code == 403


def test_alerts_dropped_before_their_window_ended_are_not_expected() -> None:
    end = dt.date(2026, 3, 20)
    early = dt.datetime(2026, 3, 10, 18, tzinfo=dt.UTC)
    late = dt.datetime(2026, 3, 22, 12, tzinfo=dt.UTC)
    assert _dropped(AlertStatus.EXPIRED, end, early)  # Moved or cancelled by an event.
    assert not _dropped(AlertStatus.EXPIRED, end, late)  # Missed: still expected.
    assert not _dropped(AlertStatus.CONFIRMED, end, early)
    assert not _dropped(AlertStatus.PENDING, end, None)
