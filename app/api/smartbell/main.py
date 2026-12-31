"""FastAPI app factory. Run with `uvicorn --factory smartbell.main:create_app`."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from smartbell.db import make_engine, make_sessionmaker
from smartbell.jobs.daily import start_scheduler
from smartbell.notifications.digest import digest_config
from smartbell.notifications.push import push_config
from smartbell.routes import (
    alerts,
    animals,
    auth,
    dashboard,
    diet,
    events,
    geocode,
    groups,
    health,
    herd,
    history,
    invitations,
    milk,
    notifications,
    onboarding,
    push,
    ranches,
    reports,
    siniiga_transfers,
    support,
    tasks,
    users,
    webhooks,
)
from smartbell.security import FirebaseTokenVerifier
from smartbell.security.headers import add_security_headers
from smartbell.security.ranch import RANCH_HEADER
from smartbell.security.rate_limit import RateLimits
from smartbell.services.onesignal import onesignal_client
from smartbell.settings import Settings, get_settings


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        engine = make_engine(settings.database_url)
        app.state.engine = engine
        app.state.sessionmaker = make_sessionmaker(engine)
        scheduler = None
        if settings.daily_job_enabled:
            scheduler = start_scheduler(
                app.state.sessionmaker,
                digest_config(settings),
                settings.admin_emails,
                push_config(settings, app.state.sessionmaker),
                app.state.onesignal,
            )
        try:
            yield
        finally:
            if scheduler is not None:
                scheduler.shutdown(wait=False)
            await engine.dispose()

    app = FastAPI(title="Smartbell API", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.token_verifier = FirebaseTokenVerifier(settings)
    app.state.onesignal = onesignal_client(settings)
    app.state.rate_limits = RateLimits()
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        # What the web app sends (app/web/src/api/client.ts).
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", RANCH_HEADER],
    )
    add_security_headers(app, hsts=settings.env != "dev")
    app.include_router(health.router, prefix="/api")
    app.include_router(auth.router, prefix="/api")
    app.include_router(ranches.router, prefix="/api")
    app.include_router(invitations.router, prefix="/api")
    app.include_router(support.router, prefix="/api")
    app.include_router(animals.router, prefix="/api")
    app.include_router(groups.router, prefix="/api")
    app.include_router(events.router, prefix="/api")
    app.include_router(alerts.router, prefix="/api")
    app.include_router(tasks.router, prefix="/api")
    app.include_router(history.router, prefix="/api")
    app.include_router(milk.router, prefix="/api")
    app.include_router(herd.router, prefix="/api")
    app.include_router(dashboard.router, prefix="/api")
    app.include_router(diet.router, prefix="/api")
    app.include_router(reports.router, prefix="/api")
    app.include_router(siniiga_transfers.router, prefix="/api")
    app.include_router(users.router, prefix="/api")
    app.include_router(webhooks.router, prefix="/api")
    app.include_router(geocode.router, prefix="/api")
    app.include_router(notifications.router, prefix="/api")
    app.include_router(onboarding.router, prefix="/api")
    app.include_router(push.router, prefix="/api")
    return app
