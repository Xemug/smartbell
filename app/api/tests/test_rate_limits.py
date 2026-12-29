"""The shared rate limits (`smartbell.security.rate_limit`). Geocode's are in test_geocode.py."""

from collections.abc import Awaitable, Callable
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, Request
from httpx import AsyncClient, Response

from smartbell.i18n.errors_es import TOO_MANY_REQUESTS
from smartbell.security import rate_limit
from smartbell.security.rate_limit import Limiter, RateLimits, client_address, last_hop
from tests.conftest import Account, sign_up


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """The limiters' clock: set `clock[0]` to move it."""
    now = [1000.0]
    monkeypatch.setattr(rate_limit, "time", SimpleNamespace(monotonic=lambda: now[0]))
    return now


@pytest.fixture
def limits(clock: list[float], tenant_app: FastAPI) -> RateLimits:
    limits = RateLimits()
    tenant_app.state.rate_limits = limits
    return limits


Call = Callable[[AsyncClient, Account], Awaitable[Response]]


async def _session(api: AsyncClient, who: Account) -> Response:
    return await api.post("/api/auth/session", headers=who.headers())


async def _export(api: AsyncClient, who: Account) -> Response:
    return await api.get("/api/reports/basic/export?format=xls", headers=who.headers())


async def _tap(api: AsyncClient, who: Account) -> Response:
    return await api.post(
        "/api/support/fake-door-taps", headers=who.headers(), json={"feature": "GRUPOS"}
    )


@pytest.mark.parametrize(
    ("name", "call"),
    [("session", _session), ("report_export", _export), ("fake_door", _tap)],
)
async def test_each_person_is_limited_and_let_back_in(
    name: str, call: Call, limits: RateLimits, clock: list[float], tenant_api: AsyncClient
) -> None:
    first = await sign_up(tenant_api, "first")
    second = await sign_up(tenant_api, "second")
    clock[0] += 60  # Past the calls that signed them up.
    allowed = getattr(limits, name).per_minute

    codes = [(await call(tenant_api, first)).status_code for _ in range(allowed)]
    refused = await call(tenant_api, first)
    other = await call(tenant_api, second)
    clock[0] += 60
    later = await call(tenant_api, first)

    assert all(code < 300 for code in codes), codes
    assert refused.status_code == 429
    assert refused.json()["detail"] == {"code": "too_many_requests", "message": TOO_MANY_REQUESTS}
    assert refused.headers["retry-after"] == "60"
    assert other.status_code < 300
    assert later.status_code < 300


async def test_the_invite_link_is_limited_by_address(
    limits: RateLimits, clock: list[float], tenant_api: AsyncClient
) -> None:
    account = await sign_up(tenant_api, "invitee")

    def look(address: str) -> Awaitable[Response]:
        return tenant_api.get("/api/invitations/nope", headers={"Fastly-Client-IP": address})

    def accept(address: str) -> Awaitable[Response]:
        return tenant_api.post(
            "/api/invitations/nope/accept",
            headers=account.headers() | {"Fastly-Client-IP": address},
        )

    codes = [(await look("203.0.113.7")).status_code for _ in range(6)]
    codes += [(await accept("203.0.113.7")).status_code for _ in range(4)]
    refused = [await look("203.0.113.7"), await accept("203.0.113.7")]
    other = await look("203.0.113.8")
    clock[0] += 60
    later = await look("203.0.113.7")

    assert codes == [404] * 10
    assert [r.status_code for r in refused] == [429, 429]
    assert refused[0].json()["detail"]["message"] == TOO_MANY_REQUESTS
    assert other.status_code == later.status_code == 404


async def test_forging_a_new_address_each_time_meets_the_wider_limit(
    limits: RateLimits, tenant_api: AsyncClient
) -> None:
    limits.invitations_per_hop = Limiter(20)

    async def forged(n: int, hop: str) -> int:
        headers = {"Fastly-Client-IP": f"10.0.0.{n}", "X-Forwarded-For": f"10.9.9.{n}, {hop}"}
        return (await tenant_api.get("/api/invitations/nope", headers=headers)).status_code

    codes = [await forged(n, "198.51.100.1") for n in range(25)]

    assert codes == [404] * 20 + [429] * 5
    assert len(limits.invitations._calls) == 20  # The refused ones aren't kept.
    assert await forged(99, "198.51.100.2") == 404


async def test_one_address_over_its_limit_leaves_the_hop_to_others(
    limits: RateLimits, tenant_api: AsyncClient
) -> None:
    limits.invitations_per_hop = Limiter(12)

    async def look(address: str) -> int:
        headers = {"Fastly-Client-IP": address}
        return (await tenant_api.get("/api/invitations/nope", headers=headers)).status_code

    for _ in range(30):
        await look("203.0.113.7")

    assert await look("203.0.113.8") == 404


def _request(peer: str | None, *headers: tuple[str, str]) -> Request:
    raw = [(name.lower().encode(), value.encode()) for name, value in headers]
    return Request({"type": "http", "headers": raw, "client": (peer, 1) if peer else None})


@pytest.mark.parametrize(
    ("request_", "client", "hop"),
    [
        (_request("203.0.113.7"), "203.0.113.7", "203.0.113.7"),
        # uvicorn has put the first X-Forwarded-For entry in `client`.
        (
            _request("203.0.113.7", ("X-Forwarded-For", "203.0.113.7, 198.51.100.1")),
            "203.0.113.7",
            "198.51.100.1",
        ),
        # A second header line is part of the same list.
        (
            _request("1.1.1.1", ("X-Forwarded-For", "1.1.1.1"), ("X-Forwarded-For", "9.9.9.9")),
            "1.1.1.1",
            "9.9.9.9",
        ),
        (
            _request("1.1.1.1", ("Fastly-Client-IP", "203.0.113.7")),
            "203.0.113.7",
            "1.1.1.1",
        ),
        (_request("1.1.1.1", ("Fastly-Client-IP", "x" * 5000)), "1.1.1.1", "1.1.1.1"),
        (_request("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64", "2001:db8:1:2::/64"),
        (_request("::ffff:203.0.113.7"), "203.0.113.7", "203.0.113.7"),
        (_request(None), "unknown", "unknown"),
    ],
)
def test_who_a_request_counts_as(request_: Request, client: str, hop: str) -> None:
    assert (client_address(request_), last_hop(request_)) == (client, hop)


def test_callers_who_never_return_are_forgotten(clock: list[float]) -> None:
    limiter = Limiter(1)
    for n in range(100):
        limiter.allow(n)
    clock[0] += 60

    limiter.allow("new")

    assert set(limiter._calls) == {"new"}
