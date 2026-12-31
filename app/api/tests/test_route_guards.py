"""Every route is public, user-only or ranch-scoped, and this file knows which.

Ranch-scoped routes are recognised by themselves: they depend on `get_ranch_context`
(`smartbell.security.ranch`), directly or through `require(...)`. Any other route must be named in
`PUBLIC` or `USER_ONLY` below, so a new one that forgets the guard fails here.
"""

import uuid
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.dependencies.models import Dependant
from fastapi.routing import RouteContext, iter_route_contexts
from httpx import AsyncClient

from smartbell.main import create_app
from smartbell.notifications import unsubscribe
from smartbell.security import get_token_claims
from smartbell.security.ranch import get_ranch_context
from smartbell.settings import Settings
from tests.conftest import RanchPair

Key = tuple[str, str]  # Method and path.

# Anyone may call these, with no account.
PUBLIC: set[Key] = {
    # FastAPI's own: the schema and its viewers.
    ("GET", "/openapi.json"),
    ("GET", "/docs"),
    ("GET", "/docs/oauth2-redirect"),
    ("GET", "/redoc"),
    ("GET", "/api/health"),
    ("GET", "/api/support/config"),  # The support link also serves people who can't sign in.
    ("GET", "/api/invitations/{token}"),  # The token is the secret.
    ("GET", "/api/media/avatars/{name}"),  # <img> sends no token; the names are random.
    ("GET", unsubscribe.PATH),  # A signed token, from the email.
    ("POST", unsubscribe.PATH),
    ("POST", "/api/webhooks/revenuecat"),  # Its own shared secret.
}

# Signed in, but about the person (or Smartbell's staff) and no ranch's data.
USER_ONLY: set[Key] = {
    ("POST", "/api/auth/session"),
    ("GET", "/api/auth/me"),
    ("GET", "/api/ranches"),  # The caller's own.
    ("POST", "/api/ranches"),
    ("POST", "/api/ranches/demo"),  # The caller's own sample ranch, never named by an id.
    ("DELETE", "/api/ranches/demo"),
    ("PATCH", "/api/users/me"),
    ("PUT", "/api/users/me/photo"),
    ("PUT", "/api/users/me/terms"),
    ("GET", "/api/role-presets"),
    ("POST", "/api/invitations/{token}/accept"),
    ("POST", "/api/support/fake-door-taps"),
    ("GET", "/api/geocode/search"),
    ("GET", "/api/geocode/reverse"),
    ("GET", "/api/admin/fake-door-taps"),  # Staff only: get_admin_claims.
    ("PUT", "/api/admin/support/config"),
    ("POST", "/api/onboarding/offer/seen"),  # One offer per person, whatever the ranch.
    ("GET", "/api/push/key"),
    ("POST", "/api/push/subscriptions"),
    ("DELETE", "/api/push/subscriptions"),
}


def _depends_on(dependant: Dependant | None, call: Callable[..., Any]) -> bool:
    if dependant is None:
        return False
    return dependant.call is call or any(_depends_on(d, call) for d in dependant.dependencies)


def routes_of(app: FastAPI) -> Iterator[tuple[Key, Dependant | None]]:
    """Every method and path the app answers, with what it depends on."""
    for route in iter_route_contexts(app.routes):
        dependant = getattr(route, "dependant", None)
        path = getattr(route, "path", None) or repr(route)
        for method in sorted(_methods(route)):
            yield (method, path), dependant


def _methods(route: RouteContext) -> set[str]:
    methods: set[str] = set(getattr(route, "methods", None) or {"ANY"})  # A mount or a websocket.
    return methods - {"HEAD"} or methods  # GET routes answer HEAD too.


def problems(app: FastAPI) -> list[str]:
    """What is wrong with the routes' groups, one line per route. Empty when all is well."""
    found = []
    seen = set()
    for key, dependant in routes_of(app):
        seen.add(key)
        name = " ".join(key)
        ranch = _depends_on(dependant, get_ranch_context)
        signed_in = _depends_on(dependant, get_token_claims)
        groups = [ranch, key in USER_ONLY, key in PUBLIC]
        if not any(groups):
            found.append(
                f"{name} is in no group. If it touches a ranch's data, make it depend on "
                "require(...) or get_ranch_context (smartbell/security/ranch.py). If not, add it "
                "to USER_ONLY or PUBLIC in tests/test_route_guards.py."
            )
        elif sum(groups) > 1:
            found.append(f"{name} is in more than one group")
        elif key in USER_ONLY and not signed_in:
            found.append(f"{name} is in USER_ONLY but doesn't check who is calling")
        elif key in PUBLIC and signed_in:
            found.append(f"{name} is in PUBLIC but needs a signed-in user: move it to USER_ONLY")
    found += [f"{' '.join(key)} is listed but no such route exists" for key in _listed() - seen]
    return found


def _listed() -> set[Key]:
    return PUBLIC | USER_ONLY


def ranch_routes(app: FastAPI) -> list[Key]:
    return [key for key, d in routes_of(app) if _depends_on(d, get_ranch_context)]


def _app() -> FastAPI:
    """The app's routes, for parametrizing: no database is touched."""
    return create_app(
        Settings(
            _env_file=None,
            env="test",
            database_url="sqlite+aiosqlite:///:memory:",
            secret_key="test-secret",
            firebase_project_id="demo-smartbell-test",
        )
    )


RANCH_ROUTES = ranch_routes(_app())


def test_every_route_is_in_exactly_one_group() -> None:
    assert not problems(_app())


def test_the_walk_sees_the_included_routers() -> None:
    assert ("GET", "/api/animals/{animal_id}") in RANCH_ROUTES
    assert len(RANCH_ROUTES) > 40


def test_an_unguarded_route_is_caught() -> None:
    app = _app()

    @app.get("/api/unguarded")
    async def unguarded() -> None: ...

    [problem] = problems(app)
    assert problem.startswith("GET /api/unguarded is in no group")
    assert "tests/test_route_guards.py" in problem


def test_a_mounted_app_is_caught() -> None:
    app = _app()
    app.mount("/api/files", FastAPI())

    [problem] = problems(app)
    assert "is in no group" in problem


@pytest.mark.parametrize("key", RANCH_ROUTES, ids=" ".join)
async def test_a_non_member_is_refused_by_every_ranch_route(
    key: Key, ranch_pair: RanchPair, tenant_api: AsyncClient
) -> None:
    """403 before anything else is looked at: no body or real id is needed to get it. The same for
    a ranch that doesn't exist, so ranch ids can't be probed."""
    method, path = key
    url = path
    while "{" in url:
        url = url[: url.index("{")] + str(uuid.uuid4()) + url[url.index("}") + 1 :]

    real = await tenant_api.request(
        method, url, headers=ranch_pair.member_b.headers(ranch_pair.ranch_a)
    )
    made_up = await tenant_api.request(
        method, url, headers=ranch_pair.member_b.headers(uuid.uuid4())
    )

    assert (real.status_code, real.json()) == (403, {"detail": "not_a_member"})
    assert (made_up.status_code, made_up.json()) == (real.status_code, real.json())
