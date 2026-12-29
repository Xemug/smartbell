"""Security headers on API responses, and what CORS lets another origin send."""

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from smartbell.main import create_app
from smartbell.settings import Settings
from tests.conftest import sign_up

ORIGIN = "http://localhost:5173"


def assert_secure(headers: dict[str, str]) -> None:
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert headers["strict-transport-security"] == "max-age=31536000"


async def test_answers_and_refusals_carry_the_headers(tenant_api: AsyncClient) -> None:
    account = await sign_up(tenant_api, "owner")
    for path, headers, status in [
        ("/api/health", {}, 200),
        ("/api/groups", account.headers(), 200),
        ("/api/groups", {}, 401),
        ("/api/nothing-here", {}, 404),
    ]:
        response = await tenant_api.get(path, headers=headers)
        assert response.status_code == status
        assert_secure(dict(response.headers))


async def test_a_route_keeps_the_header_it_sets_itself(
    tenant_app: FastAPI, tenant_api: AsyncClient
) -> None:
    from fastapi import Response

    @tenant_app.get("/own")
    async def own() -> Response:
        return Response(headers={"Referrer-Policy": "no-referrer"})

    response = await tenant_api.get("/own")

    assert response.headers.get_list("referrer-policy") == ["no-referrer"]


async def test_an_unhandled_error_carries_the_headers(tenant_app: FastAPI) -> None:
    @tenant_app.get("/broken")
    async def broken() -> None:
        raise RuntimeError("secret detail")

    transport = ASGITransport(app=tenant_app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test") as api:
        response = await api.get("/broken")

    assert (response.status_code, response.text) == (500, "Internal Server Error")
    assert_secure(dict(response.headers))


async def test_dev_has_no_hsts(settings: Settings) -> None:
    app = create_app(settings.model_copy(update={"env": "dev"}))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        response = await api.get("/api/health")

    assert response.headers["x-content-type-options"] == "nosniff"
    assert "strict-transport-security" not in response.headers


@pytest.mark.parametrize("method", ["GET", "POST", "PUT", "PATCH", "DELETE"])
async def test_cors_allows_what_the_web_app_sends(tenant_api: AsyncClient, method: str) -> None:
    response = await tenant_api.options(
        "/api/groups",
        headers={
            "Origin": ORIGIN,
            "Access-Control-Request-Method": method,
            "Access-Control-Request-Headers": "authorization,content-type,x-ranch-id",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert_secure(dict(response.headers))


@pytest.mark.parametrize(
    ("method", "header"), [("TRACE", "authorization"), ("GET", "x-test-today")]
)
async def test_cors_refuses_the_rest(tenant_api: AsyncClient, method: str, header: str) -> None:
    response = await tenant_api.options(
        "/api/groups",
        headers={
            "Origin": ORIGIN,
            "Access-Control-Request-Method": method,
            "Access-Control-Request-Headers": header,
        },
    )

    assert response.status_code == 400
