"""The caller's own notification channels in the active ranch (`notifications.preferences`).

Only ever the caller's row for the ranch in `X-Ranch-Id`, which they must belong to: no user or
ranch id is taken from the body or the path. Any member may change their own; no permission code.

Plus the unsubscribe link in every email (`notifications.unsubscribe`), which needs no session:
GET only shows a confirmation button (mail scanners open links, and must not unsubscribe anyone);
POST, from that button or a mail client's one-click (RFC 8058), turns email off.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from smartbell.db import get_session
from smartbell.enums import NotificationChannel
from smartbell.notifications import preferences, unsubscribe
from smartbell.security.ranch import RanchContext, get_ranch_context

router = APIRouter(tags=["notifications"])


class PreferencesOut(BaseModel):
    channels: list[NotificationChannel]
    available: list[NotificationChannel]


class PreferencesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # domain-model §1: at least one channel.
    channels: list[NotificationChannel] = Field(min_length=1, max_length=len(NotificationChannel))

    @field_validator("channels")
    @classmethod
    def _available_only(cls, channels: list[NotificationChannel]) -> list[NotificationChannel]:
        unavailable = [c for c in channels if c not in preferences.AVAILABLE_CHANNELS]
        if unavailable:
            raise ValueError(f"channel not available: {', '.join(unavailable)}")
        return channels


def _out(channels: list[NotificationChannel]) -> PreferencesOut:
    return PreferencesOut(channels=channels, available=list(preferences.AVAILABLE_CHANNELS))


@router.get("/ranch/notification-preferences", operation_id="getNotificationPreferences")
async def get_preferences(
    ctx: Annotated[RanchContext, Depends(get_ranch_context)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> PreferencesOut:
    return _out(await preferences.get(session, ctx.user.id, ctx.ranch_id))


@router.put("/ranch/notification-preferences", operation_id="putNotificationPreferences")
async def put_preferences(
    body: PreferencesIn,
    ctx: Annotated[RanchContext, Depends(get_ranch_context)],
    session: Annotated[AsyncSession, Depends(get_session)],
) -> PreferencesOut:
    # Read before the try: a rollback expires `ctx.user`, and reloading it can't happen here.
    user_id, ranch_id = ctx.user.id, ctx.ranch_id
    try:
        channels = await preferences.put(session, user_id, ranch_id, body.channels)
        await session.commit()
    except IntegrityError:  # The same person's other request created the row first.
        await session.rollback()
        channels = await preferences.put(session, user_id, ranch_id, body.channels)
        await session.commit()
    return _out(channels)


_PAGE = """<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Smartbell</title></head>
<body style="font-family:Roboto,Helvetica,Arial,sans-serif;max-width:480px;margin:48px auto;
padding:0 16px;color:#1f2933">{body}</body></html>"""
_INVALID = "<h1>Enlace no válido</h1><p>Este enlace para dejar de recibir correos no es válido.</p>"


def _page(body: str, status_code: int = 200) -> HTMLResponse:
    return HTMLResponse(_PAGE.format(body=body), status_code=status_code)


@router.get(unsubscribe.PATH.removeprefix("/api"), include_in_schema=False)
async def unsubscribe_page(request: Request, token: str = "") -> HTMLResponse:
    if unsubscribe.read_token(token, request.app.state.settings.secret_key) is None:
        return _page(_INVALID, 400)
    return _page(
        "<h1>¿Dejar de recibir correos?</h1>"
        "<p>Ya no te enviaremos el resumen diario por correo. Seguirás viendo tus tareas en "
        "Smartbell.</p>"
        '<form method="post"><button type="submit" style="padding:12px 24px;font-size:16px;'
        'background:#1b5e20;color:#fff;border:0;border-radius:8px">Dejar de recibir correos'
        "</button></form>"
    )


@router.post(unsubscribe.PATH.removeprefix("/api"), include_in_schema=False)
async def unsubscribe_now(
    request: Request,
    session: Annotated[AsyncSession, Depends(get_session)],
    token: str = "",
) -> HTMLResponse:
    user_id = unsubscribe.read_token(token, request.app.state.settings.secret_key)
    if user_id is None:
        return _page(_INVALID, 400)
    await unsubscribe.unsubscribe(session, user_id)
    await session.commit()
    return _page(
        "<h1>Listo</h1><p>Ya no recibirás el resumen diario por correo. Tus tareas siguen en "
        "Smartbell.</p>"
    )
