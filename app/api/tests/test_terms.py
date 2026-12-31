"""Accepting the terms (docs/roadmap/accept-the-terms-before-entering-a-real-ranch.md)."""

import datetime as dt
from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.enums import NotificationChannel, Role
from smartbell.models import User
from smartbell.notifications.digest import ranches_wanting
from tests.conftest import Account, add_member, sign_up

DAY = dt.timedelta(days=1)


async def answer(
    api: AsyncClient, account: Account, accept: bool, version: str = "v1"
) -> dict[str, Any]:
    response = await api.put(
        "/api/users/me/terms",
        headers=account.headers(),
        json={"accept": accept, "version": version},
    )
    assert response.status_code == 200, response.text
    terms: dict[str, Any] = response.json()["terms"]
    return terms


async def had_an_account(api: AsyncClient, db: AsyncSession, uid: str) -> Account:
    """Someone whose account is older than the question, as the migration leaves them."""
    account = await sign_up(api, uid, accept_terms=False)
    user = await db.get_one(User, account.user_id)
    user.terms_due_at = None
    await db.commit()
    return account


async def test_a_new_account_has_only_the_demo_ranch_until_it_accepts(
    tenant_api: AsyncClient, tenant_db: AsyncSession
) -> None:
    ana = await sign_up(tenant_api, "ana", accept_terms=False)

    refused = await tenant_api.get("/api/ranch", headers=ana.headers())
    assert (refused.status_code, refused.json()["detail"]) == (403, "terms_required")
    added = await tenant_api.post("/api/ranches", headers=ana.headers(), json={"name": "Otro"})
    assert (added.status_code, added.json()["detail"]) == (403, "terms_required")

    demo = await tenant_api.post("/api/ranches/demo", headers=ana.headers())
    assert demo.status_code == 201
    inside = await tenant_api.get("/api/ranch", headers=ana.headers(demo.json()["id"]))
    assert inside.status_code == 200

    # Putting it off opens nothing for a new account.
    assert (await answer(tenant_api, ana, accept=False))["status"] == "REQUIRED"
    assert (await tenant_api.get("/api/ranch", headers=ana.headers())).status_code == 403

    assert (await answer(tenant_api, ana, accept=True))["status"] == "ACCEPTED"
    assert (await tenant_api.get("/api/ranch", headers=ana.headers())).status_code == 200
    user = await tenant_db.get_one(User, ana.user_id)
    assert user.terms_version == "v1"
    assert user.terms_accepted_at is not None


async def test_the_first_yes_stands(tenant_api: AsyncClient, tenant_db: AsyncSession) -> None:
    ana = await sign_up(tenant_api, "ana", accept_terms=False)
    await answer(tenant_api, ana, accept=True, version="v1")
    first = (await tenant_db.get_one(User, ana.user_id)).terms_accepted_at

    await answer(tenant_api, ana, accept=True, version="v2")
    assert (await answer(tenant_api, ana, accept=False))["status"] == "ACCEPTED"

    user = await tenant_db.get_one(User, ana.user_id, populate_existing=True)
    assert (user.terms_accepted_at, user.terms_version) == (first, "v1")


async def test_an_older_account_has_thirty_days_from_the_first_not_now(
    tenant_api: AsyncClient, tenant_db: AsyncSession
) -> None:
    ana = await had_an_account(tenant_api, tenant_db, "ana")
    assert (await tenant_api.get("/api/ranch", headers=ana.headers())).status_code == 200

    first = await answer(tenant_api, ana, accept=False)
    assert first["status"] == "PENDING"
    left = dt.datetime.fromisoformat(first["due_at"]) - dt.datetime.now(dt.UTC)
    assert 29 * DAY < left <= 30 * DAY
    # Another "not now" doesn't give more time.
    assert (await answer(tenant_api, ana, accept=False))["due_at"] == first["due_at"]
    assert (await tenant_api.get("/api/ranch", headers=ana.headers())).status_code == 200

    user = await tenant_db.get_one(User, ana.user_id, populate_existing=True)
    user.terms_due_at = dt.datetime.now(dt.UTC) - DAY
    await tenant_db.commit()
    assert (await tenant_api.get("/api/ranch", headers=ana.headers())).status_code == 403


async def test_an_invited_worker_accepts_too(
    tenant_api: AsyncClient, tenant_db: AsyncSession
) -> None:
    ana = await sign_up(tenant_api, "ana")
    luis = await sign_up(tenant_api, "luis", accept_terms=False)
    await add_member(tenant_db, luis, ana.ranch_id, Role.TECNICO_CAMPO)

    async def told() -> bool:
        return luis.user_id in await ranches_wanting(tenant_db, NotificationChannel.EMAIL)

    into = luis.headers(ana.ranch_id)
    assert not await told()  # Nor does the day's email show them the ranch.
    assert (await tenant_api.get("/api/ranch", headers=into)).status_code == 403
    await answer(tenant_api, luis, accept=True)
    assert await told()
    assert (await tenant_api.get("/api/ranch", headers=into)).status_code == 200
