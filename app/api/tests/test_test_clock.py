"""The test-only clock (TEST_CLOCK_ENABLED): an X-Test-Today header pins the ranch's date."""

import datetime as dt
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from smartbell.routes.animals import TEST_TODAY_HEADER, Today
from smartbell.services.animals import ranch_today


def app_with_clock(enabled: bool) -> FastAPI:
    """An app with one route that reads the same `Today` dependency every ranch route uses."""
    app = FastAPI()
    app.state.settings = SimpleNamespace(test_clock_enabled=enabled)

    @app.get("/today")
    def read_today(today: Today) -> str:
        return today.isoformat()

    return app


async def today_of(app: FastAPI, headers: dict[str, str]) -> tuple[int, str]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/today", headers=headers)
    return response.status_code, response.json() if response.is_success else response.text


async def test_the_header_pins_today_when_the_clock_is_enabled() -> None:
    status, today = await today_of(app_with_clock(True), {TEST_TODAY_HEADER: "2027-09-28"})

    assert (status, today) == (200, "2027-09-28")


async def test_without_the_header_today_is_the_ranchs_date() -> None:
    status, today = await today_of(app_with_clock(True), {})

    assert status == 200
    # The ranch's date can roll over between the call and the check, around midnight.
    assert dt.date.fromisoformat(today) in (ranch_today(), ranch_today() - dt.timedelta(days=1))


async def test_the_header_is_ignored_when_the_clock_is_off() -> None:
    status, today = await today_of(app_with_clock(False), {TEST_TODAY_HEADER: "2027-09-28"})

    assert status == 200
    assert today != "2027-09-28"


@pytest.mark.parametrize("value", ["tomorrow", "2027-13-01"])
async def test_a_malformed_date_is_a_400(value: str) -> None:
    status, body = await today_of(app_with_clock(True), {TEST_TODAY_HEADER: value})

    assert status == 400
    assert TEST_TODAY_HEADER in body
